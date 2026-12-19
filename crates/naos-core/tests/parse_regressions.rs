//! Regression tests for authoring shapes the compiler used to mis-parse or
//! silently drop (December 2026 audit: #312, #313, #319, #326).

use naos_core::{CompilerError, PackageContext, transform_component_module};

fn test_package() -> PackageContext {
    PackageContext {
        name: "@naos-ui/test".to_owned(),
        version: Some("1.0.0".to_owned()),
        tag_prefix: "x".to_owned(),
    }
}

/// Transforms a component and checks that the generated module parses.
fn transform_ok(source: &str, filename: &str) -> String {
    let code = match transform_component_module(source, filename, &test_package()) {
        Ok(result) => result.code,
        Err(error) => panic!("transform failed: {error}"),
    };
    let allocator = oxc_allocator::Allocator::default();
    let parsed = oxc_parser::Parser::new(
        &allocator,
        &code,
        oxc_span::SourceType::mjs().with_module(true),
    )
    .parse();
    assert!(
        parsed.errors.is_empty(),
        "generated module should parse as JavaScript: {:?}\n{code}",
        parsed.errors
    );
    code
}

/// Transforms a component that must fail and returns its first diagnostic's
/// code, message, and the source text its span covers.
fn transform_err(source: &str, filename: &str) -> (String, String, Option<String>) {
    let error: CompilerError = transform_component_module(source, filename, &test_package())
        .expect_err("transform should fail with a diagnostic");
    let diagnostic = error
        .diagnostics(filename)
        .into_iter()
        .next()
        .expect("compiler error should expose a diagnostic");
    let spanned = diagnostic
        .span
        .map(|span| source[span.start..span.end].to_owned());
    (diagnostic.code, diagnostic.message, spanned)
}

// --- #319: bindings named `event` ------------------------------------------

#[test]
fn a_prop_named_event_should_not_collide_with_the_listener_parameter() {
    let source = r#"
        import { state } from "@naos-ui/core";
        type Ev = { title: string };
        export function EventCard({ event }: { event?: Ev } = {}) {
          const open = state(false);
          return <button onClick={() => open.set(!open())}>{event?.title}</button>;
        }
    "#;
    let code = transform_ok(source, "event-card.wc.tsx");
    assert!(code.contains("const { event, open } = this.#createBindings();"));
    assert!(code.contains("(__naosEvent) => {"));
}

#[test]
fn a_state_named_event_should_not_collide_with_a_signal_listener() {
    let source = r#"
        import { on, state } from "@naos-ui/core";
        export function Log() {
          const event = state("none");
          return <button onClick={on(async (e, signal) => event.set(e.type))}>{event()}</button>;
        }
    "#;
    let code = transform_ok(source, "log.wc.tsx");
    assert!(code.contains("(__naosEvent, __naosEventSignal) => {"));
}

#[test]
fn a_lifecycle_local_may_shadow_a_binding_name() {
    let source = r#"
        import { onConnected, state } from "@naos-ui/core";
        export function Shadowing({ label = "" }) {
          const open = state(false);
          onConnected(() => {
            const open = 1;
            const label = "local";
            console.log(open, label);
          });
          return <p>{label} {String(open())}</p>;
        }
    "#;
    transform_ok(source, "shadowing.wc.tsx");
}

// --- #326: JSX detection in child expressions --------------------------------

#[test]
fn comparisons_and_strings_with_angle_brackets_should_not_count_as_jsx() {
    let source = r#"
        import { state } from "@naos-ui/core";
        export function Limit({ max = 3 }) {
          const n = state(1);
          return (
            <p>
              {n()<max ? "ok" : "over"}
              {String(n()<max)}
              {"a</b>"}
              {n() <max && "small"}
            </p>
          );
        }
    "#;
    let code = transform_ok(source, "limit.wc.tsx");
    assert!(code.contains("String(n()<max ? \"ok\" : \"over\")"));
    assert!(code.contains("String(String(n()<max))"));
    assert!(code.contains("String(\"a</b>\")"));
}

#[test]
fn conditional_and_mapped_jsx_children_should_still_be_rejected() {
    let conditional = r#"
        import { state } from "@naos-ui/core";
        export function Toggle() {
          const open = state(false);
          return <div>{open() ? <b>open</b> : "closed"}</div>;
        }
    "#;
    let (code, _, span) = transform_err(conditional, "toggle.wc.tsx");
    assert_eq!(code, "NAOS_UNSUPPORTED_CONDITIONAL_JSX");
    assert!(span.is_some());

    let fragment = r#"
        export function Wrap() {
          return <div>{[<>x</>]}</div>;
        }
    "#;
    let (code, message, _) = transform_err(fragment, "wrap.wc.tsx");
    assert_eq!(code, "NAOS_UNSUPPORTED_SYNTAX");
    assert!(message.contains("JSX expression children"), "{message}");
}
