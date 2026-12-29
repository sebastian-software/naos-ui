//! #452: the prerender marks the nodes and texts the client reads after
//! mount, and only those, so hydration finds every field it looks up while
//! static nodes carry no markers.

use std::collections::BTreeSet;
use std::path::Path;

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

/// The values between `prefix` and `suffix` in `text`.
fn delimited(text: &str, prefix: &str, suffix: &str) -> BTreeSet<String> {
    let mut values = BTreeSet::new();
    let mut rest = text;
    while let Some(position) = rest.find(prefix) {
        let after = &rest[position + prefix.len()..];
        let end = after.find(suffix).unwrap_or(after.len());
        values.insert(after[..end].to_owned());
        rest = &after[end..];
    }
    values
}

struct Lookups {
    nodes: BTreeSet<String>,
    texts: BTreeSet<String>,
}

/// The fields `hydrate()` fills, each with its marker, or with `>` and the
/// field of its parent for the only text of an element.
pub(super) fn hydrated_fields(code: &str) -> Vec<(String, String)> {
    let Some((before, after)) = code.split_once("] = __naosHydrationNodes(__naosInstance.root, \"")
    else {
        return Vec::new();
    };
    let fields = before.rsplit('[').next().unwrap_or_default();
    let names = after.split('"').next().unwrap_or_default();
    let fields: Vec<&str> = fields.split(", ").collect();
    let names: Vec<&str> = names.split(' ').collect();
    assert_eq!(fields.len(), names.len(), "{code}");
    fields
        .iter()
        .zip(&names)
        .map(|(field, name)| {
            let marker = if let Some(index) = name.strip_prefix('>') {
                let parent = index.parse::<usize>().map(|index| fields[index]);
                format!(
                    ">{}",
                    parent.unwrap_or_default().trim_start_matches("this.#")
                )
            } else if name.starts_with("text") {
                (*name).to_owned()
            } else {
                format!("node{name}")
            };
            (field.trim_start_matches("this.#").to_owned(), marker)
        })
        .collect()
}

/// Whether `hydrate()` fills `field` with the text child of the `parent` field.
pub(super) fn hydrates_child_text(code: &str, field: &str, parent: &str) -> bool {
    hydrated_fields(code).contains(&(field.to_owned(), format!(">{parent}")))
}

/// Whether `hydrate()` fills `field` from the marker of the same name.
pub(super) fn hydrates(code: &str, field: &str) -> bool {
    hydrated_fields(code)
        .iter()
        .any(|(name, marker)| name == field && marker == field)
}

fn lookups(code: &str) -> Lookups {
    let (texts, nodes) = hydrated_fields(code)
        .into_iter()
        .filter(|(_, marker)| !marker.starts_with('>'))
        .map(|(field, marker)| {
            assert_eq!(field, marker, "{code}");
            marker
        })
        .partition(|marker| marker.starts_with("text"));
    Lookups { nodes, texts }
}

/// Checks one component and returns whether it could be prerendered.
fn check_markers(name: &str, source: &str) -> bool {
    let Ok(dsd) = render_declarative_shadow_dom_module(source, name, &package(), None) else {
        return false;
    };
    let html = dsd.template_html;
    // #452: dynamic text uses comment boundaries with zero wrapper elements.
    assert!(
        !html.contains("data-naos-text="),
        "{name}: unexpected wrapper span/tspan marker in DSD\n{html}"
    );
    let node_markers = delimited(&html, "data-naos-node=\"", "\"");
    let text_markers = delimited(&html, "<!--naos:", "-->");

    let mut looked_up_nodes = BTreeSet::new();
    let mut looked_up_texts = BTreeSet::new();
    for backend in [DomBackend::Imperative, DomBackend::Template] {
        let Ok(result) =
            transform_component_module_with_dom_backend(source, name, &package(), backend)
        else {
            assert!(
                backend == DomBackend::Template,
                "{name}: imperative transform failed"
            );
            continue;
        };
        let found = lookups(&result.code);
        // Every lookup finds its marker in the prerendered markup.
        for node in &found.nodes {
            assert!(
                node_markers.contains(node),
                "{name} ({backend:?}): no data-naos-node=\"{node}\"\n{html}"
            );
        }
        for text in &found.texts {
            assert!(
                text_markers.contains(text),
                "{name} ({backend:?}): no <!--naos:{text}-->\n{html}"
            );
        }
        looked_up_nodes.extend(found.nodes);
        looked_up_texts.extend(found.texts);
    }
    // Every prerendered node and text marker is actually read by hydration.
    assert_eq!(node_markers, looked_up_nodes, "{name}\n{html}");
    assert_eq!(text_markers, looked_up_texts, "{name}\n{html}");
    true
}

#[test]
fn prerender_markers_should_match_hydration_lookups() {
    let sources = [
        r#"
            import { For, Show, Switch, Match, state } from "@naos-ui/core";
            export function Probe({ label = "Hi" }: { label?: string } = {}) {
              const on = state(false);
              const rows = state([{ id: 1, name: "a" }]);
              let input: HTMLInputElement | null = null;
              return (
                <section class="card">
                  <h2>Static</h2>
                  <p>Static row <b>bold</b> text</p>
                  <p title={label}>Hello {label}!</p>
                  <button onClick={() => on.set(!on())}>Toggle</button>
                  <input ref={input} />
                  <Show when={on()} fallback="off"><b>{label}</b></Show>
                  <Switch>
                    <Match when={on()}>on</Match>
                    <Match when={!on()}><i>{label}</i></Match>
                  </Switch>
                  <ul>{rows().map((row) => <li key={row.id}>{row.name}</li>)}</ul>
                  <div>{rows().map((row) => <i key={row.id}>{row.name}</i>)} tail</div>
                  <ol><For each={rows()} keepAlive>{(row) => <li key={row.id}>{row.name}</li>}</For></ol>
                  <div><For each={rows()} keepAlive={50}>{(row) => <span key={row.id}>{row.name}</span>}</For> tail</div>
                  <textarea>{label}</textarea>
                  <textarea>static</textarea>
                  <svg viewBox="0 0 1 1"><text>{label}</text><text>static</text></svg>
                  <slot />
                </section>
              );
            }
        "#,
        r#"
            import { state } from "@naos-ui/core";
            export function Panel() {
              const count = state(0);
              return (
                <section class="panel">
                  <h2>Status</h2>
                  <div class="row">Row</div>
                  <button data-count={count()} onClick={() => count.set(count() + 1)}>Count: {count()}</button>
                </section>
              );
            }
        "#,
    ];
    for (index, source) in sources.iter().enumerate() {
        assert!(check_markers(&format!("probe-{index}.wc.tsx"), source));
    }
}

/// Runs the same check over the repository's components: the conformance
/// fixtures, the primitives, the showcase and the examples.
#[test]
fn repository_components_should_prerender_the_markers_hydration_reads() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let directories = [
        "crates/naos-core/tests/fixtures/conformance/accepted",
        "crates/naos-core/tests/fixtures/conformance/dsd",
        "packages/primitives/src",
        "sites/showcase/src",
        "examples/counter/src",
        "examples/tasks/src",
    ];
    let mut checked = 0;
    for directory in directories {
        let Ok(entries) = std::fs::read_dir(root.join(directory)) else {
            panic!("missing {directory}");
        };
        let mut paths: Vec<_> = entries
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| path.to_string_lossy().ends_with(".wc.tsx"))
            .collect();
        paths.sort();
        for path in paths {
            let Ok(source) = std::fs::read_to_string(&path) else {
                panic!("unreadable {}", path.display());
            };
            let name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default();
            if check_markers(&name, &source) {
                checked += 1;
            }
        }
    }
    assert!(checked >= 50, "only {checked} components prerendered");
}
