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
//! `namespace`, parameter properties, parameter decorators,
//! `import x = require()`, `export =`) are reported as unsupported syntax.

use std::borrow::Cow;
use std::collections::HashSet;

#[cfg(test)]
use oxc_allocator::Allocator;
use oxc_ast::ast::{
    AccessorProperty, AccessorPropertyType, ArrowFunctionExpression, Class, ClassElement,
    Declaration, ExportAllDeclaration, ExportDeclaration, ExportDefaultDeclaration,
    ExportDefaultDeclarationKind, ExportFromDeclaration, ExportNamedDeclaration, ExportSpecifier,
    Expression, FormalParameter, FormalParameterRest, Function, IdentifierReference,
    ImportDeclaration, ImportDeclarationSpecifier, ImportOrExportKind, MethodDefinition,
    MethodDefinitionType, Program, PropertyDefinition, PropertyDefinitionType, Statement,
    TSAsExpression, TSClassImplements, TSNonNullExpression, TSSatisfiesExpression, TSThisParameter,
    TSTypeAnnotation, TSTypeAssertion, TSTypeParameterDeclaration, TSTypeParameterInstantiation,
    VariableDeclarator,
};
use oxc_ast_visit::{Visit, walk};
#[cfg(test)]
use oxc_parser::Parser;
#[cfg(test)]
use oxc_span::SourceType;
use oxc_span::{GetSpan, Span};

#[cfg(test)]
use crate::error::CompilerResult;
use crate::error::{CompilerError, DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX, unsupported_with_code};
use crate::naming::is_pascal_case_identifier;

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

/// Pre-computed TypeScript erasure edits for a parsed `.wc.tsx` module.
///
/// Built once from the initial OXC [`Program`] so code generation can slice
/// already-erased JavaScript snippets without re-parsing the larger generated
/// output.
#[derive(Debug, Clone, Default)]
pub(crate) struct TypeErasurePlan {
    /// Strictly non-overlapping edits sorted by `start` byte offset in the
    /// original source.
    edits: Vec<Edit>,
    /// Unsupported TypeScript construct message, if any was encountered.
    unsupported: Option<String>,
}

impl TypeErasurePlan {
    pub(crate) fn from_program(source: &str, program: &Program<'_>) -> Self {
        let mut stripper = TypeStripper {
            source,
            edits: Vec::new(),
            imports: Vec::new(),
            value_references: HashSet::new(),
            unsupported: None,
            skip_component_void_statements: true,
        };
        stripper.visit_program(program);
        stripper.elide_type_only_imports();
        Self {
            edits: normalize_edits(stripper.edits),
            unsupported: stripper.unsupported,
        }
    }

    pub(crate) fn unsupported_error(&self) -> Option<CompilerError> {
        self.unsupported.as_ref().map(|message| {
            unsupported_with_code(
                DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
                message.clone(),
                DIAGNOSTIC_HINT_TYPESCRIPT_RUNTIME,
            )
        })
    }

    /// Returns whether a statement spanning `start..end` was blanked in full
    /// (for example an import whose bindings are all type-only or unused).
    pub(crate) fn is_blanked_statement(&self, start: usize, end: usize) -> bool {
        let index = self.edits.partition_point(|edit| edit.end <= start);
        self.edits.get(index).is_some_and(|edit| {
            edit.start <= start && edit.end >= end && matches!(edit.kind, EditKind::Leading(';'))
        })
    }

    /// Returns `source[start..end]` with any overlapping TypeScript edits
    /// applied. Borrows directly when no edit falls inside `start..end`.
    pub(crate) fn slice<'s>(&self, source: &'s str, start: usize, end: usize) -> Cow<'s, str> {
        let slice = &source[start..end];
        if self.edits.is_empty() || start >= end {
            return Cow::Borrowed(slice);
        }
        let first = self.edits.partition_point(|edit| edit.end <= start);
        if first >= self.edits.len() || self.edits[first].start >= end {
            return Cow::Borrowed(slice);
        }
        let mut output = String::with_capacity(end - start);
        let mut cursor = start;
        for edit in &self.edits[first..] {
            if edit.start >= end {
                break;
            }
            let edit_start = edit.start.max(start);
            let edit_end = edit.end.min(end);
            if edit_start < cursor {
                continue;
            }
            output.push_str(&source[cursor..edit_start]);
            let kind = match edit.kind {
                EditKind::Blank => EditKind::Blank,
                EditKind::Leading(ch) if edit.start >= start => EditKind::Leading(ch),
                EditKind::Trailing(ch) if edit.end <= end => EditKind::Trailing(ch),
                EditKind::Leading(_) | EditKind::Trailing(_) => EditKind::Blank,
            };
            push_blanked(&mut output, &source[edit_start..edit_end], kind);
            cursor = edit_end;
        }
        output.push_str(&source[cursor..end]);
        Cow::Owned(output)
    }
}

/// Returns `code` with all TypeScript-only syntax replaced by whitespace.
///
/// Code the TypeScript parser rejects is returned unchanged: this pass only
/// removes types and never turns a module that parsed into one that doesn't.
#[cfg(test)]
pub(crate) fn strip_typescript(code: &str) -> CompilerResult<String> {
    let allocator = Allocator::default();
    let source_type = SourceType::mjs().with_typescript(true);
    let parsed = Parser::new(&allocator, code, source_type).parse();
    if parsed.fatal_error || !parsed.diagnostics.is_empty() {
        return Ok(code.to_owned());
    }

    let mut stripper = TypeStripper {
        source: code,
        edits: Vec::new(),
        imports: Vec::new(),
        value_references: HashSet::new(),
        unsupported: None,
        skip_component_void_statements: false,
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
    /// Replace the range with whitespace that starts with this character.
    /// Erased statements and class members start with `;`, so the previous
    /// line can't run on into the next one.
    Leading(char),
    /// Replace the range with whitespace that ends with this character.
    Trailing(char),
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
    /// When analyzing the authored `.wc.tsx` program, skip `void ident;`
    /// statements at the top level of an exported component function because
    /// the compiler drops them rather than emitting them.
    skip_component_void_statements: bool,
}

impl TypeStripper<'_> {
    fn blank(&mut self, span: Span) {
        self.push(span, EditKind::Blank);
    }

    fn blank_statement(&mut self, span: Span) {
        self.push(span, EditKind::Leading(';'));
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

    fn report_parameter_decorator(&mut self) {
        self.report("Parameter decorators aren't supported in component code. They are TypeScript-only and have no JavaScript equivalent.");
    }

    /// Blanks `marker` (`?` or `!`) when it is the next token after `start`,
    /// or after the `]` that closes a computed key there.
    fn blank_marker(&mut self, start: u32, end: u32, marker: u8) {
        let bytes = self.source.as_bytes();
        let (mut at, _) = self.skip_trivia(start as usize);
        if bytes.get(at) == Some(&b']') {
            (at, _) = self.skip_trivia(at + 1);
        }
        if at < end as usize && bytes.get(at) == Some(&marker) {
            self.blank(Span::new(at as u32, at as u32 + 1));
        }
    }

    /// The offset of the next token at or after `start`, skipping whitespace
    /// and comments, and whether a line break came before it.
    fn skip_trivia(&self, start: usize) -> (usize, bool) {
        let source = self.source;
        let bytes = source.as_bytes();
        let mut at = start;
        let mut line_break = false;
        while at < bytes.len() {
            if bytes[at..].starts_with(b"//") {
                at = source[at..]
                    .find(['\n', '\r', '\u{2028}', '\u{2029}'])
                    .map_or(bytes.len(), |end| at + end);
                continue;
            }
            if bytes[at..].starts_with(b"/*") {
                let end = source[at + 2..]
                    .find("*/")
                    .map_or(bytes.len(), |end| at + 2 + end + 2);
                line_break |= source[at..end].contains(['\n', '\r', '\u{2028}', '\u{2029}']);
                at = end;
                continue;
            }
            let Some(character) = source[at..].chars().next() else {
                break;
            };
            if !character.is_whitespace() && character != '\u{feff}' {
                break;
            }
            line_break |= matches!(character, '\n' | '\r' | '\u{2028}' | '\u{2029}');
            at += character.len_utf8();
        }
        (at, line_break)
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
    /// or, when there is no next item and `previous_end` is given, over the
    /// comma after the previous item.
    fn with_separator(&self, span: Span, previous_end: Option<u32>) -> Span {
        let bytes = self.source.as_bytes();
        let (end, _) = self.skip_trivia(span.end as usize);
        if bytes.get(end) == Some(&b',') {
            return Span::new(span.start, end as u32 + 1);
        }
        if let Some(previous_end) = previous_end {
            let (comma, _) = self.skip_trivia(previous_end as usize);
            if comma < span.start as usize && bytes[comma] == b',' {
                return Span::new(comma as u32, span.end);
            }
        }
        span
    }

    /// The identifier-like word starting at `at`, or `""`.
    fn word_at(&self, at: usize) -> &str {
        let rest = &self.source[at.min(self.source.len())..];
        let end = rest
            .find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '$'))
            .unwrap_or(rest.len());
        &rest[..end]
    }

    /// Blanks the ` as T` or ` satisfies T` tail of an expression. When the
    /// next line starts with `(`, `[`, or a template, TypeScript ends the
    /// statement after the type, but JavaScript would continue the
    /// expression into that line, so the tail ends with a `;` instead.
    fn blank_type_tail(&mut self, start: u32, end: u32) {
        let (next, line_break) = self.skip_trivia(end as usize);
        let continues = matches!(self.source.as_bytes().get(next), Some(b'(' | b'[' | b'`'));
        let kind = if line_break && continues {
            EditKind::Trailing(';')
        } else {
            EditKind::Blank
        };
        self.push(Span::new(start, end), kind);
    }

    fn type_only_declaration(&mut self, declaration: &Declaration<'_>) -> bool {
        match declaration {
            Declaration::TSTypeAliasDeclaration(_)
            | Declaration::TSInterfaceDeclaration(_)
            | Declaration::TSGlobalDeclaration(_) => true,
            Declaration::VariableDeclaration(it) => it.declare,
            Declaration::FunctionDeclaration(it) => it.declare || it.body.is_none(),
            Declaration::ClassDeclaration(it) => it.declare,
            Declaration::TSExternalModuleDeclaration(it) => {
                if !it.declare {
                    self.report(
                        "TypeScript namespaces aren't supported in component code. Move the values to a regular module.",
                    );
                }
                true
            }
            Declaration::TSNamespaceDeclaration(it) => {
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
    fn visit_export_specifiers_list<'a>(
        &mut self,
        span: Span,
        export_kind: ImportOrExportKind,
        specifiers: &[ExportSpecifier<'a>],
    ) {
        if export_kind.is_type() {
            self.blank_statement(span);
            return;
        }
        let type_specifiers = specifiers
            .iter()
            .filter(|specifier| specifier.export_kind.is_type())
            .count();
        if !specifiers.is_empty() && type_specifiers == specifiers.len() {
            self.blank_statement(span);
            return;
        }
        for specifier in specifiers {
            if specifier.export_kind.is_type() {
                let span = self.with_separator(specifier.span, None);
                self.blank(span);
            } else {
                self.visit_export_specifier(specifier);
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
            | Statement::TSExternalModuleDeclaration(_)
            | Statement::TSNamespaceDeclaration(_)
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
            .enumerate()
            .map(|(index, specifier)| {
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
                    span: self.with_separator(
                        specifier.span(),
                        index
                            .checked_sub(1)
                            .filter(|_| !in_braces)
                            .map(|previous| specifiers[previous].span().end),
                    ),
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

    fn visit_export_declaration(&mut self, it: &ExportDeclaration<'a>) {
        if self.type_only_declaration(&it.declaration) {
            self.blank_statement(it.span);
            return;
        }
        if self.skip_component_void_statements
            && let Declaration::FunctionDeclaration(function) = &it.declaration
            && is_exported_component_function(function)
        {
            self.visit_component_function(function);
            return;
        }
        walk::walk_export_declaration(self, it);
    }

    fn visit_export_named_declaration(&mut self, it: &ExportNamedDeclaration<'a>) {
        self.visit_export_specifiers_list(it.span, it.export_kind, &it.specifiers);
    }

    fn visit_export_from_declaration(&mut self, it: &ExportFromDeclaration<'a>) {
        self.visit_export_specifiers_list(it.span, it.export_kind, &it.specifiers);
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
            ExportDefaultDeclarationKind::FunctionDeclaration(function)
                if self.skip_component_void_statements
                    && is_exported_component_function(function) =>
            {
                self.visit_component_function(function);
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
        let span = self.with_separator(it.span, None);
        self.blank(span);
    }

    fn visit_ts_as_expression(&mut self, it: &TSAsExpression<'a>) {
        self.blank_type_tail(it.expression.span().end, it.span.end);
        self.visit_expression(&it.expression);
    }

    fn visit_ts_satisfies_expression(&mut self, it: &TSSatisfiesExpression<'a>) {
        self.blank_type_tail(it.expression.span().end, it.span.end);
        self.visit_expression(&it.expression);
    }

    fn visit_ts_type_assertion(&mut self, it: &TSTypeAssertion<'a>) {
        self.blank(Span::new(it.span.start, it.expression.span().start));
        self.visit_expression(&it.expression);
    }

    fn visit_ts_non_null_expression(&mut self, it: &TSNonNullExpression<'a>) {
        if it.span.end > 0 && self.source.as_bytes()[it.span.end as usize - 1] == b'!' {
            self.blank(Span::new(it.span.end - 1, it.span.end));
        }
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
        if !it.decorators.is_empty() {
            self.report_parameter_decorator();
        }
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

    fn visit_formal_parameter_rest(&mut self, it: &FormalParameterRest<'a>) {
        if !it.decorators.is_empty() {
            self.report_parameter_decorator();
        }
        walk::walk_formal_parameter_rest(self, it);
    }

    fn visit_arrow_function_expression(&mut self, it: &ArrowFunctionExpression<'a>) {
        if let Some(type_parameters) = &it.type_parameters {
            let params_start = it.params.span.start as usize;
            let multi_line = self.source[type_parameters.span.start as usize..params_start]
                .contains(['\n', '\r', '\u{2028}', '\u{2029}']);
            if it.r#async && multi_line && self.source.as_bytes()[params_start] == b'(' {
                // `async` and `(` must share a line, so the `(` moves up to
                // where the `<` of the type parameters was.
                self.push(type_parameters.span, EditKind::Leading('('));
                self.blank(Span::new(params_start as u32, params_start as u32 + 1));
            } else {
                self.visit_ts_type_parameter_declaration(type_parameters);
            }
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
                self.push(return_type.span, EditKind::Trailing(')'));
            } else {
                self.blank(return_type.span);
            }
        }
        self.visit_arrow_function_body(&it.body);
    }

    fn visit_class(&mut self, it: &Class<'a>) {
        // Decorators written before `export` belong to the class but sit
        // outside its span, so the head starts at the later of the two.
        let head_start = it
            .decorators
            .last()
            .map_or(it.span.start, |d| d.span.end.max(it.span.start));
        let (mut head, _) = self.skip_trivia(head_start as usize);
        if self.word_at(head) == "abstract" {
            if it.r#abstract {
                self.blank(Span::new(head as u32, (head + "abstract".len()) as u32));
            }
            (head, _) = self.skip_trivia(head + "abstract".len());
        }
        let class_keyword_end = if self.word_at(head) == "class" {
            head + "class".len()
        } else {
            head
        };
        if let Some(last) = it.implements.last() {
            let heritage_end = [
                it.id.as_ref().map(|id| id.span.end),
                it.type_parameters
                    .as_ref()
                    .map(|parameters| parameters.span.end),
                it.heritage
                    .as_ref()
                    .map(|heritage| heritage.expression.span().end),
                it.heritage
                    .as_ref()
                    .and_then(|heritage| heritage.type_arguments.as_ref())
                    .map(|arguments| arguments.span.end),
            ]
            .into_iter()
            .flatten()
            .max()
            .map_or(class_keyword_end, |end| end as usize);
            let (keyword, _) = self.skip_trivia(heritage_end);
            if self.word_at(keyword) == "implements" {
                self.blank(Span::new(keyword as u32, last.span.end));
            }
        }
        walk::walk_class(self, it);
    }

    fn visit_ts_class_implements(&mut self, _it: &TSClassImplements<'a>) {}

    fn visit_class_element(&mut self, it: &ClassElement<'a>) {
        if let ClassElement::TSIndexSignature(signature) = it {
            self.blank_statement(signature.span);
            return;
        }
        walk::walk_class_element(self, it);
    }

    fn visit_method_definition(&mut self, it: &MethodDefinition<'a>) {
        if it.r#type == MethodDefinitionType::TSAbstractMethodDefinition || it.value.body.is_none()
        {
            self.blank_statement(it.span);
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

    fn visit_accessor_property(&mut self, it: &AccessorProperty<'a>) {
        if it.r#type == AccessorPropertyType::TSAbstractAccessorProperty {
            self.blank_statement(it.span);
            return;
        }
        let head_start = it.decorators.last().map_or(it.span.start, |d| d.span.end);
        self.blank_modifiers(head_start, it.key.span().start);
        if it.definite {
            let end = it
                .type_annotation
                .as_ref()
                .map(|annotation| annotation.span.start)
                .or_else(|| it.value.as_ref().map(|value| value.span().start))
                .unwrap_or(it.span.end);
            self.blank_marker(it.key.span().end, end, b'!');
        }
        walk::walk_accessor_property(self, it);
    }

    fn visit_property_definition(&mut self, it: &PropertyDefinition<'a>) {
        if it.declare || it.r#type == PropertyDefinitionType::TSAbstractPropertyDefinition {
            self.blank_statement(it.span);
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

fn is_exported_component_function(function: &Function<'_>) -> bool {
    function.body.is_some()
        && function
            .id
            .as_ref()
            .is_some_and(|identifier| is_pascal_case_identifier(identifier.name.as_str()))
}

fn is_void_identifier_statement(statement: &Statement<'_>) -> bool {
    matches!(
        statement,
        Statement::ExpressionStatement(statement)
            if matches!(
                &statement.expression,
                Expression::UnaryExpression(unary)
                    if unary.operator == oxc_syntax::operator::UnaryOperator::Void
                        && matches!(
                            unary.argument.get_inner_expression(),
                            Expression::Identifier(_)
                        )
            )
    )
}

impl TypeStripper<'_> {
    fn visit_component_function(&mut self, function: &Function<'_>) {
        self.visit_formal_parameters(&function.params);
        if let Some(body) = &function.body {
            for statement in &body.statements {
                if !is_void_identifier_statement(statement) {
                    self.visit_statement(statement);
                }
            }
        }
    }
}

fn normalize_edits(mut edits: Vec<Edit>) -> Vec<Edit> {
    // Outer edits first, so edits nested inside an erased range are skipped.
    edits.sort_by(|a, b| a.start.cmp(&b.start).then(b.end.cmp(&a.end)));
    let mut normalized = Vec::with_capacity(edits.len());
    let mut cursor = 0;
    for edit in edits {
        if edit.start < cursor {
            continue;
        }
        cursor = edit.end;
        normalized.push(edit);
    }
    normalized
}

fn push_blanked(output: &mut String, text: &str, kind: EditKind) {
    let mut blank = String::with_capacity(text.len());
    for character in text.chars() {
        if matches!(character, '\n' | '\r' | '\u{2028}' | '\u{2029}') {
            blank.push(character);
        } else {
            // One space per UTF-16 unit keeps source map columns intact.
            for _ in 0..character.len_utf16() {
                blank.push(' ');
            }
        }
    }
    match kind {
        EditKind::Blank => {}
        EditKind::Leading(character) if blank.starts_with(' ') => {
            blank.replace_range(..1, character.encode_utf8(&mut [0; 4]));
        }
        EditKind::Trailing(character) if blank.ends_with(' ') => {
            let last = blank.len() - 1;
            blank.replace_range(last.., character.encode_utf8(&mut [0; 4]));
        }
        EditKind::Leading(_) | EditKind::Trailing(_) => {}
    }
    output.push_str(&blank);
}

#[cfg(test)]
fn apply_edits(code: &str, edits: Vec<Edit>) -> String {
    let edits = normalize_edits(edits);
    let mut output = String::with_capacity(code.len());
    let mut cursor = 0;
    for edit in edits {
        output.push_str(&code[cursor..edit.start]);
        push_blanked(&mut output, &code[edit.start..edit.end], edit.kind);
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
            !parsed.fatal_error && parsed.diagnostics.is_empty(),
            "expected plain JavaScript, got {:?} for:\n{code}",
            parsed.diagnostics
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
    fn ends_the_statement_where_typescript_did_after_an_erased_cast() {
        for next_line in ["(window as Window).focus()", "[a] = [b]", "`tag`"] {
            let code = format!("const input = document.body as HTMLElement\n{next_line}\n");
            let stripped = strip(&code);
            let erased = " ".repeat(" as HTMLElement".len() - 1);
            assert_eq!(
                stripped.lines().next(),
                Some(format!("const input = document.body{erased};").as_str()),
                "{stripped}"
            );
            assert_eq!(stripped.len(), code.len());
            assert_parses_as_javascript(&stripped);
        }
        // A binary operator continues the expression in TypeScript too.
        let continued = strip("const n = value as number\n+ 1\n");
        assert!(!continued.contains(';'), "{continued}");
    }

    #[test]
    fn keeps_async_and_the_parameter_list_on_one_line() {
        let code =
            "const load = async <\n  T extends { id: string },\n>(\n  item: T,\n) => item.id\n";
        let stripped = strip(code);
        assert!(stripped.starts_with("const load = async ("), "{stripped}");
        assert_eq!(stripped.lines().count(), code.lines().count());
        assert_parses_as_javascript(&stripped);
    }

    #[test]
    fn guards_erased_class_members_against_a_following_computed_key() {
        // TypeScript itself needs the `;` after a type before a computed key.
        let code = "class Box {\n  x = foo\n  declare y: string;\n  [k] = 2;\n  [key: string]: unknown;\n  [m]() {}\n}\nabstract class Shape {\n  w = 1\n  abstract area(): number;\n  [n]() {}\n}\n";
        let stripped = strip(code);
        assert!(stripped.contains("  ;"), "{stripped}");
        assert_parses_as_javascript(&stripped);
    }

    #[test]
    fn erases_accessor_modifiers_and_abstract_accessors() {
        let code = "abstract class Box {\n  private accessor count: number = 0\n  override accessor name!: string\n  abstract accessor value: number\n}\n";
        let stripped = strip(code);
        for word in ["private", "override", "abstract", "!"] {
            assert!(!stripped.contains(word), "{word} left in {stripped}");
        }
        assert!(stripped.contains("accessor count"), "{stripped}");
    }

    #[test]
    fn finds_markers_and_keywords_past_comments() {
        let code = "import { type Foo /* type only */, bar } from \"./h.js\"\nimport Default, /* c */ * as ns from \"./k\"\nconst el = bar(Default) /* always present! */ !\nfunction fn(y: Foo, x /* optional? */ ?: number) { return x }\nclass A implements /* implements */ Foo { a = 1 }\nconst B = @dec /* class */ abstract class {}\n";
        let stripped = strip(code);
        assert!(!stripped.contains("Foo"), "{stripped}");
        assert!(!stripped.contains("* as ns"), "{stripped}");
        assert!(stripped.contains("/* always present! */"), "{stripped}");
        assert!(stripped.contains("/* optional? */"), "{stripped}");
        assert!(!stripped.contains("implements"), "{stripped}");
        assert!(!stripped.contains("abstract"), "{stripped}");
        assert_parses_as_javascript(&stripped);
    }

    #[test]
    fn erases_implements_and_abstract_in_every_class_head() {
        for code in [
            "const C = class implements Foo { a = 1 }\n",
            "export default class implements Foo { a = 1 }\n",
            "export default abstract class implements Foo { a = 1 }\n",
            "@dec export abstract class A {}\n",
            "@dec export default abstract class A {}\n",
        ] {
            let stripped = strip(code);
            assert!(!stripped.contains("implements"), "{stripped}");
            assert!(!stripped.contains("abstract"), "{stripped}");
            assert_parses_as_javascript(&stripped);
        }
    }

    #[test]
    fn finds_the_comma_before_a_namespace_import_past_any_comment() {
        for code in [
            "import Default, // unused\n  * as ns from \"./k\"\nconsole.log(Default)\n",
            "const a = [1, /* c */ 2]\nimport Default, // */\n  * as ns from \"./k\"\nconsole.log(Default, a)\n",
            "import Default, /* a /* b */ * as ns from \"./k\"\nconsole.log(Default)\n",
            "import Default,\u{00a0}* as ns from \"./k\"\nconsole.log(Default)\n",
        ] {
            let stripped = strip(code);
            assert!(!stripped.contains("* as ns"), "{stripped}");
            assert!(stripped.contains("import Default "), "{stripped}");
            assert_parses_as_javascript(&stripped);
        }
        let array = strip("const a = [1, /* c */ 2]\nimport D, * as ns from \"./k\"\nD(a)\n");
        assert!(array.starts_with("const a = [1, /* c */ 2]"), "{array}");
    }

    #[test]
    fn rejects_typescript_that_needs_code_generation() {
        for code in [
            "function f() { enum Color { Red } return Color.Red }",
            "class A { constructor(private x: number) {} }",
            "class A { m(@dec x: number) { return x } }",
            "namespace Types { export type Id = string }",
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
