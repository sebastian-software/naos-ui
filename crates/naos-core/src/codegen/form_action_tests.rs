//! Regression tests for `<form action={...}>` before and after upgrade
//! (#403): the prerender must never leave a form that submits its fields as
//! a GET to the current page, and the client must end with the same
//! attributes whether it hydrated that markup or rendered the form itself.

use oxc_allocator::Allocator;
use oxc_parser::Parser;
use oxc_span::SourceType;

use super::{FORM_ACTION_GUARD, escape_html_attribute, escape_js_string};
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

fn render(source: &str, props: Option<&str>) -> String {
    match render_declarative_shadow_dom_module(source, "login-form.wc.tsx", &package(), props) {
        Ok(result) => result.template_html,
        Err(error) => panic!("DSD render failed: {error}"),
    }
}

fn transform(source: &str, backend: DomBackend) -> String {
    match transform_component_module_with_dom_backend(
        source,
        "login-form.wc.tsx",
        &package(),
        backend,
    ) {
        Ok(result) => {
            let allocator = Allocator::default();
            let parsed = Parser::new(&allocator, &result.code, SourceType::mjs()).parse();
            assert!(
                parsed.diagnostics.is_empty(),
                "{:?}\n{}",
                parsed.diagnostics,
                result.code
            );
            result.code
        }
        Err(error) => panic!("transform failed: {error}"),
    }
}

fn guard_attribute() -> String {
    format!(" action=\"{}\"", escape_html_attribute(FORM_ACTION_GUARD))
}

/// The `<form ...>` start tag of the first form in `html`.
fn form_start_tag(html: &str) -> &str {
    let start = html.find("<form").expect("rendered a form");
    let end = start + html[start..].find('>').expect("form start tag ends");
    &html[start..=end]
}

fn form_source(attributes: &str) -> String {
    format!(
        r#"
            import {{ login }} from "./login-actions.js";

            export function LoginForm({{ rest = {{}} }}: {{ rest?: Record<string, string> }} = {{}}) {{
              return (
                <form {attributes}>
                  <input name="user" />
                  <input name="password" type="password" />
                  <button>Sign in</button>
                </form>
              );
            }}
        "#
    )
}

#[test]
fn a_form_action_object_prerenders_a_guard_action_and_post() {
    let html = render(&form_source("action={login}"), None);
    let form = form_start_tag(&html);
    assert!(form.contains(&guard_attribute()), "{form}");
    assert!(form.contains(" method=\"post\""), "{form}");
    // The guard stays inside its attribute value.
    assert!(form.ends_with("\" method=\"post\">"), "{form}");
}

#[test]
fn an_action_known_only_at_runtime_prerenders_the_guard() {
    let source = r#"
        import { endpoint } from "./endpoints.js";

        export function SearchForm() {
          return (
            <form action={endpoint("search")}>
              <input name="q" />
            </form>
          );
        }
    "#;
    let html = render(source, None);
    let form = form_start_tag(&html);
    assert!(form.contains(&guard_attribute()), "{form}");
    assert!(form.contains(" method=\"post\""), "{form}");
}

#[test]
fn an_authored_method_is_kept_next_to_the_guard() {
    for (attributes, method) in [
        ("action={login} method=\"get\"", " method=\"get\""),
        ("method=\"dialog\" action={login}", " method=\"dialog\""),
    ] {
        let html = render(&form_source(attributes), None);
        let form = form_start_tag(&html);
        assert!(form.contains(&guard_attribute()), "{form}");
        assert!(form.contains(method), "{form}");
        assert_eq!(form.matches("method=").count(), 1, "{form}");
    }

    // A bound method the prerender cannot evaluate is the author's too.
    let source = form_source("action={login} method={login.method}");
    let form_html = render(&source, None);
    let form = form_start_tag(&form_html);
    assert!(form.contains(&guard_attribute()), "{form}");
    assert!(!form.contains("method="), "{form}");
}

#[test]
fn a_spread_keeps_the_guard_but_leaves_the_method_alone() {
    let html = render(&form_source("{...rest} action={login}"), None);
    let form = form_start_tag(&html);
    assert!(form.contains(&guard_attribute()), "{form}");
    assert!(!form.contains("method="), "{form}");
}

#[test]
fn a_string_literal_action_is_written_escaped() {
    let source = r#"
        export function SearchForm() {
          return (
            <form action={`/find?a="b"&c=<d>`}>
              <input name="q" />
            </form>
          );
        }
    "#;
    let html = render(source, None);
    let form = form_start_tag(&html);
    assert!(
        form.contains(" action=\"/find?a=&quot;b&quot;&amp;c=&lt;d&gt;\""),
        "{form}"
    );
    assert!(!form.contains("javascript:"), "{form}");
    // A string URL keeps native semantics: no method is added.
    assert!(!form.contains("method="), "{form}");
}

#[test]
fn props_and_state_do_not_decide_the_prerendered_action() {
    // `#initializeFormActions()` reads the value in module scope, so the
    // client enhances with the imported `submit` even though a string prop
    // has the same name. The prerender must not write that prop as a URL.
    let source = r#"
        import { state } from "@naos-ui/core";
        import { submit, next } from "./login-actions.js";

        export function LoginForm({ submit = "/login" }: { submit?: string } = {}) {
          const next = state("/next");
          return (
            <section>
              <form action={submit}>
                <input name="password" type="password" />
              </form>
              <form action={next}>
                <input name="password" type="password" />
              </form>
            </section>
          );
        }
    "#;
    for props in [None, Some(r#"{"submit":"/elsewhere"}"#)] {
        let html = render(source, props);
        assert_eq!(html.matches(&guard_attribute()).count(), 2, "{html}");
        assert_eq!(html.matches(" method=\"post\"").count(), 2, "{html}");
        assert!(!html.contains("/login"), "{html}");
        assert!(!html.contains("/elsewhere"), "{html}");
    }
}

#[test]
fn a_static_action_is_unchanged() {
    let source = r#"
        export function PlainForm() {
          return (
            <form action="/api/save">
              <button>Save</button>
            </form>
          );
        }
    "#;
    let html = render(source, None);
    let form = form_start_tag(&html);
    assert!(form.contains(" action=\"/api/save\""), "{form}");
    assert!(!form.contains("javascript:"), "{form}");
    assert!(!form.contains("method="), "{form}");
}

#[test]
fn the_client_ends_with_the_prerendered_attributes() {
    let guard = format!(
        "this.#node0.setAttribute(\"action\", \"{}\");",
        escape_js_string(FORM_ACTION_GUARD)
    );
    for backend in [DomBackend::Imperative, DomBackend::Auto] {
        let code = transform(&form_source("action={login}"), backend);
        // A string replaces the guard and drops the method the prerender
        // added for it.
        assert!(
            code.contains(
                "this.#node0.setAttribute(\"action\", node0FormAction); this.#node0.removeAttribute(\"method\");"
            ),
            "{code}"
        );
        // A form action keeps the guard, also when the client rendered the
        // form, so native submission stays blocked while no enhancement
        // listens.
        assert!(code.contains(&guard), "{code}");
        assert!(
            code.contains("this.#node0.setAttribute(\"method\", \"post\");"),
            "{code}"
        );

        for attributes in ["action={login} method=\"get\"", "{...rest} action={login}"] {
            let code = transform(&form_source(attributes), backend);
            assert!(code.contains(&guard), "{code}");
            assert!(!code.contains("removeAttribute(\"method\")"), "{code}");
            assert!(
                !code.contains("setAttribute(\"method\", \"post\")"),
                "{code}"
            );
        }
    }
}
