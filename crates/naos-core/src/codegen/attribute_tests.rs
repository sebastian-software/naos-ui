//! Regression tests for bound attribute output: identifiers derived from
//! attribute names, enumerated attribute keywords, and prerendered values.

use oxc_allocator::Allocator;
use oxc_parser::Parser;
use oxc_span::SourceType;

use crate::{
    DomBackend, PackageContext, render_declarative_shadow_dom_module,
    transform_component_module_with_dom_backend,
};

fn package() -> PackageContext {
    PackageContext {
        name: "@naos-ui/test".to_owned(),
        version: Some("1.0.0".to_owned()),
        tag_prefix: "x".to_owned(),
    }
}

fn transform(source: &str, backend: DomBackend) -> String {
    match transform_component_module_with_dom_backend(source, "attrs.wc.tsx", &package(), backend) {
        Ok(result) => result.code,
        Err(error) => panic!("transform failed: {error}"),
    }
}

fn render(source: &str, props: Option<&str>) -> String {
    match render_declarative_shadow_dom_module(source, "attrs.wc.tsx", &package(), props) {
        Ok(result) => result.template_html,
        Err(error) => panic!("DSD render failed: {error}"),
    }
}

fn assert_valid_module(code: &str) {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, code, SourceType::mjs()).parse();
    assert!(parsed.errors.is_empty(), "{:?}\n{code}", parsed.errors);
}

const NAMESPACED: &str = r##"
    import { state } from "@naos-ui/core";

    export function Icon({ lang = "en" }: { lang?: string } = {}) {
      const href = state("#a");
      const rows = state([{ id: 1, href: "#b" }]);
      return (
        <svg>
          <use xlink:href={href()} xml:lang={lang} />
          <use xlink:href={href() || lang} />
          <g>{rows().map((row) => <use key={row.id} xlink:href={row.href} xml:lang={lang} />)}</g>
        </svg>
      );
    }
"##;

#[test]
fn namespaced_attribute_names_should_compile_to_valid_javascript() {
    for backend in [DomBackend::Imperative, DomBackend::Auto] {
        let code = transform(NAMESPACED, backend);
        assert_valid_module(&code);
        assert!(code.contains("\"xlink:href\""), "{code}");
        assert!(code.contains("_xlink_u3a_href_value"), "{code}");
        assert!(code.contains("_xml_u3a_lang_value"), "{code}");
    }
}

const ENUMERATED: &str = r#"
    import { state } from "@naos-ui/core";

    export function Editor({ checks = false }: { checks?: boolean } = {}) {
      const on = state(false);
      const rows = state([{ id: 1, edit: false }]);
      return (
        <div>
          <textarea
            spellcheck={checks}
            draggable={on()}
            contentEditable={on()}
            translate={on()}
            autocorrect={on()}
            title={on()}
          ></textarea>
          <ul>{rows().map((row) => <li key={row.id} spellcheck={row.edit}>{row.id}</li>)}</ul>
        </div>
      );
    }
"#;

#[test]
fn enumerated_attributes_should_write_keywords_for_booleans_on_the_client() {
    let code = transform(ENUMERATED, DomBackend::Imperative);
    assert_valid_module(&code);
    for (name, on, off) in [
        ("spellcheck", "true", "false"),
        ("draggable", "true", "false"),
        ("contentEditable", "true", "false"),
        ("translate", "yes", "no"),
        ("autocorrect", "on", "off"),
    ] {
        let value = format!("node1_{name}_value");
        assert!(
            code.contains(&format!(
                "const {value} = {value}Raw === true ? \"{on}\" : {value}Raw === false ? \"{off}\" : {value}Raw; __naosSetAttr(this.#node1, \"{name}\", {value});"
            )),
            "{name}: {code}"
        );
    }
    // A plain attribute keeps removing on `false`.
    assert!(code.contains("const node1_title_value = on();"), "{code}");
    // Keyed list rows map the keyword before caching it.
    assert!(
        code.contains(
            "const for3Value0 = for3Value0Raw === true ? \"true\" : for3Value0Raw === false ? \"false\" : for3Value0Raw == null ? null : String(for3Value0Raw);"
        ),
        "{code}"
    );
}

#[test]
fn enumerated_attributes_should_prerender_keywords_for_booleans() {
    let html = render(ENUMERATED, None);
    for attribute in [
        r#"spellcheck="false""#,
        r#"draggable="false""#,
        r#"contentEditable="false""#,
        r#"translate="no""#,
        r#"autocorrect="off""#,
    ] {
        assert!(html.contains(attribute), "{attribute}: {html}");
    }
    assert!(!html.contains("title="), "{html}");

    let html = render(ENUMERATED, Some(r#"{"checks":true}"#));
    assert!(html.contains(r#"spellcheck="true""#), "{html}");
}

const CONCATENATION: &str = r#"
    import { state } from "@naos-ui/core";

    export function Greeting({ name = "Ada" }: { name?: string } = {}) {
      const count = state(2);
      return (
        <p title={"Hi " + name + "!"} data-tag={'a' + 'b'} data-unknown={"x" + name.trim()}>
          {"Total: " + count() + " items"}
        </p>
      );
    }
"#;

#[test]
fn string_concatenation_should_prerender_its_value_not_its_source() {
    let html = render(CONCATENATION, None);
    assert!(html.contains(r#"title="Hi Ada!""#), "{html}");
    assert!(html.contains(r#"data-tag="ab""#), "{html}");
    assert!(html.contains(">Total: 2 items<"), "{html}");
    // An operand the prerenderer can't evaluate leaves the value to the client.
    assert!(!html.contains("data-unknown"), "{html}");
    assert!(!html.contains(" + "), "{html}");

    let html = render(CONCATENATION, Some(r#"{"name":"<b>\"x\" & y</b>"}"#));
    assert!(
        html.contains(r#"title="Hi &lt;b&gt;&quot;x&quot; &amp; y&lt;/b&gt;!""#),
        "{html}"
    );
}

const STYLES: &str = r#"
    import { state } from "@naos-ui/core";

    export function Box({ tone = "red" }: { tone?: string } = {}) {
      const width = state("10px");
      const height = state<string | null>(null);
      return (
        <div>
          <p class="a" style={{ marginTop: width(), margin: 0, "--gap": width(), height: height(), color: tone }}></p>
          <p class="b" style={{ WebkitTransform: "none", webkitTransition: "none", cssFloat: "left", "font-family": "'Open Sans'" }}></p>
          <p class="c" style={"color: " + tone}></p>
          <p class="d" style={{ "bad key": 1, "x:y": 2 }}></p>
        </div>
      );
    }
"#;

#[test]
fn style_objects_should_prerender_as_css_declarations() {
    let html = render(STYLES, None);
    assert!(
        html.contains(r#"class="a" style="margin-top: 10px; margin: 0; --gap: 10px; color: red""#),
        "{html}"
    );
    assert!(
        html.contains(
            r#"class="b" style="-webkit-transform: none; -webkit-transition: none; float: left; font-family: 'Open Sans'""#
        ),
        "{html}"
    );
    // A style string is written as it is, as before.
    assert!(html.contains(r#"class="c" style="color: red""#), "{html}");
    // Keys the client could not apply leave no attribute.
    assert!(
        html.contains(r#"<p data-naos-node="node4" class="d"></p>"#),
        "{html}"
    );
    assert!(!html.contains("&quot;"), "{html}");
}

#[test]
fn style_object_values_should_never_add_declarations_in_prerendered_html() {
    for tone in [
        r#"red; background: url(https://example.com/x)"#,
        r#"red /* x"#,
        r#"red !important"#,
        r#"url(https://example.com/x"#,
        r#"'red"#,
        r#"red\; background: blue"#,
        "red\nbackground: blue",
        r#"[red"#,
        r#"}{ background: blue"#,
    ] {
        let props = serde_json::json!({ "tone": tone }).to_string();
        let html = render(STYLES, Some(&props));
        assert!(
            html.contains(r#"class="a" style="margin-top: 10px; margin: 0; --gap: 10px""#),
            "{tone}: {html}"
        );
    }
}
