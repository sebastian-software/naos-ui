//! Which list row listeners move to one listener on the list container (#224).

use crate::{PackageContext, transform_component_module};

fn transform_row(row: &str) -> String {
    let source = format!(
        r#"
            import {{ For, on, state }} from "@naos-ui/core";
            import {{ Child }} from "./child.wc.tsx";

            export function Rows() {{
              const rows = state<any[]>([]);
              return <ul><For each={{rows()}}>{{(row) => ({row})}}</For></ul>;
            }}
        "#
    );
    let package = PackageContext {
        name: "@naos-ui/test".to_owned(),
        version: Some("1.0.0".to_owned()),
        tag_prefix: "x".to_owned(),
    };
    transform_component_module(&source, "rows.wc.tsx", &package)
        .expect("rows should compile")
        .code
}

#[test]
fn bubbling_row_events_should_share_one_container_listener() {
    let code = transform_row(
        r"<li key={row.id}>
            <button onClick={() => row.open()}>a</button>
            <button onClick={(event) => row.close(event)}>b</button>
            <input onInput={() => row.edit()} />
          </li>",
    );
    assert_eq!(
        code.matches("__naosDelegateRows(this.#").count(),
        2,
        "{code}"
    );
    assert!(code.contains("[__naosRow] = "), "{code}");
    // Nothing is left to release per row, so clearing the list is one step.
    assert!(!code.contains("__naosListen("), "{code}");
    assert!(!code.contains(" l0: null"), "{code}");
}

#[test]
fn row_listeners_the_container_could_change_should_stay_on_the_element() {
    for row in [
        // Events that do not bubble, are frequent, or can delay scrolling.
        "<li key={row.id} onFocus={() => row.open()} />",
        "<li key={row.id} onBlur={() => row.open()} />",
        "<li key={row.id} onMouseEnter={() => row.open()} />",
        "<li key={row.id} onScroll={() => row.open()} />",
        "<li key={row.id} onPointerMove={() => row.open()} />",
        "<li key={row.id} onWheel={() => row.open()} />",
        // Custom events can come from a child that is being removed.
        "<li key={row.id} onRowSelect={() => row.open()} />",
        "<li key={row.id} onChange={() => row.open()}><Child /></li>",
        "<li key={row.id} onChange={() => row.open()}><x-field /></li>",
        // Listener options, and handlers that may read their abort signal.
        "<li key={row.id} onClick={on(() => row.open(), { capture: true })} />",
        "<li key={row.id} onClick={on(() => row.open(), { once: true })} />",
        "<li key={row.id} onClick={(event, signal) => row.open(signal)} />",
        "<li key={row.id} onClick={row.open} />",
        // Other listeners on the same element.
        "<li key={row.id} ref={(node) => row.bind(node)} onClick={() => row.open()} />",
        "<li key={row.id} {...row.rest} onClick={() => row.open()} />",
        "<Child key={row.id} onClick={() => row.open()} />",
        "<x-row key={row.id} onClick={() => row.open()} />",
    ] {
        let code = transform_row(row);
        assert!(!code.contains("__naosDelegateRows"), "{row}\n{code}");
        assert!(code.contains("Record.l0 = __naosListen("), "{row}\n{code}");
    }
}

#[test]
fn a_child_component_should_keep_only_the_listeners_around_it() {
    let code = transform_row(
        "<li key={row.id}><p onClick={() => row.a()}><Child /></p><p onClick={() => row.b()} /></li>",
    );
    assert_eq!(
        code.matches("__naosDelegateRows(this.#").count(),
        1,
        "{code}"
    );
    assert_eq!(
        code.matches("Record.l0 = __naosListen(").count(),
        1,
        "{code}"
    );
}
