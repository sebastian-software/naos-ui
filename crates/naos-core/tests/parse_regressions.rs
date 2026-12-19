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

// --- #312: setup statements the compiler would drop ---------------------------

#[test]
fn dropped_setup_statements_should_fail_with_a_spanned_diagnostic() {
    let cases = [
        (
            "const increment = () => count.update((value) => value + step);",
            "increment = () => count.update((value) => value + step)",
            "Setup function `increment`",
        ),
        ("let total = 5;", "total = 5", "`let` declarations"),
        (
            "function format(n: number) { return `#${n}`; }",
            "function format(n: number) { return `#${n}`; }",
            "Setup function `format`",
        ),
        ("const limit = 10;", "limit = 10", "Setup constant `limit`"),
        (
            "const { a, b } = { a: 1, b: 2 };",
            "{ a, b } = { a: 1, b: 2 }",
            "Destructuring",
        ),
        (
            "const [value, setValue] = useState(0);",
            "useState(0)",
            "React hooks such as `useState()`",
        ),
        (
            "const value = useMemo(() => 1);",
            "useMemo(() => 1)",
            "React hooks",
        ),
        ("console.log(step);", "console.log(step);", "Only effect()"),
        ("count.set(1);", "count.set(1);", "Only effect()"),
        ("var legacy = 1;", "var legacy = 1;", "`var` declarations"),
        (
            "const renamed = event(name);",
            "event(name)",
            "requires a string literal event name",
        ),
        (
            "if (count() > 2) return <p>big</p>;",
            "if (count() > 2) return <p>big</p>;",
            "early `return`",
        ),
        (
            "for (const item of [1, 2]) console.log(item);",
            "for (const item of [1, 2]) console.log(item);",
            "This statement",
        ),
        ("let unused = null;", "unused = null", "element ref"),
    ];
    for (statement, expected_span, expected_message) in cases {
        let source = format!(
            r#"
        import {{ event, state }} from "@naos-ui/core";
        import {{ useMemo, useState }} from "react";
        export function Helper({{ step = 1, name = "x" }}) {{
          const count = state(0);
          {statement}
          return <button onClick={{() => count.set(count() + step)}}>{{count()}}</button>;
        }}
    "#
        );
        let (code, message, span) = transform_err(&source, "helper.wc.tsx");
        assert_eq!(
            code, "NAOS_UNSUPPORTED_SETUP_STATEMENT",
            "{statement}: {message}"
        );
        assert!(
            message.contains(expected_message),
            "{statement}: unexpected message {message}"
        );
        assert_eq!(span.as_deref(), Some(expected_span), "{statement}");
    }
}

#[test]
fn a_second_return_should_fail_with_a_spanned_diagnostic() {
    let source = r#"
        export function Twice() {
          return <p>one</p>;
          return <p>two</p>;
        }
    "#;
    let (code, message, span) = transform_err(source, "twice.wc.tsx");
    assert_eq!(code, "NAOS_UNSUPPORTED_SETUP_STATEMENT");
    assert!(message.contains("only one JSX template"), "{message}");
    assert_eq!(span.as_deref(), Some("return <p>two</p>;"));
}

#[test]
fn supported_setup_statements_should_still_compile() {
    let source = r#"
        import { computed, effect, event, inspect, onConnected, state } from "@naos-ui/core";
        type Local = { id: number };
        export function Kept({ disabled = false }) {
          interface Row { id: number }
          type Id = Row["id"];
          const count = state<Id>(0);
          const empty = state<string | undefined>();
          const doubled = computed(() => count() * 2);
          const changed = event<number>("change");
          const isSelected = (id: number) => count() === id;
          let button = null as HTMLButtonElement | null;
          let input: HTMLInputElement | null = null;
          void disabled;
          effect(() => changed.emit(doubled()));
          inspect(count);
          onConnected(() => button?.focus());
          ;
          return (
            <div>
              <button ref={button} onClick={() => count.set(count() + 1)}>{doubled()}</button>
              <input ref={input} value={empty() ?? ""} data-selected={String(isSelected(1))} />
            </div>
          );
        }
    "#;
    let code = transform_ok(source, "kept.wc.tsx");
    assert!(code.contains("this.#refs.button = "), "{code}");
    assert!(code.contains("this.#refs.input = "), "{code}");
}

#[test]
fn a_module_with_two_exported_components_should_be_rejected() {
    let source = r#"
        export function First() {
          return <p>first</p>;
        }
        export function Second() {
          return <p>second</p>;
        }
    "#;
    let (code, message, span) = transform_err(source, "two.wc.tsx");
    assert_eq!(code, "NAOS_UNSUPPORTED_SYNTAX");
    assert!(message.contains("`Second` would be dropped"), "{message}");
    assert_eq!(span.as_deref(), Some("Second"));
}

#[test]
fn an_arrow_function_component_should_point_at_function_declarations() {
    let source = r#"
        export const Arrow = () => <p>arrow</p>;
    "#;
    let error = transform_component_module(source, "arrow.wc.tsx", &test_package())
        .expect_err("arrow components are not supported");
    let diagnostic = error.diagnostics("arrow.wc.tsx").remove(0);
    assert_eq!(diagnostic.code, "NAOS_COMPONENT_NOT_FOUND");
    let hint = diagnostic.hint.unwrap_or_default();
    assert!(
        hint.contains("Arrow functions and `export const`"),
        "{hint}"
    );
}
