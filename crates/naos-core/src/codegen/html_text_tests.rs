//! Regression tests for JSX text decoding and the HTML parsing rules the
//! Declarative Shadow DOM serializer has to follow.

use super::escape_raw_text;
use crate::{
    DeclarativeShadowDomRenderResult, DomBackend, PackageContext,
    render_declarative_shadow_dom_module, render_declarative_shadow_dom_module_with_inline_styles,
    transform_component_module, transform_component_module_with_dom_backend,
};

fn package() -> PackageContext {
    PackageContext {
        name: "@naos-ui/test".to_owned(),
        version: Some("1.0.0".to_owned()),
        tag_prefix: "x".to_owned(),
    }
}

fn transform(source: &str) -> String {
    match transform_component_module(source, "doc.wc.tsx", &package()) {
        Ok(result) => result.code,
        Err(error) => panic!("transform failed: {error}"),
    }
}

fn render(source: &str, props: Option<&str>) -> DeclarativeShadowDomRenderResult {
    match render_declarative_shadow_dom_module(source, "doc.wc.tsx", &package(), props) {
        Ok(result) => result,
        Err(error) => panic!("DSD render failed: {error}"),
    }
}

const ESCAPED_BRACES: &str = r#"
    export function Doc({ label = "secret" }: { label?: string } = {}) {
      return <p title="&#123;label&#125;">Write &#123;label&#125; or &lbrace;alert(1)&rbrace; in templates</p>;
    }
"#;

#[test]
fn entity_escaped_braces_in_jsx_text_should_stay_literal() {
    let code = transform(ESCAPED_BRACES);
    assert!(
        code.contains(r#""Write {label} or {alert(1)} in templates""#),
        "{code}"
    );
    assert!(!code.contains("String(alert(1))"), "{code}");
    assert!(!code.contains("String(label)"), "{code}");
    assert!(code.contains(r#""{label}""#), "{code}");

    let result = render(ESCAPED_BRACES, None);
    assert!(
        result
            .template_html
            .contains(">Write {label} or {alert(1)} in templates</span>"),
        "{}",
        result.template_html
    );
    assert!(
        result.template_html.contains(r#"title="{label}""#),
        "{}",
        result.template_html
    );
}

#[test]
fn entity_escaped_braces_should_stay_literal_in_template_backend_and_list_rows() {
    let template_source = r#"
        export function Doc() {
          return <div><span>Use &#123;x&#125;</span></div>;
        }
    "#;
    let code = match transform_component_module_with_dom_backend(
        template_source,
        "doc.wc.tsx",
        &package(),
        DomBackend::Template,
    ) {
        Ok(result) => result.code,
        Err(error) => panic!("transform failed: {error}"),
    };
    assert!(code.contains("Use {x}"), "{code}");
    assert!(!code.contains("String(x)"), "{code}");

    let list_source = r#"
        import { state } from "@naos-ui/core";

        export function Doc() {
          const rows = state([{ id: 1 }]);
          return (
            <ul>
              {rows().map((row) => (
                <li key={row.id}>&#123;row.id&#125;</li>
              ))}
            </ul>
          );
        }
    "#;
    let code = transform(list_source);
    assert!(code.contains(r#""{row.id}""#), "{code}");
    assert!(!code.contains("String(row.id)"), "{code}");
}

#[test]
fn dsd_style_should_keep_css_syntax_and_neutralize_closing_tags() {
    let source = r#"
        import { type ComponentOptions } from "@naos-ui/core";
        import css from "./card.css?inline";

        export const options = { styles: [css] } satisfies ComponentOptions;

        export function Card() {
          return <div class="card"><p>Hi</p></div>;
        }
    "#;
    let css = r#".card > p { color: red } .card { &:hover { color: blue } } @media (width < 600px) { p { content: "</style><b>x</b>" } } /* </STYLE */"#;
    let inline_styles = format!(r#"{{"css":{}}}"#, serde_json::Value::String(css.to_owned()));
    let result = match render_declarative_shadow_dom_module_with_inline_styles(
        source,
        "card.wc.tsx",
        &package(),
        None,
        Some(&inline_styles),
    ) {
        Ok(result) => result,
        Err(error) => panic!("DSD render failed: {error}"),
    };
    let html = &result.template_html;
    assert!(html.contains(".card > p { color: red }"), "{html}");
    assert!(html.contains("&:hover"), "{html}");
    assert!(html.contains("(width < 600px)"), "{html}");
    assert!(html.contains(r#"content: "<\/style><b>x</b>""#), "{html}");
    assert!(html.contains(r"/* <\/STYLE */"), "{html}");
    assert!(!html.contains("&gt;") && !html.contains("&amp;") && !html.contains("&lt;"));
    assert_eq!(html.matches("</style>").count(), 1, "{html}");
}

#[test]
fn escape_raw_text_should_only_touch_closing_tags_of_its_element() {
    assert_eq!(escape_raw_text("a > b & c < d", "style"), "a > b & c < d");
    assert_eq!(
        escape_raw_text("</style ></StYlE>", "style"),
        r"<\/style ><\/StYlE>"
    );
    assert_eq!(escape_raw_text("</script>", "style"), "</script>");
    let json = escape_raw_text(r#"{"a":"</script><!--<script>"}"#, "script");
    assert_eq!(json, r#"{"a":"<\/script>\u003C!--<script>"}"#);
    // The escaped payload is still valid JSON with the original value.
    let parsed: serde_json::Value = match serde_json::from_str(&json) {
        Ok(value) => value,
        Err(error) => panic!("invalid JSON {json}: {error}"),
    };
    assert_eq!(parsed["a"], "</script><!--<script>");
    assert_eq!(escape_raw_text("<", "style"), "<");
    assert_eq!(escape_raw_text("</sty", "style"), "</sty");
}

#[test]
fn dsd_void_elements_should_have_no_end_tag() {
    let source = r#"
        export function A() {
          return <div>one<br />two<img src="a.png" /><input value="x" /><hr /><wbr /></div>;
        }
    "#;
    let html = render(source, None).template_html;
    for tag in ["br", "img", "input", "hr", "wbr"] {
        assert!(html.contains(&format!("<{tag} ")), "{html}");
        assert!(!html.contains(&format!("</{tag}>")), "{html}");
    }
}

#[test]
fn dsd_void_elements_with_children_should_be_rejected() {
    let source = r#"
        export function A({ label = "x" }: { label?: string } = {}) {
          return <div><br>{label}</br></div>;
        }
    "#;
    let error = render_declarative_shadow_dom_module(source, "a.wc.tsx", &package(), None)
        .err()
        .map(|error| error.to_string())
        .unwrap_or_default();
    assert!(error.contains("void element"), "{error}");
}

const TEXT_ONLY: &str = r#"
    export function A({ label = "Hi", data = "{}", css = "p > b {}" }: { label?: string; data?: string; css?: string } = {}) {
      return (
        <div>
          <textarea>{label}</textarea>
          <title>Hello {label}!</title>
          <style>{css}</style>
          <script type="application/json">{data}</script>
          <textarea>static &amp; text</textarea>
          <p>{label}</p>
        </div>
      );
    }
"#;

#[test]
fn dsd_rcdata_and_raw_text_children_should_be_unmarked_text() {
    let props = r#"{"label":"<b>a & b</b>","data":"{\"x\":\"</script><!--\"}","css":"p > b { color: red }"}"#;
    let html = render(TEXT_ONLY, Some(props)).template_html;
    assert!(
        html.contains(
            r#"<textarea data-naos-node="node1">&lt;b&gt;a &amp; b&lt;/b&gt;</textarea>"#
        ),
        "{html}"
    );
    assert!(
        html.contains(
            r#"<title data-naos-node="node2">Hello &lt;b&gt;a &amp; b&lt;/b&gt;!</title>"#
        ),
        "{html}"
    );
    assert!(
        html.contains(r#"<style data-naos-node="node3">p > b { color: red }</style>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"type="application/json">{"x":"<\/script>\u003C!--"}</script>"#),
        "{html}"
    );
    assert!(html.contains(">static &amp; text</textarea>"), "{html}");
    // Text fields stay aligned with the client: text0..text4 are consumed by
    // the text-only parents, so the paragraph marker is text5.
    assert!(
        html.contains(
            r#"<p data-naos-node="node6"><span style="display: contents" data-naos-text="text5">"#
        ),
        "{html}"
    );
    assert_eq!(html.matches("data-naos-text").count(), 1, "{html}");
}

#[test]
fn client_should_hydrate_text_only_children_through_their_parent() {
    let code = transform(TEXT_ONLY);
    assert!(
        code.contains("this.#text0 = this.#requiredHydrationChildText(this.#node1);"),
        "{code}"
    );
    assert!(
        code.contains("this.#text1 = this.#requiredHydrationChildText(this.#node2);"),
        "{code}"
    );
    assert!(
        code.contains("this.#text4 = this.#requiredHydrationChildText(this.#node5);"),
        "{code}"
    );
    assert!(
        code.contains(r#"this.#text5 = this.#requiredHydrationText("text5");"#),
        "{code}"
    );
    // `<title>Hello {label}!</title>` is one text node on the client too.
    assert!(code.contains(r#""Hello " + String(label) + "!""#), "{code}");
    assert!(
        code.contains("#requiredHydrationChildText(parent) {"),
        "{code}"
    );
}

#[test]
fn dsd_textarea_should_keep_a_leading_newline() {
    let source = r#"
        export function A({ label = "" }: { label?: string } = {}) {
          return <textarea>{label}</textarea>;
        }
    "#;
    let html = render(source, Some(r#"{"label":"\nfirst"}"#)).template_html;
    assert!(html.contains(">\n\nfirst</textarea>"), "{html:?}");
    // CRLF is normalized to LF before the parser drops the first newline.
    let html = render(source, Some(r#"{"label":"\r\nfirst"}"#)).template_html;
    assert!(html.contains(">\n\r\nfirst</textarea>"), "{html:?}");
    let html = render(source, Some(r#"{"label":"first"}"#)).template_html;
    assert!(html.contains(">first</textarea>"), "{html:?}");
}

#[test]
fn dsd_noscript_and_math_text_should_stay_escaped() {
    // <noscript> is ordinary HTML when scripting is disabled, and <style>
    // inside <math> is MathML foreign content: raw text would become markup.
    let source = r#"
        export function A({ label = "" }: { label?: string } = {}) {
          return (
            <div>
              <noscript>{label}</noscript>
              <math><style>{label}</style></math>
            </div>
          );
        }
    "#;
    let html = render(source, Some(r#"{"label":"<b>x</b> & </noscript>"}"#)).template_html;
    assert!(
        html.contains(r#"<noscript data-naos-node="node1">&lt;b&gt;x&lt;/b&gt; &amp; &lt;/noscript&gt;</noscript>"#),
        "{html}"
    );
    assert!(
        html.contains(
            r#"<style data-naos-node="node3">&lt;b&gt;x&lt;/b&gt; &amp; &lt;/noscript&gt;</style>"#
        ),
        "{html}"
    );
    assert!(!html.contains("<b>"), "{html}");
}

#[test]
fn template_backend_should_merge_adjacent_static_text_in_hole_paths() {
    let source = r#"
        export function Doc({ label = "" }: { label?: string } = {}) {
          return <div>Write {/* note */}&#123;label&#125;{label}<span>{label}</span></div>;
        }
    "#;
    let code = match transform_component_module_with_dom_backend(
        source,
        "doc.wc.tsx",
        &package(),
        DomBackend::Template,
    ) {
        Ok(result) => result.code,
        Err(error) => panic!("transform failed: {error}"),
    };
    // "Write " and "{label}" parse as one text node, so the hole is child 1
    // and the span child 2.
    assert!(code.contains("[[0, 1], [0, 2, 0]]"), "{code}");
}

#[test]
fn dsd_empty_static_show_fallback_should_not_consume_a_text_marker() {
    let source = r#"
        import { Show } from "@naos-ui/core";

        export function A({ label = "Hi" }: { label?: string } = {}) {
          return (
            <div>
              <Show when={label === "Hi"} fallback=" ">
                <b>x</b>
              </Show>
              <p>{label}</p>
            </div>
          );
        }
    "#;
    let html = render(source, None).template_html;
    assert!(
        html.contains(r#"data-naos-text="text1">Hi</span></p>"#),
        "{html}"
    );
    assert!(!html.contains("text2"), "{html}");
    let code = transform(source);
    assert!(
        code.contains(r#"this.#text1 = this.#requiredHydrationText("text1");"#),
        "{code}"
    );
    assert!(!code.contains("text2"), "{code}");
}

#[test]
fn dsd_text_only_elements_with_element_children_should_be_rejected() {
    let source = r#"
        export function A() {
          return <div><textarea><b>bold</b></textarea></div>;
        }
    "#;
    let error = render_declarative_shadow_dom_module(source, "a.wc.tsx", &package(), None)
        .err()
        .map(|error| error.to_string())
        .unwrap_or_default();
    assert!(error.contains("parsed as text"), "{error}");
}

#[test]
fn dsd_svg_text_should_use_tspan_markers_and_keep_siblings_inside_svg() {
    let source = r#"
        export function A({ label = "Hi" }: { label?: string } = {}) {
          return (
            <div>
              <svg viewBox="0 0 10 10">
                <text x="1" y="5">{label}</text>
                <circle r="1" />
                <style>{"text > tspan { fill: red }"}</style>
                <foreignObject><p>{label}</p></foreignObject>
              </svg>
              <span>{label}</span>
            </div>
          );
        }
    "#;
    let html = render(source, None).template_html;
    assert!(
        html.contains(r#"<text data-naos-node="node2" x="1" y="5"><tspan data-naos-text="text0">Hi</tspan></text>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<circle data-naos-node="node3" r="1"></circle>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<style data-naos-node="node4">text &gt; tspan { fill: red }</style>"#),
        "{html}"
    );
    // HTML content inside foreignObject and after the svg keeps span markers.
    assert!(
        html.contains(r#"<p data-naos-node="node6"><span style="display: contents" data-naos-text="text2">Hi</span></p>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<span data-naos-node="node7"><span style="display: contents" data-naos-text="text3">Hi</span></span>"#),
        "{html}"
    );
    assert!(!html.contains("<tspan style"), "{html}");

    let code = transform(source);
    assert!(
        code.contains(r#"this.#text0 = this.#requiredHydrationText("text0");"#),
        "{code}"
    );
    assert!(
        code.contains("this.#text1 = this.#requiredHydrationChildText(this.#node4);"),
        "{code}"
    );
}

#[test]
fn dsd_foreign_content_tracking_should_ignore_tag_case() {
    let source = r#"
        export function A({ label = "" }: { label?: string } = {}) {
          return (
            <div>
              <sVg><script type="application/json">{label}</script></sVg>
              <mAth><style>{label}</style></mAth>
            </div>
          );
        }
    "#;
    let html = render(source, Some(r#"{"label":"<b>hello</b>"}"#)).template_html;
    assert!(!html.contains("<b>"), "{html}");
    assert_eq!(
        html.matches("&lt;b&gt;hello&lt;/b&gt;").count(),
        2,
        "{html}"
    );
}

#[test]
fn svg_html_integration_points_should_hold_html_on_both_sides() {
    let source = r#"
        export function A({ label = "Hi" }: { label?: string } = {}) {
          return (
            <svg viewBox="0 0 10 10">
              <desc><textarea>{label}</textarea></desc>
              <title>{label}</title>
              <text>{label}</text>
            </svg>
          );
        }
    "#;
    let html = render(source, None).template_html;
    // <desc> and <title> children are parsed as HTML: the textarea holds one
    // unmarked text node and the title text uses an HTML span marker.
    assert!(
        html.contains(r#"<textarea data-naos-node="node2">Hi</textarea>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<title data-naos-node="node3"><span style="display: contents" data-naos-text="text1">Hi</span></title>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<tspan data-naos-text="text2">Hi</tspan>"#),
        "{html}"
    );

    let code = transform(source);
    assert!(
        code.contains(r#"const node2 = document.createElement("textarea");"#),
        "{code}"
    );
    assert!(
        code.contains("this.#text0 = this.#requiredHydrationChildText(this.#node2);"),
        "{code}"
    );

    let plaintext = r#"
        export function A() {
          return <svg><desc><plaintext>x</plaintext></desc></svg>;
        }
    "#;
    let error = render_declarative_shadow_dom_module(plaintext, "a.wc.tsx", &package(), None)
        .err()
        .map(|error| error.to_string())
        .unwrap_or_default();
    assert!(error.contains("plaintext"), "{error}");
}

#[test]
fn dsd_raw_text_inside_select_should_be_rejected() {
    // The parser drops a <style> start tag inside <select>, so its content
    // would be read as markup.
    let source = r#"
        export function A({ label = "" }: { label?: string } = {}) {
          return <select><option>a</option><style>{label}</style></select>;
        }
    "#;
    let error = render_declarative_shadow_dom_module(source, "a.wc.tsx", &package(), None)
        .err()
        .map(|error| error.to_string())
        .unwrap_or_default();
    assert!(error.contains("inside <select>"), "{error}");

    // <script> keeps its raw-text parsing inside <select>.
    let script = r#"
        export function A() {
          return <select><script type="application/json">{"{}"}</script></select>;
        }
    "#;
    let html = render(script, None).template_html;
    assert!(
        html.contains(r#"type="application/json">{}</script>"#),
        "{html}"
    );
}

#[test]
fn mathml_html_integration_points_should_keep_raw_css() {
    let source = r#"
        export function A({ css = "" }: { css?: string } = {}) {
          return (
            <math>
              <mtext><style>{css}</style></mtext>
              <annotation-xml encoding="text/html"><style>{css}</style></annotation-xml>
              <mrow><style>{css}</style></mrow>
            </math>
          );
        }
    "#;
    let html = render(source, Some(r#"{"css":"p > b {}"}"#)).template_html;
    // Inside the integration points <style> is HTML raw text.
    assert_eq!(html.matches(">p > b {}</style>").count(), 2, "{html}");
    // Elsewhere in <math> it is foreign content and stays escaped.
    assert_eq!(html.matches(">p &gt; b {}</style>").count(), 1, "{html}");
}

#[test]
fn mixed_case_svg_should_match_between_server_and_client() {
    let source = r#"
        export function A({ label = "Hi" }: { label?: string } = {}) {
          return <sVg><title>{label}</title></sVg>;
        }
    "#;
    let html = render(source, None).template_html;
    assert!(
        html.contains(
            r#"<span style="display: contents" data-naos-text="text0">Hi</span></title>"#
        ),
        "{html}"
    );
    let code = transform(source);
    assert!(
        code.contains(r#"document.createElementNS("http://www.w3.org/2000/svg", "svg")"#),
        "{code}"
    );
    assert!(
        code.contains(r#"this.#text0 = this.#requiredHydrationText("text0");"#),
        "{code}"
    );
    assert!(!code.contains("requiredHydrationChildText"), "{code}");
}

#[test]
fn mathml_glyphs_in_text_integration_points_should_stay_escaped() {
    // <mglyph> and <malignmark> stay MathML inside <mi>, so <style> under
    // them is foreign content and its text must stay escaped.
    let source = r#"
        export function A({ label = "" }: { label?: string } = {}) {
          return (
            <math>
              <mi><mglyph><style>{label}</style></mglyph></mi>
              <mo><malignmark><style>{label}</style></malignmark></mo>
              <mi><span><style>{label}</style></span></mi>
            </math>
          );
        }
    "#;
    let html = render(source, Some(r#"{"label":"<b>hello</b>"}"#)).template_html;
    assert_eq!(
        html.matches(">&lt;b&gt;hello&lt;/b&gt;</style>").count(),
        2,
        "{html}"
    );
    // Under an HTML element inside <mi> it is HTML raw text again.
    assert_eq!(html.matches("><b>hello</b></style>").count(), 1, "{html}");
}

#[test]
fn annotation_xml_encoding_should_use_the_serialized_attribute() {
    let source = r#"
        export function A({ css = "" }: { css?: string } = {}) {
          return (
            <math>
              <annotation-xml encoding={"text/html"}><style>{css}</style></annotation-xml>
              <annotation-xml ENCODING="Text/HTML"><style>{css}</style></annotation-xml>
              <annotation-xml encoding={null}><style>{css}</style></annotation-xml>
            </math>
          );
        }
    "#;
    let html = render(source, Some(r#"{"css":"p > b {}"}"#)).template_html;
    assert_eq!(html.matches(">p > b {}</style>").count(), 2, "{html}");
    assert_eq!(html.matches(">p &gt; b {}</style>").count(), 1, "{html}");
}

#[test]
fn dsd_text_only_elements_other_than_script_inside_select_should_be_rejected() {
    for element in [
        "<title>{label}</title>",
        "<textarea>{label}</textarea>",
        "<noscript>{label}</noscript>",
    ] {
        let source = format!(
            r#"
            export function A({{ label = "" }}: {{ label?: string }} = {{}}) {{
              return <select>{element}</select>;
            }}
        "#
        );
        let error = render_declarative_shadow_dom_module(&source, "a.wc.tsx", &package(), None)
            .err()
            .map(|error| error.to_string())
            .unwrap_or_default();
        assert!(error.contains("inside <select>"), "{element}: {error}");
    }
}

#[test]
fn start_tags_ignored_inside_mathml_text_integration_points_should_be_rejected() {
    // The parser ignores these start tags inside <mi>, so a following
    // <mglyph> would stay MathML and raw text under it would become markup.
    for tag in [
        "head", "html", "body", "frameset", "caption", "colgroup", "tbody", "thead", "tfoot", "tr",
        "td", "th", "hEAD",
    ] {
        let source = format!(
            r#"
            export function A({{ label = "" }}: {{ label?: string }} = {{}}) {{
              return <math><mi><{tag}><mglyph><style>{{label}}</style></mglyph></{tag}></mi></math>;
            }}
        "#
        );
        let error = render_declarative_shadow_dom_module(
            &source,
            "a.wc.tsx",
            &package(),
            Some(r#"{"label":"<b>hello</b>"}"#),
        )
        .err()
        .map(|error| error.to_string())
        .unwrap_or_default();
        assert!(error.contains("MathML text element"), "{tag}: {error}");
    }

    // Void ones are dropped too.
    for tag in ["col", "frame"] {
        let source = format!(
            r#"
            export function A() {{
              return <math><mo><{tag} /></mo></math>;
            }}
        "#
        );
        let error = render_declarative_shadow_dom_module(&source, "a.wc.tsx", &package(), None)
            .err()
            .map(|error| error.to_string())
            .unwrap_or_default();
        assert!(error.contains("MathML text element"), "{tag}: {error}");
    }

    // Below an HTML element they no longer reach the integration point, and
    // inside an HTML integration point <mglyph> is HTML.
    let source = r#"
        export function A({ label = "" }: { label?: string } = {}) {
          return (
            <math>
              <mi><span><tbody><style>{label}</style></tbody></span></mi>
              <annotation-xml encoding="text/html"><head><style>{label}</style></head></annotation-xml>
            </math>
          );
        }
    "#;
    let html = render(source, Some(r#"{"label":"p > b {}"}"#)).template_html;
    assert_eq!(html.matches(">p > b {}</style>").count(), 2, "{html}");
}

#[test]
fn text_only_elements_in_a_template_inside_select_should_render() {
    // A nested <template> has its own parsing context, so the <select>
    // restriction does not apply to its contents.
    let source = r#"
        export function A({ label = "" }: { label?: string } = {}) {
          return <select><template><textarea>{label}</textarea></template></select>;
        }
    "#;
    let html = render(source, Some(r#"{"label":"<b>hi</b>"}"#)).template_html;
    assert!(
        html.contains(">&lt;b&gt;hi&lt;/b&gt;</textarea></template></select>"),
        "{html}"
    );
    transform(source);

    // Below the template, a nested <select> restricts again.
    let nested = r#"
        export function A({ label = "" }: { label?: string } = {}) {
          return <select><template><select><style>{label}</style></select></template></select>;
        }
    "#;
    let error = render_declarative_shadow_dom_module(nested, "a.wc.tsx", &package(), None)
        .err()
        .map(|error| error.to_string())
        .unwrap_or_default();
    assert!(error.contains("inside <select>"), "{error}");
}
