//! Erases TypeScript-only syntax from a generated module.
//!
//! Code generation copies handler, effect, and callback bodies from the
//! authored `.wc.tsx` module verbatim, so casts, generics, non-null
//! assertions, and inline `type` imports would otherwise reach the output.
//! This pass parses the generated module once more and overwrites every
//! TypeScript-only construct with spaces. Line breaks and UTF-16 columns stay
//! where they were, so the line-based source map still matches.
//!
//! Constructs that need code generation rather than erasure (`enum`,
//! instantiated `namespace`, parameter properties, `import x = require()`,
//! `export =`) are reported as unsupported syntax.

use std::collections::HashSet;

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    ArrowFunctionExpression, Class, ClassElement, Declaration, ExportAllDeclaration,
    ExportDefaultDeclaration, ExportDefaultDeclarationKind, ExportNamedDeclaration,
    FormalParameter, IdentifierReference, ImportDeclaration, ImportDeclarationSpecifier,
    MethodDefinition, MethodDefinitionType, PropertyDefinition, PropertyDefinitionType, Statement,
    TSAsExpression, TSClassImplements, TSNonNullExpression, TSSatisfiesExpression, TSThisParameter,
    TSTypeAnnotation, TSTypeAssertion, TSTypeParameterDeclaration, TSTypeParameterInstantiation,
    VariableDeclarator,
};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType, Span};

use crate::error::{CompilerResult, DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX, unsupported_with_code};

const DIAGNOSTIC_HINT_TYPESCRIPT_RUNTIME: &str = "Naos emits plain JavaScript, so component code can use only TypeScript syntax that erases to nothing. Use a const object instead of an enum and plain class fields instead of parameter properties.";

/// TypeScript-only class member modifiers.
const TS_MODIFIERS: [&str; 7] = [
    "abstract",
    "declare",
    "override",
    "private",
    "protected",
    "public",
    "readonly",
];

/// Returns `code` with all TypeScript-only syntax replaced by whitespace.
///
/// Code the TypeScript parser rejects is returned unchanged: this pass only
/// removes types and never turns a module that parsed into one that doesn't.
pub(crate) fn strip_typescript(code: &str) -> CompilerResult<String> {
    let allocator = Allocator::default();
    let source_type = SourceType::mjs().with_typescript(true);
    let parsed = Parser::new(&allocator, code, source_type).parse();
    if parsed.panicked || !parsed.errors.is_empty() {
        return Ok(code.to_owned());
    }

    let mut stripper = TypeStripper {
        source: code,
        edits: Vec::new(),
        imports: Vec::new(),
        value_references: HashSet::new(),
        unsupported: None,
    };
    stripper.visit_program(&parsed.program);
    if let Some(message) = stripper.unsupported {
        return Err(unsupported_with_code(
            DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
            message,
            DIAGNOSTIC_HINT_TYPESCRIPT_RUNTIME,
        ));
    }
    stripper.elide_type_only_imports();
    Ok(apply_edits(code, stripper.edits))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EditKind {
    /// Replace the range with whitespace.
    Blank,
    /// Replace a whole statement with whitespace that starts with `;`, so the
    /// previous line can't run on into the next statement.
    Statement,
    /// Replace the range with whitespace that ends with `)`.
    ClosingParen,
}

#[derive(Debug, Clone, Copy)]
struct Edit {
    start: usize,
    end: usize,
    kind: EditKind,
}

struct ImportBinding {
    /// The specifier, plus the comma that separates it from its neighbor.
    span: Span,
    local: String,
    type_only: bool,
}

struct ImportStatement {
    span: Span,
    bindings: Vec<ImportBinding>,
}

struct TypeStripper<'s> {
    source: &'s str,
    edits: Vec<Edit>,
    imports: Vec<ImportStatement>,
    /// Identifiers read as values anywhere in the module. Type positions are
    /// never walked, so a name only used as a type does not show up here.
    value_references: HashSet<String>,
    unsupported: Option<String>,
}

impl TypeStripper<'_> {
    fn blank(&mut self, span: Span) {
        self.push(span, EditKind::Blank);
    }

    fn blank_statement(&mut self, span: Span) {
        self.push(span, EditKind::Statement);
    }

    fn push(&mut self, span: Span, kind: EditKind) {
        let (start, end) = (span.start as usize, span.end as usize);
        if start < end {
            self.edits.push(Edit { start, end, kind });
        }
    }

    fn report(&mut self, message: impl Into<String>) {
        self.unsupported.get_or_insert_with(|| message.into());
    }

    /// Blanks the first `marker` (`?` or `!`) between `start` and `end`.
    fn blank_marker(&mut self, start: u32, end: u32, marker: u8) {
        let bytes = &self.source.as_bytes()[start as usize..end as usize];
        if let Some(offset) = bytes.iter().position(|byte| *byte == marker) {
            let at = start + offset as u32;
            self.blank(Span::new(at, at + 1));
        }
    }

    /// Blanks TypeScript modifier keywords between `start` and `end`, the
    /// stretch of a class member between its decorators and its key.
    fn blank_modifiers(&mut self, start: u32, end: u32) {
        let bytes = &self.source.as_bytes()[start as usize..end as usize];
        let is_word = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'$';
        let mut index = 0;
        while index < bytes.len() {
            if !is_word(bytes[index]) {
                index += 1;
                continue;
            }
            let word_start = index;
            while index < bytes.len() && is_word(bytes[index]) {
                index += 1;
            }
            let word = &bytes[word_start..index];
            if TS_MODIFIERS
                .iter()
                .any(|modifier| modifier.as_bytes() == word)
            {
                let at = start + word_start as u32;
                self.blank(Span::new(at, at + word.len() as u32));
            }
        }
    }

    /// Extends `span` over the comma that separates it from the next item,
    /// or, with `leading`, from the previous one when there is no next item.
    fn with_separator(&self, span: Span, leading: bool) -> Span {
        let bytes = self.source.as_bytes();
        let mut end = span.end as usize;
        while end < bytes.len() && bytes[end].is_ascii_whitespace() {
            end += 1;
        }
        if bytes.get(end) == Some(&b',') {
            return Span::new(span.start, end as u32 + 1);
        }
        if leading {
            let mut start = span.start as usize;
            while start > 0 && bytes[start - 1].is_ascii_whitespace() {
                start -= 1;
            }
            if start > 0 && bytes[start - 1] == b',' {
                return Span::new(start as u32 - 1, span.end);
            }
        }
        span
    }

    fn type_only_declaration(&mut self, declaration: &Declaration<'_>) -> bool {
        match declaration {
            Declaration::TSTypeAliasDeclaration(_)
            | Declaration::TSInterfaceDeclaration(_)
            | Declaration::TSGlobalDeclaration(_) => true,
            Declaration::VariableDeclaration(it) => it.declare,
            Declaration::FunctionDeclaration(it) => it.declare || it.body.is_none(),
            Declaration::ClassDeclaration(it) => it.declare,
            Declaration::TSModuleDeclaration(it) => {
                if !it.declare {
                    self.report(
                        "TypeScript namespaces aren't supported in component code. Move the values to a regular module.",
                    );
                }
                true
            }
            Declaration::TSEnumDeclaration(it) => {
                if !it.declare {
                    self.report("TypeScript enums aren't supported in component code.");
                }
                true
            }
            Declaration::TSImportEqualsDeclaration(it) => {
                if !it.import_kind.is_type() {
                    self.report(
                        "`import x = require()` isn't supported in component code. Use an ES import.",
                    );
                }
                true
            }
        }
    }

    /// Drops import bindings that are type-only or never read as a value,
    /// as TypeScript does, and the whole import when no binding is left.
    fn elide_type_only_imports(&mut self) {
        let imports = std::mem::take(&mut self.imports);
        for import in imports {
            let elided = import
                .bindings
                .iter()
                .filter(|binding| {
                    binding.type_only || !self.value_references.contains(&binding.local)
                })
                .map(|binding| binding.span)
                .collect::<Vec<_>>();
            if elided.len() == import.bindings.len() {
                self.blank_statement(import.span);
            } else {
                for span in elided {
                    self.blank(span);
                }
            }
        }
    }
}

impl<'a> Visit<'a> for TypeStripper<'_> {
    fn visit_statement(&mut self, it: &Statement<'a>) {
        let type_only = match it {
            Statement::VariableDeclaration(_)
            | Statement::FunctionDeclaration(_)
            | Statement::ClassDeclaration(_)
            | Statement::TSTypeAliasDeclaration(_)
            | Statement::TSInterfaceDeclaration(_)
            | Statement::TSEnumDeclaration(_)
            | Statement::TSModuleDeclaration(_)
            | Statement::TSGlobalDeclaration(_)
            | Statement::TSImportEqualsDeclaration(_) => {
                let declaration = it.as_declaration().expect("declaration statement");
                self.type_only_declaration(declaration)
            }
            Statement::TSNamespaceExportDeclaration(_) => true,
            Statement::TSExportAssignment(_) => {
                self.report("`export =` isn't supported in component code. Use an ES export.");
                true
            }
            _ => false,
        };
        if type_only {
            self.blank_statement(it.span());
        } else {
            walk::walk_statement(self, it);
        }
    }

    fn visit_import_declaration(&mut self, it: &ImportDeclaration<'a>) {
        if it.import_kind.is_type() {
            self.blank_statement(it.span);
            return;
        }
        // Side-effect imports (`import "x"`) have no bindings and always stay.
        let Some(specifiers) = &it.specifiers else {
            return;
        };
        if specifiers.is_empty() {
            return;
        }
        let bindings = specifiers
            .iter()
            .map(|specifier| {
                let (local, type_only, in_braces) = match specifier {
                    ImportDeclarationSpecifier::ImportSpecifier(named) => {
                        (&named.local, named.import_kind.is_type(), true)
                    }
                    ImportDeclarationSpecifier::ImportDefaultSpecifier(default) => {
                        (&default.local, false, false)
                    }
                    ImportDeclarationSpecifier::ImportNamespaceSpecifier(namespace) => {
                        (&namespace.local, false, false)
                    }
                };
                ImportBinding {
                    // A trailing comma is fine inside braces, but not after a
                    // default or namespace binding.
                    span: self.with_separator(specifier.span(), !in_braces),
                    local: local.name.to_string(),
                    type_only,
                }
            })
            .collect();
        self.imports.push(ImportStatement {
            span: it.span,
            bindings,
        });
    }

    fn visit_export_named_declaration(&mut self, it: &ExportNamedDeclaration<'a>) {
        if it.export_kind.is_type() {
            self.blank_statement(it.span);
            return;
        }
        if let Some(declaration) = &it.declaration {
            if self.type_only_declaration(declaration) {
                self.blank_statement(it.span);
                return;
            }
            walk::walk_export_named_declaration(self, it);
            return;
        }
        let type_specifiers = it
            .specifiers
            .iter()
            .filter(|specifier| specifier.export_kind.is_type())
            .collect::<Vec<_>>();
        if !it.specifiers.is_empty() && type_specifiers.len() == it.specifiers.len() {
            self.blank_statement(it.span);
            return;
        }
        for specifier in &it.specifiers {
            if specifier.export_kind.is_type() {
                let span = self.with_separator(specifier.span, false);
                self.blank(span);
            } else {
                self.visit_export_specifier(specifier);
            }
        }
    }

    fn visit_export_default_declaration(&mut self, it: &ExportDefaultDeclaration<'a>) {
        match &it.declaration {
            ExportDefaultDeclarationKind::TSInterfaceDeclaration(_) => {
                self.blank_statement(it.span);
            }
            ExportDefaultDeclarationKind::FunctionDeclaration(function)
                if function.body.is_none() =>
            {
                self.blank_statement(it.span);
            }
            _ => walk::walk_export_default_declaration(self, it),
        }
    }

    fn visit_export_all_declaration(&mut self, it: &ExportAllDeclaration<'a>) {
        if it.export_kind.is_type() {
            self.blank_statement(it.span);
        }
    }

    fn visit_identifier_reference(&mut self, it: &IdentifierReference<'a>) {
        self.value_references.insert(it.name.to_string());
    }

    fn visit_ts_type_annotation(&mut self, it: &TSTypeAnnotation<'a>) {
        self.blank(it.span);
    }

    fn visit_ts_type_parameter_declaration(&mut self, it: &TSTypeParameterDeclaration<'a>) {
        self.blank(it.span);
    }

    fn visit_ts_type_parameter_instantiation(&mut self, it: &TSTypeParameterInstantiation<'a>) {
        self.blank(it.span);
    }

    fn visit_ts_this_parameter(&mut self, it: &TSThisParameter<'a>) {
        let span = self.with_separator(it.span, false);
        self.blank(span);
    }

    fn visit_ts_as_expression(&mut self, it: &TSAsExpression<'a>) {
        self.blank(Span::new(it.expression.span().end, it.span.end));
        self.visit_expression(&it.expression);
    }

    fn visit_ts_satisfies_expression(&mut self, it: &TSSatisfiesExpression<'a>) {
        self.blank(Span::new(it.expression.span().end, it.span.end));
        self.visit_expression(&it.expression);
    }

    fn visit_ts_type_assertion(&mut self, it: &TSTypeAssertion<'a>) {
        self.blank(Span::new(it.span.start, it.expression.span().start));
        self.visit_expression(&it.expression);
    }

    fn visit_ts_non_null_expression(&mut self, it: &TSNonNullExpression<'a>) {
        self.blank_marker(it.expression.span().end, it.span.end, b'!');
        self.visit_expression(&it.expression);
    }

    fn visit_variable_declarator(&mut self, it: &VariableDeclarator<'a>) {
        if it.definite {
            let end = it
                .type_annotation
                .as_ref()
                .map_or(it.span.end, |annotation| annotation.span.start);
            self.blank_marker(it.id.span().end, end, b'!');
        }
        walk::walk_variable_declarator(self, it);
    }

    fn visit_formal_parameter(&mut self, it: &FormalParameter<'a>) {
        if it.accessibility.is_some() || it.readonly || it.r#override {
            self.report(
                "TypeScript parameter properties aren't supported in component code. Declare the field and assign it in the constructor.",
            );
        }
        if it.optional {
            let end = it
                .type_annotation
                .as_ref()
                .map(|annotation| annotation.span.start)
                .or_else(|| {
                    it.initializer
                        .as_ref()
                        .map(|initializer| initializer.span().start)
                })
                .unwrap_or(it.span.end);
            self.blank_marker(it.pattern.span().end, end, b'?');
        }
        walk::walk_formal_parameter(self, it);
    }

    fn visit_arrow_function_expression(&mut self, it: &ArrowFunctionExpression<'a>) {
        if let Some(type_parameters) = &it.type_parameters {
            self.visit_ts_type_parameter_declaration(type_parameters);
        }
        self.visit_formal_parameters(&it.params);
        if let Some(return_type) = &it.return_type {
            let params_end = it.params.span.end;
            let gap = &self.source[params_end as usize..return_type.span.end as usize];
            let closes_with_paren =
                params_end > 0 && self.source.as_bytes()[params_end as usize - 1] == b')';
            if closes_with_paren && gap.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
                // A line break between `)` and `=>` is a syntax error, so a
                // multi-line return type takes the `)` with it to its end.
                self.blank(Span::new(params_end - 1, params_end));
                self.push(return_type.span, EditKind::ClosingParen);
            } else {
                self.blank(return_type.span);
            }
        }
        self.visit_function_body(&it.body);
    }

    fn visit_class(&mut self, it: &Class<'a>) {
        if it.r#abstract {
            // `abstract` sits before the `class` keyword, after any decorators.
            let head_start = it.decorators.last().map_or(it.span.start, |d| d.span.end);
            let head = &self.source[head_start as usize..it.body.span.start as usize];
            if let Some(keyword) = head.find("class") {
                self.blank_modifiers(head_start, head_start + keyword as u32);
            }
        }
        if let (Some(first), Some(last)) = (it.implements.first(), it.implements.last()) {
            let head = &self.source[it.span.start as usize..first.span.start as usize];
            if let Some(keyword) = head.rfind("implements") {
                self.blank(Span::new(it.span.start + keyword as u32, last.span.end));
            }
        }
        walk::walk_class(self, it);
    }

    fn visit_ts_class_implements(&mut self, _it: &TSClassImplements<'a>) {}

    fn visit_class_element(&mut self, it: &ClassElement<'a>) {
        if let ClassElement::TSIndexSignature(signature) = it {
            self.blank(signature.span);
            return;
        }
        walk::walk_class_element(self, it);
    }

    fn visit_method_definition(&mut self, it: &MethodDefinition<'a>) {
        if it.r#type == MethodDefinitionType::TSAbstractMethodDefinition || it.value.body.is_none()
        {
            self.blank(it.span);
            return;
        }
        let head_start = it.decorators.last().map_or(it.span.start, |d| d.span.end);
        self.blank_modifiers(head_start, it.key.span().start);
        if it.optional {
            let params_start = it
                .value
                .type_parameters
                .as_ref()
                .map_or(it.value.params.span.start, |parameters| {
                    parameters.span.start
                });
            self.blank_marker(it.key.span().end, params_start, b'?');
        }
        walk::walk_method_definition(self, it);
    }

    fn visit_property_definition(&mut self, it: &PropertyDefinition<'a>) {
        if it.declare || it.r#type == PropertyDefinitionType::TSAbstractPropertyDefinition {
            self.blank(it.span);
            return;
        }
        let head_start = it.decorators.last().map_or(it.span.start, |d| d.span.end);
        self.blank_modifiers(head_start, it.key.span().start);
        if it.optional || it.definite {
            let end = it
                .type_annotation
                .as_ref()
                .map(|annotation| annotation.span.start)
                .or_else(|| it.value.as_ref().map(|value| value.span().start))
                .unwrap_or(it.span.end);
            let marker = if it.optional { b'?' } else { b'!' };
            self.blank_marker(it.key.span().end, end, marker);
        }
        walk::walk_property_definition(self, it);
    }
}

fn apply_edits(code: &str, mut edits: Vec<Edit>) -> String {
    // Outer edits first, so edits nested inside an erased range are skipped.
    edits.sort_by(|a, b| a.start.cmp(&b.start).then(b.end.cmp(&a.end)));
    let mut output = String::with_capacity(code.len());
    let mut cursor = 0;
    for edit in edits {
        if edit.start < cursor {
            continue;
        }
        output.push_str(&code[cursor..edit.start]);
        let mut blank = String::with_capacity(edit.end - edit.start);
        for character in code[edit.start..edit.end].chars() {
            if matches!(character, '\n' | '\r' | '\u{2028}' | '\u{2029}') {
                blank.push(character);
            } else {
                // One space per UTF-16 unit keeps source map columns intact.
                for _ in 0..character.len_utf16() {
                    blank.push(' ');
                }
            }
        }
        match edit.kind {
            EditKind::Blank => {}
            EditKind::Statement if blank.starts_with(' ') => blank.replace_range(..1, ";"),
            EditKind::ClosingParen if blank.ends_with(' ') => {
                let last = blank.len() - 1;
                blank.replace_range(last.., ")");
            }
            EditKind::Statement | EditKind::ClosingParen => {}
        }
        output.push_str(&blank);
        cursor = edit.end;
    }
    output.push_str(&code[cursor..]);
    output
}

#[cfg(test)]
mod tests {
    use super::strip_typescript;

    fn strip(code: &str) -> String {
        strip_typescript(code).expect("strip should succeed")
    }

    fn assert_parses_as_javascript(code: &str) {
        let allocator = oxc_allocator::Allocator::default();
        let parsed = oxc_parser::Parser::new(&allocator, code, oxc_span::SourceType::mjs()).parse();
        assert!(
            !parsed.panicked && parsed.errors.is_empty(),
            "expected plain JavaScript, got {:?} for:\n{code}",
            parsed.errors
        );
    }

    /// `code` with each of `erased` overwritten by spaces of the same length.
    fn blanked(code: &str, erased: &[&str]) -> String {
        erased.iter().fold(code.to_owned(), |code, part| {
            code.replacen(part, &" ".repeat(part.len()), 1)
        })
    }

    #[test]
    fn erases_casts_generics_and_non_null_assertions_in_place() {
        let code = "const input = event.currentTarget as HTMLInputElement\nconst box = root.querySelector<Box>(\"x\")!\nconst n = (e as CustomEvent<{ v: string }>).detail satisfies Detail\n";
        let stripped = strip(code);
        assert_eq!(
            stripped,
            blanked(
                code,
                &[
                    " as HTMLInputElement",
                    "<Box>",
                    "!",
                    " as CustomEvent<{ v: string }>",
                    " satisfies Detail",
                ],
            )
        );
        assert_parses_as_javascript(&stripped);
    }

    #[test]
    fn erases_parameter_and_return_annotations() {
        let code = "const f = (e: MouseEvent, x?: number): void => {}\nfunction g<T>(this: Window, value: T = 1 as T): T { return value }\nlet late!: string\n";
        let stripped = strip(code);
        assert!(!stripped.contains("MouseEvent"), "{stripped}");
        assert!(!stripped.contains("this"), "{stripped}");
        assert!(!stripped.contains('?'), "{stripped}");
        assert!(!stripped.contains('!'), "{stripped}");
        assert_parses_as_javascript(&stripped);
    }

    #[test]
    fn keeps_line_breaks_and_moves_the_paren_of_a_multi_line_arrow_return_type() {
        let code = "const f = (a): {\n  b: number\n} => ({ b: a })\n";
        let stripped = strip(code);
        assert_eq!(stripped.lines().count(), code.lines().count());
        assert!(stripped.starts_with("const f = (a "), "{stripped}");
        assert_parses_as_javascript(&stripped);
    }

    #[test]
    fn erases_type_only_statements_with_a_guarding_semicolon() {
        let code =
            "let x = 1\ntype A = string\ninterface B { a: A }\ndeclare const c: number\n(x)\n";
        let stripped = strip(code);
        assert_eq!(stripped.lines().nth(1).map(str::trim), Some(";"));
        assert!(!stripped.contains("interface"), "{stripped}");
        assert_parses_as_javascript(&stripped);
    }

    #[test]
    fn elides_type_only_and_unused_imports_like_typescript() {
        let code = "import { load, type Option } from \"./a.ts\"\nimport type { Only } from \"./b\"\nimport { Element } from \"./c\"\nimport Default, { type T } from \"./d\"\nimport \"./side-effect\"\nconst el: Element = load(Default)\n";
        let stripped = strip(code);
        assert!(stripped.contains("import { load,"), "{stripped}");
        assert!(!stripped.contains("Option"), "{stripped}");
        assert!(!stripped.contains("Only"), "{stripped}");
        assert!(!stripped.contains("\"./c\""), "{stripped}");
        assert!(stripped.contains("import Default,"), "{stripped}");
        assert!(stripped.contains("import \"./side-effect\""), "{stripped}");
        assert_parses_as_javascript(&stripped);
    }

    #[test]
    fn drops_a_default_import_used_only_as_a_type_without_leaving_a_comma() {
        let code = "import Kind, * as ns from \"./k\"\nconst v: Kind = ns.value\n";
        let stripped = strip(code);
        assert!(!stripped.contains("Kind"), "{stripped}");
        assert_parses_as_javascript(&stripped);
    }

    #[test]
    fn erases_class_member_types_and_modifiers() {
        let code = "const C = class Box<T> extends Base<T> implements Shape, Other {\n  private readonly size: number = 1\n  declare hidden: string\n  label?: string\n  [key: string]: unknown\n  public static make?(): void {}\n  override get area(): number { return this.size }\n  @tag(\"größe\") protected static width = 2\n}\n";
        let stripped = strip(code);
        for word in [
            "private",
            "readonly",
            "declare",
            "implements",
            "public",
            "override",
            "protected",
        ] {
            assert!(!stripped.contains(word), "{word} left in {stripped}");
        }
        // Modifiers after a decorator with non-ASCII text are found by byte.
        assert!(stripped.contains("static width = 2"), "{stripped}");
        assert!(stripped.contains("static make"), "{stripped}");
        assert_parses_as_javascript(&stripped);
    }

    #[test]
    fn erases_abstract_classes_and_members() {
        let code = "abstract class readonly extends Base {\n  abstract size(): number\n  abstract label: string\n  area() { return 1 }\n}\nnew (class extends readonly { size() { return 2 } })()\n";
        let stripped = strip(code);
        assert!(!stripped.contains("abstract"), "{stripped}");
        assert!(
            stripped.contains("class readonly extends Base"),
            "{stripped}"
        );
        assert_parses_as_javascript(&stripped);
    }

    #[test]
    fn rejects_typescript_that_needs_code_generation() {
        for code in [
            "function f() { enum Color { Red } return Color.Red }",
            "class A { constructor(private x: number) {} }",
        ] {
            let error = strip_typescript(code).expect_err("should be rejected");
            assert!(error.to_string().contains("aren't supported"), "{error}");
        }
    }

    #[test]
    fn leaves_plain_javascript_and_unparsable_code_unchanged() {
        let javascript = "import { a } from \"x\"\nexport class A { #b = a < 1 ? 2 : 3 }\n";
        assert_eq!(strip(javascript), javascript);
        let broken = "const = ;";
        assert_eq!(strip(broken), broken);
    }
}
