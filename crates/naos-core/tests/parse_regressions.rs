//! Regression tests for authoring shapes the compiler used to mis-parse or
//! silently drop (December 2026 audit: #312, #313, #319, #326).

use naos_core::{
    CompilerError, PackageContext, PropKind, analyze_component_module,
    render_declarative_shadow_dom_module, transform_component_module,
};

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
        parsed.diagnostics.is_empty(),
        "generated module should parse as JavaScript: {:?}\n{code}",
        parsed.diagnostics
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
          return (
            <div>
              <button onClick={() => open.set(!open())}>{event?.title}</button>
              <button onClick={(event) => open.set(event.detail > 1)}>x</button>
              <button onClick={() => open.set(event !== undefined)}>y</button>
            </div>
          );
        }
    "#;
    let code = transform_ok(source, "event-card.wc.tsx");
    assert!(code.contains("\"click\", () => this.#setS0(!this.#s0));"));
    assert!(code.contains("this.#props.event?.title"));
    // A handler's own `event` parameter shadows the prop.
    assert!(code.contains("\"click\", (event) => this.#setS0(event.detail > 1));"));
    // A handler without that parameter still reads the prop.
    assert!(code.contains("\"click\", () => this.#setS0(this.#props.event !== undefined));"));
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
    assert!(code.contains("__naosChildText(this.#s0<this.#props.max ? \"ok\" : \"over\")"));
    assert!(code.contains("__naosChildText(String(this.#s0<this.#props.max))"));
    assert!(code.contains("__naosChildText(\"a</b>\")"));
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
fn event_options_should_compile_into_the_emitter() {
    let source = r#"
        import { event } from "@naos-ui/core";
        export function Emits() {
          const local = event<number>("local-change", { composed: false, "bubbles": false, cancelable: true });
          const plain = event("plain-change");
          const empty = event("empty-change", {});
          return <button onClick={() => { local.emit(1); plain.emit(); empty.emit(); }}>go</button>;
        }
    "#;
    let code = transform_ok(source, "emits.wc.tsx");
    for expected in [
        "#emit0(detail) { __naosDispatchEmitter(this, \"local-change\", detail, { bubbles: false, cancelable: true, composed: false }); }",
        "#emit1(detail) { __naosDispatchEmitter(this, \"plain-change\", detail); }",
        "#emit2(detail) { __naosDispatchEmitter(this, \"empty-change\", detail); }",
    ] {
        assert!(code.contains(expected), "missing {expected}\n{code}");
    }
}

#[test]
fn non_literal_event_options_should_fail_with_a_spanned_diagnostic() {
    let cases = [
        ("name", "name", "must be a static object literal"),
        (
            "{ bubbles: step > 0 }",
            "step > 0",
            "need a boolean literal for `bubbles`",
        ),
        (
            "{ ...{ bubbles: false } }",
            "...{ bubbles: false }",
            "can't use spread",
        ),
        (
            "{ [name]: true }",
            "[name]: true",
            "can't use computed keys",
        ),
        ("{ detail: 1 }", "detail: 1", "don't support `detail`"),
    ];
    for (options, expected_span, expected_message) in cases {
        let source = format!(
            r#"
        import {{ event }} from "@naos-ui/core";
        export function Emits({{ step = 1, name = "x" }}) {{
          const change = event("change", {options});
          return <button onClick={{() => change.emit()}}>{{step}}{{name}}</button>;
        }}
    "#
        );
        let (code, message, span) = transform_err(&source, "emits.wc.tsx");
        assert_eq!(
            code, "NAOS_UNSUPPORTED_SETUP_STATEMENT",
            "{options}: {message}"
        );
        assert!(
            message.contains(expected_message) && message.contains("`change`"),
            "{options}: unexpected message {message}"
        );
        assert_eq!(span.as_deref(), Some(expected_span), "{options}");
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

// --- #313: props lowered from the OXC binding pattern -------------------------

fn prop_kinds(source: &str, filename: &str) -> Vec<(String, String, PropKind, String)> {
    analyze_component_module(source, filename, &test_package())
        .unwrap_or_else(|error| panic!("analysis failed: {error}"))
        .props
        .into_iter()
        .map(|prop| {
            (
                prop.prop_name,
                prop.attribute_name,
                prop.kind,
                prop.default_value,
            )
        })
        .collect()
}

#[test]
fn comments_and_jsdoc_in_destructured_props_should_not_leak_into_names() {
    let source = r#"
        export function Meter({
          label = "Level", // must be > 0
          /** The maximum, it's inclusive */ max = 10,
          /* block */ title = "",
        }) {
          return <p>{label} {max} {title}</p>;
        }
    "#;
    assert_eq!(
        prop_kinds(source, "meter.wc.tsx"),
        vec![
            (
                "label".to_owned(),
                "label".to_owned(),
                PropKind::String,
                "\"Level\"".to_owned()
            ),
            (
                "max".to_owned(),
                "max".to_owned(),
                PropKind::Number,
                "10".to_owned()
            ),
            (
                "title".to_owned(),
                "title".to_owned(),
                PropKind::String,
                "\"\"".to_owned()
            ),
        ]
    );
    transform_ok(source, "meter.wc.tsx");
    let rendered =
        render_declarative_shadow_dom_module(source, "meter.wc.tsx", &test_package(), None)
            .unwrap_or_else(|error| panic!("DSD render failed: {error}"));
    assert!(
        rendered
            .html
            .starts_with("<x-meter label=\"Level\" max=\"10\" title=\"\">"),
        "{}",
        rendered.html
    );
}

#[test]
fn an_apostrophe_in_props_interface_jsdoc_should_not_break_type_resolution() {
    let source = r#"
        interface CardProps {
          /** The card's title */
          title?: string;
          /** Whether it's open */
          open?: boolean;
        }
        export function Card({ title = "", open }: CardProps) {
          return <p>{title} {String(open)}</p>;
        }
    "#;
    let kinds = prop_kinds(source, "card.wc.tsx");
    assert_eq!(kinds[0].2, PropKind::String);
    assert_eq!(kinds[1].2, PropKind::Boolean);
    transform_ok(source, "card.wc.tsx");
}

#[test]
fn quoted_prop_keys_should_be_identifiers() {
    let accepted = r#"
        export function Labelled({ "label": text = "" }) {
          return <p>{text}</p>;
        }
    "#;
    let kinds = prop_kinds(accepted, "labelled.wc.tsx");
    assert_eq!(kinds[0].0, "label");
    transform_ok(accepted, "labelled.wc.tsx");

    let rejected = r#"
        export function Labelled({ "aria-label": ariaLabel = "" }) {
          return <p>{ariaLabel}</p>;
        }
    "#;
    let (code, message, span) = transform_err(rejected, "labelled.wc.tsx");
    assert_eq!(code, "NAOS_UNSUPPORTED_FUNCTION_PROPS");
    assert!(message.contains("`ariaLabel`"), "{message}");
    assert_eq!(span.as_deref(), Some("\"aria-label\": ariaLabel = \"\""));
}

#[test]
fn non_literal_defaults_should_be_rich_and_parenthesized() {
    let source = r#"
        export function Picker({
          onPick = () => {},
          rows = [],
          fallback = Math.random() > 0.5 ? "a" : "b",
          offset = -1,
        }) {
          return <button onClick={onPick}>{rows.length} {fallback} {offset}</button>;
        }
    "#;
    let kinds = prop_kinds(source, "picker.wc.tsx");
    assert_eq!(
        kinds
            .iter()
            .map(|(name, _, kind, default)| (name.as_str(), *kind, default.as_str()))
            .collect::<Vec<_>>(),
        vec![
            ("onPick", PropKind::Rich, "(() => {})"),
            ("rows", PropKind::Rich, "[]"),
            (
                "fallback",
                PropKind::Rich,
                "(Math.random() > 0.5 ? \"a\" : \"b\")"
            ),
            ("offset", PropKind::Number, "-1"),
        ]
    );
    transform_ok(source, "picker.wc.tsx");
}

#[test]
fn prop_kinds_should_resolve_intersections_and_local_extends() {
    let source = r#"
        import type { External } from "./external";
        interface Base {
          tone?: "info" | "warn";
        }
        interface PanelProps extends Base {
          rows?: number[];
          open?: boolean;
        }
        export function Panel({
          rows,
          open,
          tone,
          size,
          label = "x",
          items,
        }: PanelProps & { size?: number } & External) {
          return <p>{String(open)} {tone} {size} {label}</p>;
        }
    "#;
    let kinds = prop_kinds(source, "panel.wc.tsx")
        .into_iter()
        .map(|(name, _, kind, _)| (name, kind))
        .collect::<Vec<_>>();
    assert_eq!(
        kinds,
        vec![
            ("rows".to_owned(), PropKind::Rich),
            ("open".to_owned(), PropKind::Boolean),
            ("tone".to_owned(), PropKind::String),
            ("size".to_owned(), PropKind::Number),
            // Not declared locally: a literal default still decides the kind,
            ("label".to_owned(), PropKind::String),
            // and without one the prop stays property-only.
            ("items".to_owned(), PropKind::Rich),
        ]
    );
}

#[test]
fn props_without_destructuring_should_be_rejected_with_a_span() {
    for (params, expected_span) in [
        ("props: { label: string }", "props: { label: string }"),
        ("props: FooProps", "props: FooProps"),
        ("props", "props"),
    ] {
        let source = format!(
            r#"
            type FooProps = {{ label: string }};
            export function Foo({params}) {{
              return <p>{{props.label}}</p>;
            }}
        "#
        );
        let (code, message, span) = transform_err(&source, "foo.wc.tsx");
        assert_eq!(code, "NAOS_UNSUPPORTED_FUNCTION_PROPS", "{params}");
        assert!(message.contains("must be destructured"), "{message}");
        assert_eq!(span.as_deref(), Some(expected_span), "{params}");
    }
}

#[test]
fn unsupported_prop_patterns_should_be_rejected_with_a_span() {
    for (params, expected_span, expected_message) in [
        ("{ label = \"\" }, extra", "extra", "further parameters"),
        ("{ label = \"\", ...rest }", "...rest", "rest props"),
        ("...all", "...all", "rest parameters"),
        (
            "{ nested: { label } }",
            "nested: { label }",
            "nested destructuring",
        ),
        ("{ [key]: label }", "[key]: label", "static identifiers"),
    ] {
        let source = format!(
            r#"
            const key = "label";
            export function Foo({params}) {{
              return <p>x</p>;
            }}
        "#
        );
        let (code, message, span) = transform_err(&source, "foo.wc.tsx");
        assert_eq!(
            code, "NAOS_UNSUPPORTED_FUNCTION_PROPS",
            "{params}: {message}"
        );
        assert!(message.contains(expected_message), "{params}: {message}");
        assert_eq!(span.as_deref(), Some(expected_span), "{params}");
    }
}

// --- Review follow-ups ---------------------------------------------------------

#[test]
fn prop_names_must_start_with_a_letter() {
    for (params, key) in [
        ("{ _ = \"\" }", "_"),
        ("{ \"__proto__\": proto = \"\" }", "__proto__"),
    ] {
        let source = format!(
            r#"
            export function Foo({params}) {{
              return <p>x</p>;
            }}
        "#
        );
        let (code, message, _) = transform_err(&source, "foo.wc.tsx");
        assert_eq!(code, "NAOS_UNSUPPORTED_FUNCTION_PROPS", "{params}");
        assert!(message.contains(&format!("`{key}`")), "{message}");
    }
}

#[test]
fn intersections_should_keep_the_narrowest_member_type() {
    let source = r#"
        type Base = { count?: unknown; label?: unknown };
        type Sub = Base & { count?: number; label?: string };
        export function Counter({ count = 0, label = "" }: Sub) {
          return <p>{label} {count}</p>;
        }
    "#;
    let kinds = prop_kinds(source, "counter.wc.tsx");
    assert_eq!(kinds[0].2, PropKind::Number);
    assert_eq!(kinds[1].2, PropKind::String);
}

#[test]
fn bigint_literal_types_should_stay_rich() {
    let source = r#"
        export function Big({ n }: { n?: -1n }) {
          return <p>{String(n)}</p>;
        }
    "#;
    assert_eq!(prop_kinds(source, "big.wc.tsx")[0].2, PropKind::Rich);
}

#[test]
fn undefined_initialized_element_refs_should_compile() {
    let source = r#"
        export function Panel() {
          let button: HTMLButtonElement | undefined = undefined;
          return <button ref={button} onClick={() => button?.focus()}>Save</button>;
        }
    "#;
    let code = transform_ok(source, "panel.wc.tsx");
    assert!(code.contains("this.#refs.button = "), "{code}");
}

#[test]
fn a_bare_early_return_should_be_rejected() {
    let source = r#"
        export function Early() {
          return;
          return <p>hi</p>;
        }
    "#;
    let (code, message, span) = transform_err(source, "early.wc.tsx");
    assert_eq!(code, "NAOS_UNSUPPORTED_SETUP_STATEMENT");
    assert!(message.contains("bare `return`"), "{message}");
    assert_eq!(span.as_deref(), Some("return;"));
}

#[test]
fn a_second_component_should_be_reported_before_its_own_diagnostics() {
    let source = r#"
        export function First() {
          return <p>1</p>;
        }
        export function Second(props: { x: string }) {
          return <p>{props.x}</p>;
        }
    "#;
    let (code, message, span) = transform_err(source, "two.wc.tsx");
    assert_eq!(code, "NAOS_UNSUPPORTED_SYNTAX");
    assert!(message.contains("`Second` would be dropped"), "{message}");
    assert_eq!(span.as_deref(), Some("Second"));
}

#[test]
fn jsx_outside_a_map_call_should_be_reported_as_conditional() {
    let source = r#"
        export function Tags({ items = [] as string[] }) {
          return <div>{items.length > 0 ? items.map((s) => s.toUpperCase()).join(", ") : <em>Empty</em>}</div>;
        }
    "#;
    let (code, _, _) = transform_err(source, "tags.wc.tsx");
    assert_eq!(code, "NAOS_UNSUPPORTED_CONDITIONAL_JSX");
}

#[test]
fn cast_defaults_should_not_count_as_primitive_literals() {
    let widened = r#"
        export function Input({ value = 0 as number | string }) {
          return <p>{String(value)}</p>;
        }
    "#;
    assert_eq!(prop_kinds(widened, "input.wc.tsx")[0].2, PropKind::Rich);

    let annotated = r#"
        export function Meter({ count = "0" as unknown as number }: { count?: number }) {
          return <p>{count}</p>;
        }
    "#;
    assert_eq!(prop_kinds(annotated, "meter.wc.tsx")[0].2, PropKind::Number);
}

#[test]
fn a_props_parameter_default_other_than_an_empty_object_should_be_rejected() {
    let empty = r#"
        export function Greeting({ label = "" }: { label?: string } = {}) {
          return <p>{label}</p>;
        }
    "#;
    transform_ok(empty, "greeting.wc.tsx");

    let filled = r#"
        export function Greeting({ label }: { label?: string } = { label: "Hello" }) {
          return <p>{label}</p>;
        }
    "#;
    let (code, message, span) = transform_err(filled, "greeting.wc.tsx");
    assert_eq!(code, "NAOS_UNSUPPORTED_FUNCTION_PROPS");
    assert!(message.contains("may only default to `{}`"), "{message}");
    assert_eq!(span.as_deref(), Some("{ label: \"Hello\" }"));
}

#[test]
fn a_prop_bound_to_proto_should_be_rejected() {
    let source = r#"
        export function Card({ label: __proto__ = "" }) {
          return <p>{__proto__}</p>;
        }
    "#;
    let (code, message, _) = transform_err(source, "card.wc.tsx");
    assert_eq!(code, "NAOS_UNSUPPORTED_FUNCTION_PROPS");
    assert!(message.contains("`__proto__`"), "{message}");
}

#[test]
fn type_only_wrappers_should_keep_literal_defaults_and_empty_props_defaults() {
    let source = r#"
        type Tone = "info" | "warn";
        export function Badge({
          tone = "info" satisfies Tone,
          size = "md" as const,
          level = "low" as "low" | "high",
          count = 1!,
        }) {
          return <p>{tone} {size} {level} {count}</p>;
        }
    "#;
    let kinds = prop_kinds(source, "badge.wc.tsx")
        .into_iter()
        .map(|(name, _, kind, _)| (name, kind))
        .collect::<Vec<_>>();
    assert_eq!(
        kinds,
        vec![
            ("tone".to_owned(), PropKind::String),
            ("size".to_owned(), PropKind::String),
            ("level".to_owned(), PropKind::String),
            ("count".to_owned(), PropKind::Number),
        ]
    );

    for default in ["{} as P", "{} satisfies P", "({} as P)"] {
        let source = format!(
            r#"
            interface P {{ label: string }}
            export function Greeting({{ label = "Hi" }}: P = {default}) {{
              return <p>{{label}}</p>;
            }}
        "#
        );
        transform_ok(&source, "greeting.wc.tsx");
    }
}

#[test]
fn a_non_destructured_props_parameter_with_a_default_reports_the_destructuring_error() {
    let source = r#"
        export function Foo(props: { label?: string } = { label: "Hello" }) {
          return <p>{props.label}</p>;
        }
    "#;
    let (code, message, span) = transform_err(source, "foo.wc.tsx");
    assert_eq!(code, "NAOS_UNSUPPORTED_FUNCTION_PROPS");
    assert!(message.contains("must be destructured"), "{message}");
    assert_eq!(
        span.as_deref(),
        Some("props: { label?: string } = { label: \"Hello\" }")
    );
}

// --- #221: module-scope declarations ---------------------------------------

#[test]
fn module_scope_declarations_should_be_kept_as_module_code() {
    let source = r#"
        import { state } from "@naos-ui/core";
        import type { Item } from "./types";

        type Label = string;
        interface Options { step: number }
        declare const injected: number;
        declare function external(): void;

        let nextId = 1
        const START: number = 2
        function label(n: number): Label {
          return `Item ${n}`;
        }
        export function format(value: number) {
          return label(value);
        }
        export const options = { styles: [] };
        (globalThis as { __loaded?: boolean }).__loaded = true

        export function ModuleHelper({ size = START }: { size?: number } = {}) {
          const items = state<number[]>([]);
          return (
            <button onClick={() => items.set([...items(), nextId++])}>
              {label(items().length + size)}
            </button>
          );
        }

        export default ModuleHelper;
    "#;
    let code = transform_ok(source, "module-helper.wc.tsx");

    let kept = [
        "let nextId = 1;",
        "const START",
        "function label(n",
        "export function format(value",
        ".__loaded = true;",
    ];
    for snippet in kept {
        assert!(code.contains(snippet), "missing {snippet:?}:\n{code}");
    }
    // Module code runs before the spec, whose prop defaults may read it.
    let spec = code
        .find("const __naosComponentSpec")
        .expect("component spec");
    assert!(code.find("const START").expect("START") < spec, "{code}");
    for dropped in [
        "type Label",
        "interface Options",
        "injected",
        "function external",
        "export const options",
        "export default ModuleHelper;",
    ] {
        assert!(!code.contains(dropped), "unexpected {dropped:?}:\n{code}");
    }
    assert!(
        code.contains("export default ModuleHelperElement;"),
        "{code}"
    );
}

#[test]
fn module_code_that_cannot_survive_compilation_should_fail_with_a_span() {
    let cases = [
        (
            "const icon = <svg />;\nexport function Card() { return <p>{String(icon)}</p>; }",
            "JSX outside the component's returned template",
            "<svg />",
        ),
        (
            "export function Card() { return <p>x</p>; }\n(Card as { tag?: string }).tag = \"card\";",
            "Module code can't use `Card`",
            "Card",
        ),
        (
            "const CardElement = 1;\nexport function Card() { return <p>{CardElement}</p>; }",
            "`CardElement` is the name of the generated element class",
            "CardElement",
        ),
        (
            "export function Card() { return <p>x</p>; }\nexport default { tag: \"card\" };",
            "The default export of a .wc.tsx module is the compiled `Card` element",
            "export default { tag: \"card\" };",
        ),
        (
            "const helper = 1;\nexport { helper as default };\nexport function Card() { return <p>{helper}</p>; }",
            "already exports `default`",
            "helper as default",
        ),
        (
            "export * as Card from \"./other\";\nexport default function Card() { return <p>x</p>; }",
            "already exports `Card`",
            "export * as Card from \"./other\";",
        ),
        (
            "import { state } from \"@naos-ui/core\";\nconst shared = state(0);\nexport function Card() { return <p>x</p>; }",
            "`state` from @naos-ui/core only works inside the component function",
            "state",
        ),
        (
            "import { state } from \"@naos-ui/core\";\nfunction f() { const Box = class state {}; return [Box, state]; }\nexport function Card() { return <p>x</p>; }",
            "`state` from @naos-ui/core",
            "state",
        ),
        (
            "import { state } from \"@naos-ui/core\";\nfunction f(flag: boolean) { if (flag) { function state() {} void state; } return state; }\nexport function Card() { return <p>x</p>; }",
            "`state` from @naos-ui/core",
            "state",
        ),
        (
            "import { state } from \"@naos-ui/core\";\nfunction f(o: { a?: unknown }) { var { a = (() => { try {} catch (state) {} return state; })() } = o; return a; }\nexport function Card() { return <p>x</p>; }",
            "`state` from @naos-ui/core",
            "state",
        ),
        (
            "import { state } from \"@naos-ui/core\";\nfunction f(x = state) { const state = 1; return x; }\nexport function Card() { return <p>x</p>; }",
            "`state` from @naos-ui/core",
            "state",
        ),
        (
            "if (true) { var CardElement = 1; }\nexport function Card() { return <p>x</p>; }",
            "`CardElement` is the name of the generated element class",
            "CardElement",
        ),
        (
            "import * as core from \"@naos-ui/core\";\nconst shared = core.state(0);\nexport function Card() { return <p>x</p>; }",
            "`core` from @naos-ui/core only works inside the component function",
            "core",
        ),
        (
            "import { state } from \"@naos-ui/core\";\nfunction f(flag: boolean) { if (flag) { const state = 1; } return state; }\nexport function Card() { return <p>x</p>; }",
            "`state` from @naos-ui/core only works inside the component function",
            "state",
        ),
        (
            "export const options = [\"small\"];\nexport function Card() { return <p>x</p>; }",
            "`export const options` is reserved for component options",
            "options = [\"small\"]",
        ),
        (
            "export function Card() { return <p>x</p>; }\nexport default function helper() {}",
            "The default export of a .wc.tsx module is the compiled `Card` element",
            "export default function helper() {}",
        ),
        (
            "export const options = { styles: [] }, extra = 1;\nexport function Card() { return <p>x</p>; }",
            "Declare component `options` in its own `export const` statement.",
            "extra = 1",
        ),
    ];
    for (source, message, spanned) in cases {
        let (code, actual_message, actual_span) = transform_err(source, "card.wc.tsx");
        let expected_code = if message.contains("options") {
            "NAOS_UNSUPPORTED_COMPONENT_OPTIONS"
        } else {
            "NAOS_UNSUPPORTED_SYNTAX"
        };
        assert_eq!(code, expected_code, "{source}");
        assert!(
            actual_message.contains(message),
            "{source}: {actual_message}"
        );
        assert_eq!(actual_span.as_deref(), Some(spanned), "{source}");
    }
}

#[test]
fn module_code_statements_should_not_run_into_each_other() {
    // `const a = 1` ended by ASI before the component; kept back to back it
    // would otherwise parse as `1(console.log)(a)`.
    let source = "const a = 1\nexport function Card() { return <p>{a}</p>; }\n(console.log)(a)\n";
    let code = transform_ok(source, "card.wc.tsx");
    assert!(code.contains("const a = 1;\n(console.log)(a);"), "{code}");
}

#[test]
fn a_missing_component_should_win_over_module_code_diagnostics() {
    let source = "const Card = () => <p>x</p>;\nexport default Card;";
    let (code, _, _) = transform_err(source, "card.wc.tsx");
    assert_eq!(code, "NAOS_COMPONENT_NOT_FOUND");
}

#[test]
fn module_code_may_use_types_shadowed_names_and_clx() {
    // Type positions are erased and nested scopes shadow the component and
    // class names, so none of these clash; core's `clx` works in module code.
    let source = r#"
        import { clx as cx, state } from "@naos-ui/core";

        type Card = { title: string };
        const describe = (state: string) => state.toUpperCase();
        export default interface Props { label?: string }
        const BASE = cx("card", { on: true });
        function format(c: Card, CardElement?: HTMLElement) { return c.title; }
        function identity<Card>(value: Card): Card { return value; }
        function trim(Card: string) { return Card.trim(); }
        function label(flag: boolean) {
          if (flag) {
            const state = "on";
            return state;
          }
          for (const state of ["a"]) void state;
          try { return hoisted(); } catch (state) { return String(state); }
          function hoisted() { return state; var state = "late"; }
        }
        class Helper implements Card { title = "hi"; }
        const Box = class Card { static make() { return new Card(); } };
        function late(o: { a?: number; state?: number }) {
          if (o) {
            var { a = (() => { const x = 1; return x; })(), state } = o;
          }
          return [a, state, Box.make()];
        }
        export { type Card as CardShape, label };

        export function Card({ label = BASE }: Props = {}) {
          const open = state(false);
          return <p class={cx(BASE, label)}>{format({ title: trim(label) })}{identity(1)}{describe(String(open()))}{label(true)}{new Helper().title}{String(late({}))}</p>;
        }
    "#;
    let code = transform_ok(source, "card.wc.tsx");
    let clx = code
        .find("const cx = __naosClx;")
        .expect("module-scope clx binding");
    assert!(clx < code.find("const BASE").expect("BASE"), "{code}");
    assert!(!code.contains("interface Props"), "{code}");
}
