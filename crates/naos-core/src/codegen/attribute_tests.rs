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
        assert!(code.contains("\"xml:lang\""), "{code}");
    }
}

#[test]
fn distinct_attribute_names_should_stay_distinct_writes() {
    // Names that differ only in `-`, `_` or `:` must not share a binding.
    let source = r##"
        import { state } from "@naos-ui/core";

        export function Icons() {
          const rows = state([{ id: 1, extra: {}, a: "#a", b: "#b" }]);
          return (
            <svg>
              {rows().map((row) => (
                <use key={row.id} {...row.extra} xlink:href={row.a} xlink_u3a_href={row.b} data-a_b={row.a} data-a-b={row.b} />
              ))}
            </svg>
          );
        }
    "##;
    let code = transform(source, DomBackend::Imperative);
    assert_valid_module(&code);
    for expected in [
        "__naosSetAttrNS(node1Record.n0, \"http://www.w3.org/1999/xlink\", \"xlink:href\", row.a);",
        "__naosSetAttr(node1Record.n0, \"xlink_u3a_href\", row.b);",
        "__naosSetAttr(node1Record.n0, \"data-a_b\", row.a);",
        "__naosSetAttr(node1Record.n0, \"data-a-b\", row.b);",
    ] {
        assert_eq!(code.matches(expected).count(), 1, "{expected}\n{code}");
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
        let value = if name == "spellcheck" {
            "this.#props.checks"
        } else {
            "this.#s0"
        };
        assert!(
            code.contains(&format!(
                "__naosSetAttr(this.#node1, \"{name}\", __naosAttrKeyword({value}, \"{on}\", \"{off}\"));"
            )),
            "{name}: {code}"
        );
    }
    // A plain attribute keeps removing on `false`.
    assert!(
        code.contains("__naosSetAttr(this.#node1, \"title\", this.#s0);"),
        "{code}"
    );
    // Keyed list rows map the keyword before caching it.
    assert!(
        code.contains(
            "const __naos_v0 = __naosAttrValue(__naosAttrKeyword(row.edit, \"true\", \"false\"));"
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
        // Quotes inside an unquoted url() make a bad URL that reads past `)`.
        r#"url(a'b)c')"#,
        r#"URL(a"b)c")"#,
        r#"url(a b)"#,
        r#"url(a(b)"#,
        // U+00A0 and other Unicode spaces are not CSS whitespace, so the
        // quote starts inside an unquoted URL.
        "url(\u{a0}'a)b')",
        "url(\u{3000}\"a)b\")",
        "url(a \u{a0})",
        // `#url(` and `@url(` open a plain `(` block, where `[` stays open.
        "#url([)",
        "@URL(a[b)",
        "myurl([)",
        // Whether U+00A0 can be part of a name differs between engines.
        "\u{a0}url(a'b)c')",
        "\u{3000}url([)",
    ] {
        let props = serde_json::json!({ "tone": tone }).to_string();
        let html = render(STYLES, Some(&props));
        assert!(
            html.contains(r#"class="a" style="margin-top: 10px; margin: 0; --gap: 10px""#),
            "{tone}: {html}"
        );
    }
}

#[test]
fn style_object_urls_should_prerender_when_they_stay_one_token() {
    for (tone, expected) in [
        (
            "url(https://example.com/a.png)",
            "url(https://example.com/a.png)",
        ),
        ("url( a.png )", "url( a.png )"),
        (r#"url("a b.png")"#, "url(&quot;a b.png&quot;)"),
        ("u(a'b')", "u(a'b')"),
        ("rgb(0 0 0 / 50%)", "rgb(0 0 0 / 50%)"),
        ("calc(1px + 2px)", "calc(1px + 2px)"),
        (
            "image-set(url(a.png) 1x, url('b.png') 2x)",
            "image-set(url(a.png) 1x, url('b.png') 2x)",
        ),
        ("#url(a)", "#url(a)"),
    ] {
        let props = serde_json::json!({ "tone": tone }).to_string();
        let html = render(STYLES, Some(&props));
        assert!(
            html.contains(&format!(
                r#"class="a" style="margin-top: 10px; margin: 0; --gap: 10px; color: {expected}""#
            )),
            "{tone}: {html}"
        );
    }
}

#[test]
fn style_objects_from_props_should_keep_their_key_order() {
    let source = r#"
        export function Box({ box = {} }: { box?: Record<string, string> } = {}) {
          return <p style={box}></p>;
        }
    "#;
    let html = render(
        source,
        Some(r#"{"box":{"marginTop":"10px","margin":"0","paddingLeft":"1px","padding":"2px"}}"#),
    );
    assert!(
        html.contains(r#"style="margin-top: 10px; margin: 0; padding-left: 1px; padding: 2px""#),
        "{html}"
    );
}

#[test]
fn namespaced_attributes_on_foreign_elements_should_use_their_namespace() {
    // #508: the HTML parser puts these in the XLink and XML namespaces on SVG
    // and MathML elements, so the client writes them with `setAttributeNS()`.
    let source = r##"
        import { state } from "@naos-ui/core";

        export function Icon({ lang = "en" }: { lang?: string } = {}) {
          const href = state("#a");
          const rows = state([{ id: 1, href: "#b", extra: {} }]);
          return (
            <div xml:lang="en">
              <svg>
                <use xlink:href="#static" xml:space="preserve" />
                <use xlink:href={href()} xml:lang={lang} />
                <g>{rows().map((row) => <use key={row.id} xlink:href={row.href} xml:lang="fr" />)}</g>
                <g>{rows().map((row) => <use key={row.id} xlink:href="#s" xml:space={row.href} />)}</g>
                <g>{rows().map((row) => <use key={row.id} {...row.extra} xlink:title={row.href} />)}</g>
              </svg>
            </div>
          );
        }
    "##;
    const XLINK: &str = "\"http://www.w3.org/1999/xlink\"";
    const XML: &str = "\"http://www.w3.org/XML/1998/namespace\"";
    for backend in [DomBackend::Imperative, DomBackend::Auto] {
        let code = transform(source, backend);
        assert_valid_module(&code);
        for expected in [
            format!("node2.setAttributeNS({XLINK}, \"xlink:href\", \"#static\");"),
            format!("node2.setAttributeNS({XML}, \"xml:space\", \"preserve\");"),
            format!("__naosSetAttrNS(this.#node3, {XLINK}, \"xlink:href\", this.#s0);"),
            format!("__naosSetAttrNS(this.#node3, {XML}, \"xml:lang\", this.#props.lang);"),
            format!("for5Node0.setAttributeNS({XML}, \"xml:lang\", \"fr\");"),
            format!(
                "if (__naos_v0 !== node5Record.v0) __naosSetAttrNS(node5Record.n0, {XLINK}, \"xlink:href\", node5Record.v0 = __naos_v0);"
            ),
            format!("for7Node0.setAttributeNS({XLINK}, \"xlink:href\", \"#s\");"),
            format!(
                "if (__naos_v0 !== node7Record.v0) __naosSetAttrNS(node7Record.n0, {XML}, \"xml:space\", node7Record.v0 = __naos_v0);"
            ),
            format!("__naosSetAttrNS(node9Record.n0, {XLINK}, \"xlink:title\", row.href);"),
        ] {
            assert!(code.contains(&expected), "missing {expected}\n{code}");
        }
        assert!(code.contains("setAttrNS as __naosSetAttrNS"), "{code}");
        // An HTML element keeps the plain attribute, as the parser does.
        assert!(code.contains("[\"xml:lang\", \"en\"]"), "{code}");
        for plain in ["[\"xlink:", "[\"xml:space", ".removeAttribute(\"xml:"] {
            assert!(!code.contains(plain), "{plain}\n{code}");
        }
    }
}

#[test]
fn diffed_namespaced_attributes_should_read_by_namespace() {
    // A binding with unknown dependencies compares with the live attribute
    // before writing; a namespaced one must read the namespaced attribute.
    let source = r##"
        import { state } from "@naos-ui/core";
        import { pick } from "./pick";

        export function Icon() {
          const n = state(0);
          return <svg><use xlink:href={pick(n)} /></svg>;
        }
    "##;
    let code = transform(source, DomBackend::Imperative);
    assert_valid_module(&code);
    assert!(
        code.contains(
            "if (this.#node1.getAttributeNS(\"http://www.w3.org/1999/xlink\", \"href\") !== ("
        ),
        "{code}"
    );
    assert!(
        code.contains("__naosSetAttrNS(this.#node1, \"http://www.w3.org/1999/xlink\", \"xlink:href\", node1_xlink$u3a$href_value);"),
        "{code}"
    );
    assert!(!code.contains("getAttribute(\"xlink:href\")"), "{code}");
    // Only namespaced bound attributes: `setAttr()` isn't imported.
    assert!(!code.contains("setAttr as __naosSetAttr"), "{code}");
}

#[test]
fn components_without_namespaced_attributes_should_not_import_set_attr_ns() {
    let code = transform(ENUMERATED, DomBackend::Imperative);
    assert!(code.contains("setAttr as __naosSetAttr"), "{code}");
    assert!(!code.contains("setAttrNS"), "{code}");
}

#[test]
fn bound_checked_and_selected_should_write_the_live_property() {
    // #222: the attribute only seeds the default, so once the user toggles
    // the control only the property decides what it shows.
    let source = r#"
        import { For, state } from "@naos-ui/core";

        export function Todo() {
          const done = state(false);
          const pick = state("b");
          const rows = state([{ id: "a", done: true }]);
          return (
            <div>
              <input type="checkbox" checked={done()} onChange={() => done.set(!done())} />
              <select>
                <option value="a" selected={pick() === "a"}>A</option>
                <option value="b" selected={pick() === "b"}>B</option>
              </select>
              <ul>
                <For each={rows()}>
                  {(row) => <li key={row.id}><input type="checkbox" checked={row.done} /></li>}
                </For>
              </ul>
              <my-switch checked={done()}></my-switch>
              <div selected={done()}></div>
            </div>
          );
        }
    "#;
    // The template backend does not take <input> yet, so only the
    // imperative backend has these bindings.
    {
        let code = transform(source, DomBackend::Imperative);
        assert_valid_module(&code);
        assert!(
            code.contains("__naosSetBoolean(this.#node1, \"checked\", this.#s0);"),
            "{code}"
        );
        assert_eq!(
            code.matches(", \"selected\", this.#s1 === ").count(),
            2,
            "both options write `selected`:\n{code}"
        );
        // List rows re-apply it on every row update, like `value`.
        assert!(
            code.contains("__naosSetBoolean(node6Record.n1, \"checked\", row.done);"),
            "{code}"
        );
        // Only native inputs and options get the property.
        assert!(!code.contains("__naosSetBoolean(this.#node7"), "{code}");
        assert!(!code.contains("__naosSetBoolean(this.#node8"), "{code}");
    }

    // The prerender writes the attribute by truthiness like the client, which
    // seeds the same state the property write re-asserts on hydration.
    let prerendered = r#"
        export function Pick({ on = 0 }: { on?: number } = {}) {
          return (
            <form>
              <input type="checkbox" checked={on} />
              <select><option selected={on}>A</option></select>
            </form>
          );
        }
    "#;
    let html = render(prerendered, Some(r#"{"on":1}"#));
    assert!(html.contains("type=\"checkbox\" checked>"), "{html}");
    assert!(html.contains(" selected>A</option>"), "{html}");
    let html = render(prerendered, Some(r#"{"on":0}"#));
    assert!(!html.contains("checked"), "{html}");
    assert!(!html.contains("selected"), "{html}");
}
