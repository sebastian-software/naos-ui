//! Regression tests for `<Show>`, `<Switch>` and lists: inactive branches,
//! control flow inside list rows, and control flow inside SVG.

use crate::{PackageContext, render_declarative_shadow_dom_module, transform_component_module};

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

fn transform_error(source: &str) -> String {
    transform_component_module(source, "doc.wc.tsx", &package())
        .err()
        .map(|error| error.to_string())
        .unwrap_or_default()
}

fn render(source: &str, props: Option<&str>) -> String {
    match render_declarative_shadow_dom_module(source, "doc.wc.tsx", &package(), props) {
        Ok(result) => result.template_html,
        Err(error) => panic!("DSD render failed: {error}"),
    }
}

/// The generated `#update` method body.
fn update_method(code: &str) -> &str {
    let start = code
        .find("  #update(dirty")
        .expect("generated #update method");
    let end = code[start..]
        .find("\n  }\n")
        .map_or(code.len(), |end| start + end);
    &code[start..end]
}

#[test]
fn show_should_evaluate_branch_bindings_only_while_the_branch_is_active() {
    let source = r#"
        import { Show, state } from "@naos-ui/core";
        export function Doc() {
          const user = state<{ name: string } | null>(null);
          const guest = state("anon");
          return (
            <div>
              <Show when={user()} fallback={<i>{guest()}</i>}>
                <b title={user().name}>{user().name}</b>
              </Show>
            </div>
          );
        }
    "#;
    let code = transform(source);
    let update = update_method(&code);
    // The condition is stored before the branches read it.
    let condition = update
        .find("this.#node1Active = Boolean(this.#s0);")
        .unwrap_or_else(|| panic!("{update}"));
    let content = update
        .find("if (this.#node1Active) {")
        .unwrap_or_else(|| panic!("{update}"));
    assert!(condition < content, "{update}");
    for binding in ["__naosChildText(this.#s0.name)", "this.#s0.name;"] {
        let position = update.find(binding).unwrap_or_else(|| panic!("{update}"));
        assert!(position > content, "{binding}: {update}");
    }
    // The fallback is guarded the other way round and also reruns when the
    // condition changes (`user` = bit 1, `guest` = bit 2 => mask 3).
    assert!(update.contains("if (!this.#node1Active) {"), "{update}");
    assert!(update.contains("if (dirty & 3) {"), "{update}");
    assert!(code.contains("  #node1Active = false;"), "{code}");
}

#[test]
fn nested_show_branches_should_combine_their_guards() {
    let source = r#"
        import { Show, state } from "@naos-ui/core";
        export function Doc() {
          const user = state<{ address: { city: string } | null } | null>(null);
          return (
            <div>
              <Show when={user()}>
                <Show when={user().address}>
                  <span>{user().address.city}</span>
                </Show>
              </Show>
            </div>
          );
        }
    "#;
    let update = transform(source);
    let update = update_method(&update);
    assert!(
        update.contains(
            "if (this.#node1Active) {\n        this.#node2Active = Boolean(this.#s0.address);"
        ),
        "{update}"
    );
    assert!(
        update.contains("if (this.#node1Active && this.#node2Active) {"),
        "{update}"
    );
}

#[test]
fn switch_should_stop_at_the_first_match_and_guard_other_branches() {
    let source = r#"
        import { Match, Switch, state } from "@naos-ui/core";
        export function Doc() {
          const item = state<{ kind: string } | null>(null);
          return (
            <div>
              <Switch>
                <Match when={item() === null}>none</Match>
                <Match when={item().kind === "a"}><b>{item().kind}</b></Match>
                <Match>other</Match>
              </Switch>
            </div>
          );
        }
    "#;
    let code = transform(source);
    let update = update_method(&code);
    assert!(
        update.contains("if (Boolean(this.#s0 === null)) node1Selected = 0;"),
        "{update}"
    );
    assert!(
        update.contains("else if (Boolean(this.#s0.kind === \"a\")) node1Selected = 1;"),
        "{update}"
    );
    assert!(update.contains("else node1Selected = 2;"), "{update}");
    let guard = update
        .find("if (this.#node1Selected === 1) {")
        .unwrap_or_else(|| panic!("{update}"));
    assert!(
        update
            .find("__naosChildText(this.#s0.kind)")
            .is_some_and(|binding| binding > guard),
        "{update}"
    );
}

const ROW_CONTROL_FLOW: &str = r#"
    import { For, Match, Show, Switch, state } from "@naos-ui/core";
    export function Doc() {
      const rows = state([{ id: 1, ok: true, user: null as { name: string } | null }]);
      return (
        <ul>
          <For each={rows()}>{(row) => (
            <li key={row.id}>
              <Show when={row.ok} fallback="no">yes</Show>
              <Show when={row.user} fallback={<i>{row.id}</i>}><b title={row.user.name}>{row.user.name}</b></Show>
              <Switch>
                <Match when={row.user === null}>anon</Match>
                <Match when={row.user.name === "a"}>{row.user.name}</Match>
              </Switch>
            </li>
          )}</For>
        </ul>
      );
    }
"#;

#[test]
fn show_and_switch_inside_list_rows_should_compile_to_control_flow() {
    let code = transform(ROW_CONTROL_FLOW);
    assert!(!code.contains("x-show"), "{code}");
    assert!(!code.contains("x-switch"), "{code}");
    assert!(!code.contains("x-match"), "{code}");
    assert!(!code.contains("\"fallback\""), "{code}");
    assert!(
        code.contains(r#"setAttribute("data-naos-control", "show");"#),
        "{code}"
    );
    assert!(
        code.contains(r#"setAttribute("data-naos-control", "switch");"#),
        "{code}"
    );
    assert!(code.contains("Boolean(row.ok)"), "{code}");
    // Guarded row bindings: the content branch reads `row.user.name` only
    // while `row.user` is truthy, the second <Match> only when it was chosen.
    assert!(
        code.contains("if (node1Record.for1Node6Active) {"),
        "{code}"
    );
    assert!(
        code.contains("if (Boolean(row.user === null)) node1Record.for1Node13Selected = 0; else if (Boolean(row.user.name === \"a\")) node1Record.for1Node13Selected = 1;"),
        "{code}"
    );
    assert!(
        code.contains("if (node1Record.for1Node13Selected === 1) {"),
        "{code}"
    );
    let guard = code
        .find("if (node1Record.for1Node6Active) {")
        .unwrap_or_default();
    let binding = code
        .find("__naosChildText(row.user.name)")
        .unwrap_or_default();
    assert!(guard < binding, "{code}");
}

#[test]
fn list_rows_should_reject_jsx_expressions_and_unsupported_control_flow() {
    for (markup, expected) in [
        (
            "<li key={row.id}>{row.ok && <b>bold</b>}</li>",
            "Conditional JSX",
        ),
        (
            "<li key={row.id}><Match when={row.ok}>x</Match></li>",
            "<Match> can only be used as a direct child of <Switch>",
        ),
        (
            "<li key={row.id}><For each={row.items}>{(item) => <i key={item}>{item}</i>}</For></li>",
            "Nested dynamic lists",
        ),
        (
            "<li key={row.id}><Foo /></li>",
            "<Foo> is not an imported Naos component",
        ),
    ] {
        let source = format!(
            r#"
            import {{ For, Match, state }} from "@naos-ui/core";
            export function Doc() {{
              const rows = state([{{ id: 1, ok: true, items: [1] }}]);
              return <ul><For each={{rows()}}>{{(row) => {markup}}}</For></ul>;
            }}
        "#
        );
        let error = transform_error(&source);
        assert!(error.contains(expected), "{markup}: {error}");
    }
}

#[test]
fn unresolved_pascal_case_tags_should_be_rejected() {
    let source = r#"
        import { Icon } from "./icon";
        export function Doc() {
          return <div><Icon /></div>;
        }
    "#;
    let error = transform_error(source);
    assert!(
        error.contains("<Icon> is not an imported Naos component"),
        "{error}"
    );
    let error = render_declarative_shadow_dom_module(source, "doc.wc.tsx", &package(), None)
        .err()
        .map(|error| error.to_string())
        .unwrap_or_default();
    assert!(
        error.contains("<Icon> is not an imported Naos component"),
        "{error}"
    );

    // An imported component still maps to its custom element.
    let source = r#"
        import { Icon as Glyph } from "./icon.wc";
        export function Doc() {
          return <div><Glyph /></div>;
        }
    "#;
    assert!(transform(source).contains(r#"document.createElement("x-icon")"#));
}

const SVG_CONTROL_FLOW: &str = r#"
    import { Match, Show, Switch, state } from "@naos-ui/core";
    export function Doc({ on = true, label = "" }: { on?: boolean; label?: string } = {}) {
      const pts = state([{ id: 1, x: 2 }, { id: 2, x: 5 }]);
      return (
        <svg viewBox="0 0 10 10">
          <Show when={on}><rect width="1" height="1" /></Show>
          {pts().map((p) => <line key={p.id} x1={p.x} y1="0" x2="1" y2="1" />)}
          <Switch><Match when={on}><circle r="1" /></Match><Match><g /></Match></Switch>
          <text x="1" y="5">A<Show when={on}><tspan>{label}</tspan></Show></text>
          <style>{label}</style>
        </svg>
      );
    }
"#;

#[test]
fn control_flow_inside_svg_should_use_svg_containers_on_the_client() {
    let code = transform(SVG_CONTROL_FLOW);
    assert!(
        !code.contains(r#"document.createElement("span")"#),
        "{code}"
    );
    assert!(
        code.contains(
            r#"const node1 = document.createElementNS("http://www.w3.org/2000/svg", "g");"#
        ),
        "{code}"
    );
    assert!(
        code.contains(r#"node1.setAttribute("data-naos-control", "show");"#),
        "{code}"
    );
    // The list container is a <g> too; its rows are SVG elements.
    assert!(
        code.contains(r#"node3.setAttribute("data-naos-control", "for");"#),
        "{code}"
    );
    assert!(
        code.contains(
            r#"const node3 = document.createElementNS("http://www.w3.org/2000/svg", "g");"#
        ),
        "{code}"
    );
    assert!(
        code.contains(r#"document.createElementNS("http://www.w3.org/2000/svg", "line")"#),
        "{code}"
    );
    // Inside <text>, the containers are <tspan>s.
    assert!(
        code.contains(r#"document.createElementNS("http://www.w3.org/2000/svg", "tspan");"#),
        "{code}"
    );
    // SVG has no `hidden`; branches toggle `display` only.
    assert!(
        code.contains(r#"if ((this.#node1Content.style.display === "none") !== (!this.#node1Active)) this.#node1Content.style.display = (!this.#node1Active) ? "none" : "";"#),
        "{code}"
    );
}

#[test]
fn control_flow_inside_svg_should_prerender_svg_containers() {
    let html = render(SVG_CONTROL_FLOW, Some(r#"{"on":false,"label":"<b>x</b>"}"#));
    assert!(!html.contains("<span"), "{html}");
    assert!(
        html.contains(
            r#"<g data-naos-control="show"><g data-naos-node="node1Content" style="display: none"><rect"#
        ),
        "{html}"
    );
    assert!(
        html.contains(r#"<g data-naos-node="node1Fallback"></g></g>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<g data-naos-control="for" data-naos-node="node3"></g>"#),
        "{html}"
    );
    assert!(
        html.contains(
            r#"<g data-naos-control="switch"><g data-naos-node="node4Match0" style="display: none">"#
        ),
        "{html}"
    );
    assert!(
        html.contains(r#"<tspan data-naos-control="show""#),
        "{html}"
    );
    // The SVG stays intact: the <style> after the control flow is still SVG
    // content, so its text is escaped.
    assert!(
        html.contains("&lt;b&gt;x&lt;/b&gt;</style></svg>"),
        "{html}"
    );
}

#[test]
fn html_breakouts_inside_svg_control_flow_should_still_be_rejected() {
    for markup in [
        "<svg><Show when={true}><g /></Show><select><desc><style>{label}</style></desc></select></svg>",
        "<svg><Show when={true}><div /></Show></svg>",
        "<svg><Switch><Match when={true}><p>{label}</p></Match></Switch></svg>",
    ] {
        let source = format!(
            r#"
            import {{ Match, Show, Switch }} from "@naos-ui/core";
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
            error.contains("cannot be prerendered inside <svg>"),
            "{markup}: {error}"
        );
    }
}

#[test]
fn row_show_conditions_with_keyed_selectors_should_patch_the_list() {
    let source = r#"
        import { For, Show, state } from "@naos-ui/core";
        export function Doc() {
          const rows = state([{ id: 1, label: "a" }]);
          const selected = state(0);
          const isSelected = (id: number) => selected() === id;
          return (
            <ul>
              <For each={rows()}>{(row) => (
                <li key={row.id} class={isSelected(row.id) ? "on" : ""}>
                  <Show when={isSelected(row.id)}>{row.label}</Show>
                </li>
              )}</For>
            </ul>
          );
        }
    "#;
    let code = transform(source);
    let update = update_method(&code);
    // The list reruns when the selection changes (`rows` = bit 1, `selected` = bit 2 => mask 3),
    // so the guarded label is written once its branch becomes active.
    assert!(update.contains("if (dirty & 3)"), "{update}");
}

#[test]
fn keyed_row_bindings_should_check_the_branches_around_their_list() {
    let source = r#"
        import { For, Show, state } from "@naos-ui/core";
        export function Doc() {
          const user = state<{ on: string; items: { id: number }[] } | null>(null);
          const selected = state(0);
          const isSelected = (id: number) => selected() === id;
          return (
            <div>
              <Show when={user()}>
                <ul>
                  <For each={user().items}>{(item) => (
                    <li key={item.id} class={isSelected(item.id) ? user().on : ""}>{item.id}</li>
                  )}</For>
                </ul>
              </Show>
            </div>
          );
        }
    "#;
    let code = transform(source);
    // List-level keyed selector registration passes the enclosing `<Show>` guard
    // as its `active` predicate so hidden lists skip selector updates.
    assert!(
        code.contains("__naosRegisterKeyedList(kernel, \"isSelected\", () => this.#node3Records, (r) => this.#node3Keyed0(r), undefined, () => (this.#node1Active));"),
        "{code}"
    );
    assert!(code.contains("this.#s0.on"), "{code}");
}

#[test]
fn row_refs_inside_a_branch_should_be_released_while_it_is_inactive() {
    let source = r#"
        import { For, Show, state } from "@naos-ui/core";
        export function Doc() {
          const rows = state([{ id: 1, user: null as { bind: (element: Element) => void } | null }]);
          return (
            <ul>
              <For each={rows()}>{(row) => (
                <li key={row.id}>
                  <Show when={row.user}><span ref={row.user.bind}>x</span></Show>
                </li>
              )}</For>
            </ul>
          );
        }
    "#;
    let code = transform(source);
    assert!(
        code.contains("Ref((node1Record.for1Node1Active) ? (row.user.bind) : null);"),
        "{code}"
    );
}
