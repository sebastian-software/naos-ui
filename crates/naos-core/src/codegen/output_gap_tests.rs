//! Regression tests for child text (#320), `<select value>` ordering (#237),
//! and the small output gaps of #372.

use crate::{
    DomBackend, PackageContext, render_declarative_shadow_dom_module, transform_component_module,
    transform_component_module_with_dom_backend,
};

fn package() -> PackageContext {
    PackageContext {
        name: "@naos-ui/test".to_owned(),
        version: Some("1.0.0".to_owned()),
        tag_prefix: "x".to_owned(),
    }
}

fn transform(source: &str) -> String {
    match transform_component_module(source, "probe.wc.tsx", &package()) {
        Ok(result) => result.code,
        Err(error) => panic!("transform failed: {error}"),
    }
}

fn render(source: &str, props: Option<&str>) -> String {
    match render_declarative_shadow_dom_module(source, "probe.wc.tsx", &package(), props) {
        Ok(result) => result.template_html,
        Err(error) => panic!("DSD render failed: {error}"),
    }
}

const NULLISH_CHILDREN: &str = r#"
    import { For, state } from "@naos-ui/core";
    export function Probe({ maybe }: { maybe?: string } = {}) {
      const user = state<{ name: string } | null>(null);
      const ok = state(false);
      const on = state(true);
      const rows = state([{ id: 1, note: null }]);
      return (
        <p>
          <i>{user()?.name}</i>
          <b>{maybe}</b>
          <u>{ok() && "yes"}</u>
          <s>{on()}</s>
          <textarea>{ok() && "draft"}</textarea>
          <ul><For each={rows()}>{(row) => <li key={row.id}>{row.note}</li>}</For></ul>
        </p>
      );
    }
"#;

#[test]
fn child_expressions_should_render_nullish_and_boolean_values_as_nothing() {
    let code = transform(NULLISH_CHILDREN);
    assert!(code.contains("childText as __naosChildText"), "{code}");
    for expression in [
        "__naosChildText(user()?.name)",
        "__naosChildText(maybe)",
        "__naosChildText(ok() && \"yes\")",
        "__naosChildText(on())",
        "__naosChildText(ok() && \"draft\")",
        "__naosChildText(row.note)",
    ] {
        assert!(code.contains(expression), "{expression}\n{code}");
    }
    assert!(!code.contains("String(user()?.name)"), "{code}");

    let template = transform_component_module_with_dom_backend(
        r#"
            import { state } from "@naos-ui/core";
            export function Probe() {
              const ok = state(false);
              return <div>{ok() && "yes"}</div>;
            }
        "#,
        "probe.wc.tsx",
        &package(),
        DomBackend::Template,
    )
    .unwrap_or_else(|error| panic!("template transform failed: {error}"))
    .code;
    assert!(
        template.contains("__naosChildText(ok() && \"yes\")"),
        "{template}"
    );

    // The prerender agrees: no "false", "true" or "null" text.
    let html = render(NULLISH_CHILDREN, None);
    assert!(
        html.contains(r#"<u><span style="display: contents" data-naos-text="text2"></span></u>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<s><span style="display: contents" data-naos-text="text3"></span></s>"#),
        "{html}"
    );
    assert!(html.contains("></textarea>"), "{html}");
    for text in ["false", "true", "null"] {
        assert!(!html.contains(&format!(">{text}<")), "{text}: {html}");
    }
}

#[test]
fn child_expressions_should_still_render_numbers_and_strings() {
    let source = r#"
        export function Probe({ count = 0, label = "x" }: { count?: number; label?: string } = {}) {
          return <p><b>{count}</b><i>{label}</i></p>;
        }
    "#;
    let html = render(source, Some(r#"{"count":0,"label":"hi"}"#));
    assert!(
        html.contains(r#"data-naos-text="text0">0</span>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"data-naos-text="text1">hi</span>"#),
        "{html}"
    );
}

#[test]
fn select_value_should_apply_after_its_list_options() {
    let code = transform(
        r#"
            import { state } from "@naos-ui/core";
            export function Probe() {
              const options = state(["a", "b", "c"]);
              const choice = state("b");
              return (
                <select value={choice()}>
                  {options().map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              );
            }
        "#,
    );
    let list = code
        .find("const node1Source = (options())")
        .unwrap_or_else(|| panic!("list update missing\n{code}"));
    let value = code
        .find("if (__naosDirty_choice || __naosDirty_options) {\n      const node0_value_value = choice();")
        .unwrap_or_else(|| panic!("select value should also run when the options change\n{code}"));
    assert!(
        list < value,
        "the value must be applied after the options\n{code}"
    );
}

#[test]
fn select_value_should_follow_options_nested_in_optgroups() {
    let code = transform(
        r#"
            import { For, state } from "@naos-ui/core";
            export function Probe() {
              const options = state(["a", "b"]);
              const choice = state("b");
              return (
                <select value={choice()}>
                  <option value="">none</option>
                  <optgroup label="Letters">
                    <For each={options()}>{(option) => <option key={option} value={option}>{option}</option>}</For>
                  </optgroup>
                </select>
              );
            }
        "#,
    );
    let list = code
        .find("(options())")
        .unwrap_or_else(|| panic!("list update missing\n{code}"));
    let value = code
        .find("const node0_value_value = choice();")
        .unwrap_or_else(|| panic!("select value missing\n{code}"));
    assert!(list < value, "{code}");
}

#[test]
fn mathml_should_be_created_in_the_mathml_namespace() {
    let code = transform(
        r#"
            export function Probe({ x = "1" }: { x?: string } = {}) {
              return (
                <p>
                  <math><mrow><mi>{x}</mi><mo>+</mo><mtext><b>bold</b></mtext></mrow></math>
                  <svg><circle r="1" /></svg>
                </p>
              );
            }
        "#,
    );
    let mathml = |tag: &str| {
        format!(r#"document.createElementNS("http://www.w3.org/1998/Math/MathML", "{tag}");"#)
    };
    for tag in ["math", "mrow", "mi", "mo", "mtext"] {
        assert!(code.contains(&mathml(tag)), "{tag}\n{code}");
    }
    // Token elements are HTML integration points.
    assert!(code.contains(r#"document.createElement("b");"#), "{code}");
    assert!(code.contains(r#"document.createElement("p");"#), "{code}");
    assert!(
        code.contains(r#"document.createElementNS("http://www.w3.org/2000/svg", "circle");"#),
        "{code}"
    );
}

#[test]
fn show_prerender_should_hide_the_inactive_branch_for_any_static_value() {
    let source = r#"
        import { Show } from "@naos-ui/core";
        export function Probe({ label = "", count = 0 }: { label?: string; count?: number } = {}) {
          return (
            <p>
              <Show when={label} fallback={<i>none</i>}><b>{label}</b></Show>
              <Show when={count} fallback="zero"><b>{count}</b></Show>
            </p>
          );
        }
    "#;
    let html = render(source, Some(r#"{"label":"hi","count":0}"#));
    // `label` is truthy: the content shows and the fallback is hidden.
    assert!(
        html.contains(r#"<span style="display: none" data-naos-node="node1Fallback" hidden>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<span style="display: contents" data-naos-node="node1Content">"#),
        "{html}"
    );
    // `0` is falsy: the content is hidden and the fallback shows.
    assert!(
        html.contains(r#"<span style="display: none" data-naos-node="node4Content" hidden>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<span style="display: contents" data-naos-node="node4Fallback">"#),
        "{html}"
    );
}

#[test]
fn invalid_derived_tag_names_should_be_reported_at_the_component_name() {
    let source = "export function Foo$Bar() {\n  return <p>hi</p>;\n}\n";
    let error = transform_component_module(source, "probe.wc.tsx", &package())
        .expect_err("`x-foo$bar` is not a valid custom element name");
    let diagnostics = error.diagnostics_with_source("probe.wc.tsx", Some(source));
    let diagnostic = &diagnostics[0];
    assert_eq!(diagnostic.code, "NAOS_INVALID_COMPONENT_NAME");
    let span = diagnostic.span.unwrap_or_else(|| panic!("{diagnostic:?}"));
    assert_eq!(&source[span.start..span.end], "Foo$Bar");
}

/// Review finding on #506: a spread after `value` must still win.
#[test]
fn select_value_should_keep_attribute_order_before_a_spread() {
    let code = transform(
        r#"
            import { state } from "@naos-ui/core";
            export function Probe() {
              const options = state(["a", "b"]);
              const fallback = state("a");
              const extra = state({ value: "b" });
              return (
                <select value={fallback()} {...extra()}>
                  {options().map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              );
            }
        "#,
    );
    let value = code
        .find("const node0_value_value = fallback();")
        .unwrap_or_else(|| panic!("select value missing\n{code}"));
    let spread = code
        .find("__naosApplySpreadAttributes(")
        .unwrap_or_else(|| panic!("spread missing\n{code}"));
    assert!(value < spread, "{code}");
}

/// Review findings on #506: a MathML `<template>` has no `content`, and
/// `<mglyph>`/`<malignmark>` stay MathML inside token elements.
#[test]
fn mathml_should_handle_template_and_token_element_exceptions() {
    let code = transform(
        r#"
            export function Probe() {
              return (
                <math>
                  <template><mi>x</mi></template>
                  <mi><mglyph alt="a" /></mi>
                  <mtext><malignmark /><b>bold</b></mtext>
                </math>
              );
            }
        "#,
    );
    assert!(!code.contains(".content.append("), "{code}");
    for tag in ["template", "mglyph", "malignmark"] {
        assert!(
            code.contains(&format!(
                r#"document.createElementNS("http://www.w3.org/1998/Math/MathML", "{tag}");"#
            )),
            "{tag}\n{code}"
        );
    }
    assert!(code.contains(r#"document.createElement("b");"#), "{code}");
}

/// Review findings on #506: `<svg>` inside MathML stays SVG, like the DSD
/// renderer's hydration markers, and MathML names are lowercased.
#[test]
fn mathml_should_keep_svg_and_lowercase_names() {
    let source = r#"
        export function Probe({ label = "x" }: { label?: string } = {}) {
          return <mAth><mRow><svg><title>{label}</title></svg><mI>y</mI></mRow></mAth>;
        }
    "#;
    let code = transform(source);
    assert!(
        code.contains(r#"document.createElementNS("http://www.w3.org/2000/svg", "svg");"#),
        "{code}"
    );
    for tag in ["math", "mrow", "mi"] {
        assert!(
            code.contains(&format!(
                r#"document.createElementNS("http://www.w3.org/1998/Math/MathML", "{tag}");"#
            )),
            "{tag}\n{code}"
        );
    }
    // SVG `<title>` text hydrates through its own marker, as in the DSD.
    assert!(
        code.contains(r#"__naosHydrationText(markers, "text0")"#),
        "{code}"
    );
    let html = render(source, None);
    assert!(html.contains(r#"data-naos-text="text0""#), "{html}");
}

/// #372 and #235: the Switch prerender shows only the first truthy branch,
/// and nothing from a condition it cannot evaluate on.
#[test]
fn switch_prerender_should_show_one_branch_at_most() {
    let source = r#"
        import { Match, Show, Switch } from "@naos-ui/core";
        export function Probe({ label = "", count = 0 }: { label?: string; count?: number } = {}) {
          return (
            <p>
              <Switch>
                <Match when={count}><b>count</b></Match>
                <Match when={label}><i>label</i></Match>
                <Match><u>default</u></Match>
              </Switch>
              <Switch>
                <Match when={Date.now() > 0}><b>now</b></Match>
                <Match when={label}><i>label</i></Match>
                <Match><u>default</u></Match>
              </Switch>
              <Show when={Date.now() > 0} fallback="later"><b>now</b></Show>
            </p>
          );
        }
    "#;
    let html = render(source, Some(r#"{"label":"hi","count":0}"#));
    let visible = |field: &str| {
        html.contains(&format!(
            r#"<span style="display: contents" data-naos-node="{field}">"#
        ))
    };
    let hidden = |field: &str| {
        html.contains(&format!(
            r#"<span style="display: none" data-naos-node="{field}" hidden>"#
        ))
    };
    // `0` is falsy, `"hi"` is truthy: only the second branch shows.
    assert!(hidden("node1Match0"), "{html}");
    assert!(visible("node1Match1"), "{html}");
    assert!(hidden("node1Match2"), "{html}");
    // An unknown condition first: every branch waits for hydration.
    for field in ["Match0", "Match1", "Match2"] {
        let field = format!("node5{field}");
        assert!(hidden(&field), "{field}\n{html}");
    }
    assert!(hidden("node9Content"), "{html}");
    assert!(hidden("node9Fallback"), "{html}");
}
