use super::{
    AttributeValue, CodeGenerator, CompilerResult, ComponentModule, TemplateAttribute,
    TemplateChild, TemplateElement, format_error, text_chunks,
};
use oxc_allocator::Allocator;
use oxc_ast::ast::{Expression, IdentifierReference, StaticMemberExpression};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Parser;
use oxc_span::SourceType;
use std::fmt::Write as _;

/// Only the DOM and an optional native value model can change independently of Naos.
pub(super) fn eligible(module: &ComponentModule) -> bool {
    module.options.shadow
        && module.props.is_empty()
        && module.states.is_empty()
        && module.computed.is_empty()
        && module.keyed_selectors.is_empty()
        && module.effects.is_empty()
        && module.inspects.is_empty()
        && module.events.is_empty()
        && module.connected_callbacks.is_empty()
        && module.disconnected_callbacks.is_empty()
        && module.clx_local.is_none()
        && static_element(&module.template)
        && module.form_controls.iter().all(|form| {
            form.model.is_some()
                && form.disabled_expression.is_none()
                && [
                    Some(&form.value_expression),
                    form.state_expression.as_ref(),
                    form.validate_callback.as_ref(),
                    form.after_validate_callback.as_ref(),
                    form.restore_callback.as_ref(),
                    form.reset_callback.as_ref(),
                ]
                .into_iter()
                .flatten()
                .all(|expression| host_element_only(expression, &form.local_name))
        })
}

fn static_element(element: &TemplateElement) -> bool {
    // A native template owns an inert fragment, requiring a different hydration lookup.
    element.tag_name.starts_with(|c: char| c.is_ascii_lowercase())
        && element.tag_name != "template"
        && element.attributes.iter().all(|attribute| matches!(attribute,
            TemplateAttribute::Named { name, value: AttributeValue::Boolean | AttributeValue::Static(_) } if name != "ref"))
        && element.children.iter().all(|child| match child {
            TemplateChild::Element(child) => static_element(child),
            TemplateChild::Text(text) => text_chunks(text).is_empty(),
            _ => false,
        })
}

fn host_element_only(source: &str, form: &str) -> bool {
    let allocator = Allocator::default();
    let Ok(expression) = Parser::new(&allocator, source, SourceType::tsx()).parse_expression()
    else {
        return false;
    };
    let mut usage = HostUsage {
        supported: true,
        form,
    };
    usage.visit_expression(&expression);
    usage.supported
}

struct HostUsage<'a> {
    form: &'a str,
    supported: bool,
}

impl<'a> Visit<'a> for HostUsage<'_> {
    fn visit_static_member_expression(&mut self, member: &StaticMemberExpression<'a>) {
        if member.property.name == "element"
            && let Expression::CallExpression(call) = &member.object
            && call.arguments.is_empty()
            && matches!(&call.callee, Expression::Identifier(id) if id.name == "host")
        {
            return;
        }
        walk::walk_static_member_expression(self, member);
    }

    fn visit_identifier_reference(&mut self, id: &IdentifierReference<'a>) {
        if id.name == self.form || matches!(id.name.as_str(), "host" | "eval") {
            self.supported = false;
        }
    }
}

impl CodeGenerator<'_> {
    pub(super) fn emit_static_imports(&self, code: &mut String) -> CompilerResult<()> {
        let mut imports = vec![
            "createStaticShadow as __naosCreateStaticShadow",
            "prepareShadow as __naosPrepareShadow",
        ];
        if !self.module.options.styles.is_empty() {
            imports.push("lazySheet as __naosLazySheet");
        }
        if !self.module.form_controls.is_empty() {
            imports.push("reportElementError as __naosReportElementError");
        }
        writeln!(
            code,
            "import {{ {} }} from \"@naos-ui/runtime/static-shadow\";",
            imports.join(", ")
        )
        .map_err(format_error)?;
        if self.module.options.define {
            writeln!(code, "import {{ defineComponent as __naosDefineComponent }} from \"@naos-ui/runtime/internal\";").map_err(format_error)?;
        }
        Ok(())
    }

    pub(super) fn emit_static_lifecycle(&self, code: &mut String) -> CompilerResult<()> {
        writeln!(
            code,
            "  connectedCallback() {{\n    __naosPrepareShadow(this);"
        )
        .map_err(format_error)?;
        if !self.module.form_controls.is_empty() {
            writeln!(
                code,
                "    this.#mounted = true;\n    this.#flushForm(true);"
            )
            .map_err(format_error)?;
        }
        writeln!(code, "  }}\n  disconnectedCallback() {{}}").map_err(format_error)?;
        if !self.module.form_controls.is_empty() {
            code.push_str("  #flushForm(full) {\n    if (!this.#mounted) return;\n    const refresh = full || this.#retryForm;\n    this.#retryForm = false;\n    try { this.#syncFormValue(refresh ? null : false); }\n    catch (error) { this.#retryForm = true; __naosReportElementError(this, error); }\n  }\n");
        }
        Ok(())
    }
}
