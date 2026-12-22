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
            .contains(">Write {label} or {alert(1)} in templates</p>"),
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
    assert!(html.contains(r#"content: "<\/style><b>x<\/b>""#), "{html}");
    assert!(html.contains(r"/* <\/STYLE */"), "{html}");
    assert!(!html.contains("&gt;") && !html.contains("&amp;") && !html.contains("&lt;"));
    assert_eq!(html.matches("</style>").count(), 1, "{html}");
}

#[test]
fn escape_raw_text_should_only_touch_end_tags() {
    assert_eq!(escape_raw_text("a > b & c < d", "style"), "a > b & c < d");
    assert_eq!(
        escape_raw_text("</style ></StYlE>", "style"),
        r"<\/style ><\/StYlE>"
    );
    // End tags of other elements are escaped too: the parser may read an
    // enclosing element (e.g. a <title>) differently from the renderer.
    assert_eq!(escape_raw_text("</script>", "style"), r"<\/script>");
    assert_eq!(escape_raw_text("</title><b>", "style"), r"<\/title><b>");
    assert_eq!(escape_raw_text("</ 1</", "style"), "</ 1</");
    assert_eq!(escape_raw_text("<!--<script>", "style"), r"<\!--<script>");
    assert_eq!(escape_raw_text("<!-", "style"), "<!-");
    let json = escape_raw_text(r#"{"a":"</script><!--<script>"}"#, "script");
    assert_eq!(json, r#"{"a":"<\/script>\u003C!--<script>"}"#);
    // The escaped payload is still valid JSON with the original value.
    let parsed: serde_json::Value = match serde_json::from_str(&json) {
        Ok(value) => value,
        Err(error) => panic!("invalid JSON {json}: {error}"),
    };
    assert_eq!(parsed["a"], "</script><!--<script>");
    assert_eq!(escape_raw_text("<", "style"), "<");
    assert_eq!(escape_raw_text("</sty", "style"), r"<\/sty");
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
        assert!(
            html.contains(&format!("<{tag}>")) || html.contains(&format!("<{tag} ")),
            "{html}"
        );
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
    // the text-only parents, so the paragraph marker is text5. The static
    // textarea and the paragraph are never read after mount: no node marker.
    assert!(
        html.contains(r#"<p><!--naos:text5-->&lt;b&gt;a &amp; b&lt;/b&gt;<!--/--></p>"#),
        "{html}"
    );
    assert!(
        html.contains("<textarea>static &amp; text</textarea>"),
        "{html}"
    );
    assert_eq!(html.matches("<!--naos:text").count(), 1, "{html}");
    assert!(!html.contains("data-naos-text"), "{html}");
}

#[test]
fn client_should_hydrate_text_only_children_through_their_parent() {
    let code = transform(TEXT_ONLY);
    assert!(
        code.contains("this.#text0 = __naosHydrationChildText(markers, this.#node1);"),
        "{code}"
    );
    assert!(
        code.contains("this.#text1 = __naosHydrationChildText(markers, this.#node2);"),
        "{code}"
    );
    // The static textarea text is never updated: no field, no lookup.
    assert!(!code.contains("#text4"), "{code}");
    assert!(!code.contains("#node5"), "{code}");
    assert!(
        code.contains(r#"this.#text5 = __naosHydrationText(markers, "text5");"#),
        "{code}"
    );
    // `<title>Hello {label}!</title>` is one text node on the client too.
    assert!(
        code.contains(r#""Hello " + __naosChildText(this.#props.label) + "!""#),
        "{code}"
    );
    assert!(
        code.contains("hydrationText as __naosHydrationText"),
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
    // (`.firstChild.nextSibling`) and the span child 2 (`n1.nextSibling`).
    assert!(
        code.contains("const n1 = n0.firstChild.nextSibling;"),
        "{code}"
    );
    assert!(code.contains("this.#text2 = n1;"), "{code}");
    assert!(code.contains("const n2 = n1.nextSibling;"), "{code}");
    assert!(code.contains("this.#text3 = n2.firstChild;"), "{code}");
    assert!(!code.contains("resolveTemplateHoles"), "{code}");
}

#[test]
fn dsd_static_show_fallback_text_should_keep_text_markers_aligned() {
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
    // A string attribute keeps its whitespace like any JSX attribute, so the
    // fallback is a static " " text node (text1) on both sides (#223).
    let html = render(source, None).template_html;
    assert!(
        html.contains(r#"data-naos-node="node1Fallback" hidden> </span>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<p><!--naos:text2-->Hi<!--/--></p>"#),
        "{html}"
    );
    let code = transform(source);
    assert!(code.contains(r#"document.createTextNode(" ")"#), "{code}");
    assert!(
        code.contains(r#"this.#text2 = __naosHydrationText(markers, "text2");"#),
        "{code}"
    );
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
fn dsd_svg_text_should_use_comment_markers_and_keep_siblings_inside_svg() {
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
        html.contains(r#"<text x="1" y="5"><!--naos:text0-->Hi<!--/--></text>"#),
        "{html}"
    );
    assert!(html.contains(r#"<circle r="1"></circle>"#), "{html}");
    assert!(
        html.contains(r#"<style data-naos-node="node4">text &gt; tspan { fill: red }</style>"#),
        "{html}"
    );
    // HTML content inside foreignObject and after the svg uses comment markers too,
    // with zero wrapper elements anywhere.
    assert!(
        html.contains(r#"<p><!--naos:text2-->Hi<!--/--></p>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<span><!--naos:text3-->Hi<!--/--></span>"#),
        "{html}"
    );
    assert!(!html.contains("<tspan"), "{html}");
    assert!(!html.contains("data-naos-text"), "{html}");

    let code = transform(source);
    assert!(
        code.contains(r#"this.#text0 = __naosHydrationText(markers, "text0");"#),
        "{code}"
    );
    assert!(
        code.contains("this.#text1 = __naosHydrationChildText(markers, this.#node4);"),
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
        html.contains(r#"<title><!--naos:text1-->Hi<!--/--></title>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<text><!--naos:text2-->Hi<!--/--></text>"#),
        "{html}"
    );

    let code = transform(source);
    assert!(
        code.contains(r#"const node2 = document.createElement("textarea");"#),
        "{code}"
    );
    assert!(
        code.contains("this.#text0 = __naosHydrationChildText(markers, this.#node2);"),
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
fn mixed_case_svg_should_match_between_server_and_client() {
    let source = r#"
        export function A({ label = "Hi" }: { label?: string } = {}) {
          return <sVg><title>{label}</title></sVg>;
        }
    "#;
    let html = render(source, None).template_html;
    assert!(
        html.contains(r#"<!--naos:text0-->Hi<!--/--></title>"#),
        "{html}"
    );
    let code = transform(source);
    assert!(
        code.contains(r#"document.createElementNS("http://www.w3.org/2000/svg", "svg")"#),
        "{code}"
    );
    assert!(
        code.contains(r#"this.#text0 = __naosHydrationText(markers, "text0");"#),
        "{code}"
    );
    assert!(
        !code.contains("__naosHydrationChildText(markers, this.#"),
        "{code}"
    );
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

#[test]
fn text_only_content_anywhere_under_math_should_stay_escaped() {
    // Which parts of a <math> subtree the parser reads as MathML depends on
    // integration points, ignored start tags (<head>, <image>, <form> in a
    // table), implicitly closed elements (<hr> closing <p>) and <svg> staying
    // MathML. Raw text there could become markup, so it is always escaped.
    let source = r#"
        export function A({ label = "" }: { label?: string } = {}) {
          return (
            <div>
              <math><mrow><style>{label}</style></mrow></math>
              <math><mtext><style>{label}</style></mtext></math>
              <math><annotation-xml encoding="text/html"><style>{label}</style></annotation-xml></math>
              <math><mi><span><style>{label}</style></span></mi></math>
              <math><mi><mglyph><style>{label}</style></mglyph></mi></math>
              <math><mi><image><mglyph><style>{label}</style></mglyph></image></mi></math>
              <math><mi><p><hr /><mglyph><style>{label}</style></mglyph></p></mi></math>
              <table><math><mi><form><mglyph><style>{label}</style></mglyph></form></mi></math></table>
              <style>{label}</style>
            </div>
          );
        }
    "#;
    let html = render(source, Some(r#"{"label":"<b>hello</b>"}"#)).template_html;
    assert_eq!(
        html.matches(">&lt;b&gt;hello&lt;/b&gt;</style>").count(),
        8,
        "{html}"
    );
    // Outside <math> the <style> keeps its raw text.
    assert_eq!(html.matches(r"><b>hello<\/b></style>").count(), 1, "{html}");
}

#[test]
fn template_inside_foreign_content_should_be_rejected() {
    // A <div> breaks out of MathML and pops the MathML <template>, so its
    // end tag would close the outer HTML <template> and leave <style> in
    // the <select>.
    for markup in [
        "<select><template><math><template><div /></template></math><style>{label}</style></template></select>",
        "<math><mi><tEmplate><style>{label}</style></tEmplate></mi></math>",
    ] {
        let source = format!(
            r#"
            export function A({{ label = "" }}: {{ label?: string }} = {{}}) {{
              return {markup};
            }}
        "#
        );
        let error = render_declarative_shadow_dom_module(&source, "a.wc.tsx", &package(), None)
            .err()
            .map(|error| error.to_string())
            .unwrap_or_default();
        assert!(
            error.contains("<template> cannot be prerendered inside <svg> or <math>"),
            "{markup}: {error}"
        );
    }
}

#[test]
fn template_content_after_a_column_should_be_rejected() {
    // A <col> puts the template into the "in column group" insertion mode,
    // which drops the <style> start tag and parses its text as markup.
    for markup in [
        "<select><template><col /><style>{label}</style></template></select>",
        "<div><template><col />{label}</template></div>",
        "<div><template><cOL /><span /></template></div>",
        // A <Template> component renders as a custom element, which the
        // column-group mode drops like any other start tag.
        "<div><template><col /><Template><style>{label}</style></Template></template></div>",
    ] {
        let source = format!(
            r#"
            export function A({{ label = "" }}: {{ label?: string }} = {{}}) {{
              return {markup};
            }}
        "#
        );
        let error = render_declarative_shadow_dom_module(&source, "a.wc.tsx", &package(), None)
            .err()
            .map(|error| error.to_string())
            .unwrap_or_default();
        assert!(error.contains("holds <col>"), "{markup}: {error}");
    }

    // Columns alone, or content before the first column, still render.
    let source = r#"
        export function A({ label = "" }: { label?: string } = {}) {
          return (
            <div>
              <template>
                <style>{label}</style>
                <col />
                <col />
              </template>
            </div>
          );
        }
    "#;
    let html = render(source, Some(r#"{"label":"p > b {}"}"#)).template_html;
    assert!(html.contains(">p > b {}</style>"), "{html}");

    // A <Col> component is a custom element, not a column.
    let source = r#"
        import { Col } from "./col.wc";
        export function A() {
          return (
            <div>
              <template>
                <Col />
                <span>Details</span>
              </template>
            </div>
          );
        }
    "#;
    let html = render(source, None).template_html;
    assert!(html.contains(">Details</span>"), "{html}");
}

#[test]
fn html_breakout_tags_inside_svg_should_be_rejected() {
    // The parser leaves the <svg> before these tags, so a later <select> or
    // <style> would be parsed as HTML while the renderer still treats it as SVG.
    for markup in [
        "<select><template><svg><div><select><desc><style>{label}</style></desc></select></div></svg></template></select>",
        "<svg><div><select><desc><style>{label}</style></desc></select></div></svg>",
        "<svg><g><p>{label}</p></g></svg>",
        r#"<svg><font color="red"><style>{label}</style></font></svg>"#,
        // Inside <svg>, <math> is an SVG element, so the breakout leaves both.
        "<svg><math><div /></math><select><desc><style>{label}</style></desc></select></svg>",
        "<math><svg><mi><head><mglyph><desc><style>{label}</style></desc></mglyph></head></mi></svg></math>",
    ] {
        let source = format!(
            r#"
            export function A({{ label = "" }}: {{ label?: string }} = {{}}) {{
              return {markup};
            }}
        "#
        );
        let error = render_declarative_shadow_dom_module(&source, "a.wc.tsx", &package(), None)
            .err()
            .map(|error| error.to_string())
            .unwrap_or_default();
        assert!(
            error.contains("moves it out of the SVG"),
            "{markup}: {error}"
        );
    }

    // HTML inside an integration point, and <font> without breakout
    // attributes, stay inside the SVG and still render.
    let source = r#"
        export function A({ label = "" }: { label?: string } = {}) {
          return (
            <svg>
              <foreignObject>
                <div>{label}</div>
              </foreignObject>
              <font>{label}</font>
            </svg>
          );
        }
    "#;
    let html = render(source, Some(r#"{"label":"ok"}"#)).template_html;
    assert!(html.contains("<div"), "{html}");
}

#[test]
fn control_flow_directly_inside_svg_should_render_svg_placeholders() {
    // Control flow inside <svg> renders <g> placeholders, which the HTML
    // parser keeps inside the SVG.
    for markup in [
        "<svg><Show when={true}><g /></Show><style>{label}</style></svg>",
        "<svg><Switch><Match when={true}><g /></Match></Switch><style>{label}</style></svg>",
        "<svg><rect /><For each={[1]}>{(item) => <g key={item} />}</For><style>{label}</style></svg>",
    ] {
        let source = format!(
            r#"
            import {{ For, Match, Show, Switch }} from "@naos-ui/core";
            export function A({{ label = "" }}: {{ label?: string }} = {{}}) {{
              return {markup};
            }}
        "#
        );
        let html = render(&source, Some(r#"{"label":"<b>x</b>"}"#)).template_html;
        assert!(!html.contains("<span"), "{markup}: {html}");
        assert!(html.contains("<g data-naos-control="), "{markup}: {html}");
        assert!(
            html.contains("&lt;b&gt;x&lt;/b&gt;</style></svg>"),
            "{markup}: {html}"
        );
    }

    // A list that is the only child still renders into the <svg> itself.
    let sole = r#"
        import { For } from "@naos-ui/core";
        export function A() {
          return <svg><For each={[1]}>{(item) => <g key={item} />}</For></svg>;
        }
    "#;
    let html = render(sole, None).template_html;
    assert!(html.contains("<svg"), "{html}");
    assert!(!html.contains("data-naos-control"), "{html}");
}

#[test]
fn select_inside_foreign_content_should_be_rejected() {
    // SVG and MathML have no <select>; parsers matching it by name can stay
    // in select mode past its end (e.g. after a nested <template>).
    for markup in [
        "<svg><select><desc><style>{label}</style></desc></select></svg>",
        "<div><svg><select><desc><template /></desc></select></svg><style>{label}</style></div>",
        "<math><mi><select><option>{label}</option></select></mi></math>",
        "<div><svg><colgroup><desc><template /></desc></colgroup></svg><style>{label}</style></div>",
        "<div><svg><frameset><desc><template /></desc></frameset></svg><style>{label}</style></div>",
        "<svg><td><desc><style>{label}</style></desc></td></svg>",
        "<math><mi><head><mglyph><style>{label}</style></mglyph></head></mi></math>",
    ] {
        let source = format!(
            r#"
            export function A({{ label = "" }}: {{ label?: string }} = {{}}) {{
              return {markup};
            }}
        "#
        );
        let error = render_declarative_shadow_dom_module(&source, "a.wc.tsx", &package(), None)
            .err()
            .map(|error| error.to_string())
            .unwrap_or_default();
        assert!(
            error.contains("cannot be prerendered inside <svg> or <math>"),
            "{markup}: {error}"
        );
    }
}

#[test]
fn declarative_shadow_dom_inside_foreign_object_should_render() {
    let source = r#"
        export function A() {
          return (
            <svg>
              <foreignObject width="100" height="50">
                <x-card>
                  <template shadowrootmode="open">
                    <p>Details</p>
                  </template>
                </x-card>
              </foreignObject>
            </svg>
          );
        }
    "#;
    let html = render(source, None).template_html;
    assert!(
        html.contains(
            "<x-card><template shadowrootmode=\"open\"><p>Details</p></template></x-card>"
        ),
        "{html}"
    );
    assert!(html.contains("Details"), "{html}");
}

#[test]
fn bound_raw_text_should_not_close_an_element_the_parser_reads_differently() {
    // The parser can pop an <svg> (table-context tags inside an integration
    // point) or drop it (inside <select>), so a later <title> or <textarea>
    // becomes HTML RCDATA while the renderer still writes raw-text children.
    let cases = [
        (
            "<table><svg><desc><col /></desc><title><style>{label}</style></title></svg></table>",
            "</title><b>injected</b>",
        ),
        (
            "<template><tbody /><svg><desc><col /></desc><title><style>{label}</style></title></svg></template>",
            "</title><b>injected</b>",
        ),
        (
            "<select><svg><input /><title><script>{label}</script></title></svg></select>",
            "</title><b>injected</b>",
        ),
        (
            "<select><svg><input /><title><template><style>{label}</style></template></title></svg></select>",
            "</title><b>injected</b>",
        ),
        (
            "<select><svg><textarea><desc><script>{label}</script></desc></textarea></svg></select>",
            "</textarea><b>injected</b>",
        ),
        // The parser reads the SVG <script> as HTML script data, where
        // `<!--<script>` would swallow every later end tag.
        (
            "<table><svg><desc><col /></desc><script><desc><style>{label}</style></desc></script></svg></table>",
            "<!--<script>",
        ),
    ];
    for (markup, payload) in cases {
        let source = format!(
            r#"export function Probe({{ label = "" }}: {{ label?: string }} = {{}}) {{
              return {markup};
            }}"#
        );
        let props = serde_json::json!({ "label": payload }).to_string();
        let html = render(&source, Some(&props)).html;
        assert!(!html.contains(payload), "{markup}: {html}");
        assert!(
            html.contains(r"<\/") || html.contains(r"<\!--"),
            "{markup}: {html}"
        );
    }
}

#[test]
fn jsx_text_should_follow_the_standard_jsx_whitespace_rules() {
    // #223: whitespace-only text with a line break is removed, lines are
    // trimmed and joined with one space, and same-line spaces next to tags
    // and expressions are kept, as in Babel and React.
    let source = "
        import { state } from \"@naos-ui/core\";

        export function Doc() {
          const count = state(3);
          const noun = state(\"items\");
          return (
            <div>
              <p>
                <strong>{count()}</strong> {noun()} left
              </p>
              <button>
                Create 1,000 rows
              </button>
              <span>  a  b  </span>
              <em>
                first line
                \tsecond line
              </em>
              <i>&nbsp;x&#32;</i>
            </div>
          );
        }
    ";
    let code = transform(source);
    for text in [
        r#"document.createTextNode(" ")"#,
        r#"document.createTextNode(" left")"#,
        "<button>Create 1,000 rows</button>",
        "<span>  a  b  </span>",
        "<em>first line second line</em>",
        "<i>\u{a0}x </i>",
    ] {
        assert!(code.contains(text), "missing {text}:\n{code}");
    }
    assert!(
        !code.contains(r#"document.createTextNode(" left ")"#),
        "{code}"
    );

    let html = render(source, None).template_html;
    assert!(
        html.contains(
            r#"<strong><!--naos:text0-->3<!--/--></strong> <!--naos:text2-->items<!--/--> left</p>"#
        ),
        "{html}"
    );
    assert!(
        html.contains("<button>Create 1,000 rows</button>"),
        "{html}"
    );
    assert!(html.contains("<span>  a  b  </span>"), "{html}");
    assert!(html.contains("<em>first line second line</em>"), "{html}");
    assert!(html.contains("<i>\u{a0}x </i>"), "{html}");
    // The space before `{noun()}` is a text node on both sides, so the
    // prerendered marker matches the client's hydration lookup.
    assert!(
        code.contains(r#"this.#text2 = __naosHydrationText(markers, "text2");"#),
        "{code}"
    );
}

#[test]
fn whitespace_between_elements_on_one_line_should_be_kept() {
    let source = r#"
        export function Doc() {
          return <div><b>a</b> <em>b</em>{" "}<code>c</code></div>;
        }
    "#;
    let html = render(source, None).template_html;
    assert!(html.contains("<b>a</b> <em>b</em>"), "{html}");
    let code = transform_component_module_with_dom_backend(
        source,
        "doc.wc.tsx",
        &package(),
        DomBackend::Template,
    )
    .map(|result| result.code)
    .unwrap_or_else(|error| panic!("transform failed: {error}"));
    assert!(code.contains("<b>a</b> <em>b</em>"), "{code}");
}
