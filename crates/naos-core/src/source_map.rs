//! Line-level source maps for generated component modules.
//!
//! Each generated line maps to the authored line whose trimmed text it
//! contains (the longest one when several match), or to the component
//! function when none does.

use std::collections::HashMap;

use aho_corasick::AhoCorasick;

use crate::model::SourceMap;

pub(crate) fn source_map_for_transform(source: &str, filename: &str, code: &str) -> SourceMap {
    SourceMap {
        file: filename.to_owned(),
        mappings: source_map_line_mappings(source, code),
        names: Vec::new(),
        sources: vec![filename.to_owned()],
        sources_content: vec![source.to_owned()],
        version: 3,
    }
}

#[derive(Debug)]
struct SourceMapAnchor<'a> {
    column: usize,
    line: usize,
    text: &'a str,
}

/// A matched anchor in one generated line.
#[derive(Clone, Copy)]
struct AnchorMatch {
    anchor: usize,
    byte_column: usize,
}

fn source_map_line_mappings(source: &str, code: &str) -> String {
    let anchors = source
        .lines()
        .enumerate()
        .filter_map(|(line, source_line)| {
            let text = source_line.trim();
            if text.len() < 4 || matches!(text, "return (" | "})" | "};") {
                return None;
            }
            let byte_column = source_line.find(text)?;
            Some(SourceMapAnchor {
                column: utf16_column(source_line, byte_column),
                line,
                text,
            })
        })
        .collect::<Vec<_>>();
    let fallback = anchors
        .iter()
        .position(|anchor| {
            anchor.text.contains("export function ") || anchor.text.starts_with("function ")
        })
        .or_else(|| (!anchors.is_empty()).then_some(0));
    let Some(fallback) = fallback else {
        return std::iter::repeat_n("", code.lines().count().max(1))
            .collect::<Vec<_>>()
            .join(";");
    };
    let matcher = AnchorMatcher::new(&anchors);

    let mut previous_source = 0_i64;
    let mut previous_line = 0_i64;
    let mut previous_column = 0_i64;
    code.lines()
        .map(|generated_line| {
            let matched = matcher.best_match(generated_line).unwrap_or(AnchorMatch {
                anchor: fallback,
                byte_column: 0,
            });
            let anchor = &anchors[matched.anchor];
            let generated_column = utf16_column(generated_line, matched.byte_column) as i64;
            let source_index = 0_i64;
            let original_line = anchor.line as i64;
            let original_column = anchor.column as i64;
            let segment = [
                generated_column,
                source_index - previous_source,
                original_line - previous_line,
                original_column - previous_column,
            ]
            .into_iter()
            .map(encode_vlq)
            .collect::<String>();
            previous_source = source_index;
            previous_line = original_line;
            previous_column = original_column;
            segment
        })
        .collect::<Vec<_>>()
        .join(";")
}

/// Finds the anchors in a generated line with one automaton over all of them,
/// so a line is scanned once instead of once per authored line (#318).
///
/// The result is the longest matching anchor, the later authored line on a
/// tie, at its first occurrence in the line.
struct AnchorMatcher<'a> {
    automaton: Option<AhoCorasick>,
    /// The anchor index of each automaton pattern.
    pattern_anchors: Vec<usize>,
    anchors: &'a [SourceMapAnchor<'a>],
}

impl<'a> AnchorMatcher<'a> {
    fn new(anchors: &'a [SourceMapAnchor<'a>]) -> Self {
        // Repeated authored lines share one pattern; the later line wins a
        // tie, so the pattern maps to the last anchor with that text.
        let mut last_anchor_by_text = HashMap::<&str, usize>::new();
        for (index, anchor) in anchors.iter().enumerate() {
            last_anchor_by_text.insert(anchor.text, index);
        }
        let mut pattern_anchors = last_anchor_by_text.into_values().collect::<Vec<_>>();
        pattern_anchors.sort_unstable();
        let automaton = AhoCorasick::new(pattern_anchors.iter().map(|&index| anchors[index].text));
        Self {
            // Building only fails past the automaton's size limits; lines then
            // map to the fallback anchor.
            automaton: automaton.ok(),
            pattern_anchors,
            anchors,
        }
    }

    fn best_match(&self, generated_line: &str) -> Option<AnchorMatch> {
        let automaton = self.automaton.as_ref()?;
        let mut best: Option<AnchorMatch> = None;
        // Overlapping matches arrive by end offset, so the first match of a
        // pattern is its leftmost occurrence.
        for found in automaton.find_overlapping_iter(generated_line) {
            let anchor = self.pattern_anchors[found.pattern().as_usize()];
            let better = best.is_none_or(|current| {
                let length = self.anchors[anchor].text.len();
                let current_length = self.anchors[current.anchor].text.len();
                (length, anchor) > (current_length, current.anchor)
            });
            if better {
                best = Some(AnchorMatch {
                    anchor,
                    byte_column: found.start(),
                });
            }
        }
        best
    }
}

fn utf16_column(line: &str, byte_column: usize) -> usize {
    line[..byte_column].encode_utf16().count()
}

fn encode_vlq(value: i64) -> String {
    const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut encoded = String::new();
    let mut remaining = if value < 0 {
        ((-value) as u64) << 1 | 1
    } else {
        (value as u64) << 1
    };
    loop {
        let mut digit = (remaining & 31) as usize;
        remaining >>= 5;
        if remaining > 0 {
            digit |= 32;
        }
        encoded.push(BASE64[digit] as char);
        if remaining == 0 {
            break;
        }
    }
    encoded
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::time::{Duration, Instant};

    use super::{encode_vlq, source_map_line_mappings, utf16_column};

    /// The per-anchor search this module replaced, kept to pin the mapping
    /// output: the automaton must choose the same anchor and column.
    fn reference_line_mappings(source: &str, code: &str) -> String {
        let anchors = source
            .lines()
            .enumerate()
            .filter_map(|(line, source_line)| {
                let text = source_line.trim();
                if text.len() < 4 || matches!(text, "return (" | "})" | "};") {
                    return None;
                }
                let byte_column = source_line.find(text)?;
                Some((utf16_column(source_line, byte_column), line, text))
            })
            .collect::<Vec<_>>();
        let fallback = anchors
            .iter()
            .find(|(_, _, text)| text.contains("export function ") || text.starts_with("function "))
            .or_else(|| anchors.first());
        let Some(fallback) = fallback else {
            return std::iter::repeat_n("", code.lines().count().max(1))
                .collect::<Vec<_>>()
                .join(";");
        };
        let mut previous_line = 0_i64;
        let mut previous_column = 0_i64;
        code.lines()
            .map(|generated_line| {
                let matched = anchors
                    .iter()
                    .filter_map(|anchor| {
                        generated_line.find(anchor.2).map(|column| (anchor, column))
                    })
                    .max_by_key(|(anchor, _)| anchor.2.len());
                let ((column, line, _), byte_column) = matched.unwrap_or((fallback, 0));
                let segment = [
                    utf16_column(generated_line, byte_column) as i64,
                    0,
                    *line as i64 - previous_line,
                    *column as i64 - previous_column,
                ]
                .into_iter()
                .map(encode_vlq)
                .collect::<String>();
                previous_line = *line as i64;
                previous_column = *column as i64;
                segment
            })
            .collect::<Vec<_>>()
            .join(";")
    }

    #[test]
    fn source_map_mappings_should_track_authored_lines() {
        let source =
            "export function Probe() {\n  effect(() => {\n    throw new Error(\"boom\");\n  });\n}";
        let code = "class ProbeElement {\n  run() {\n    throw new Error(\"boom\");\n  }\n}";
        let mappings = source_map_line_mappings(source, code);

        assert_eq!(mappings.split(';').count(), code.lines().count());
        assert_ne!(
            mappings,
            std::iter::repeat_n("AAAA", code.lines().count())
                .collect::<Vec<_>>()
                .join(";")
        );
        assert!(mappings.split(';').collect::<BTreeSet<_>>().len() > 1);
    }

    #[test]
    fn source_map_mappings_should_match_the_per_anchor_search() {
        let cases = [
            // Overlapping anchors: the longest wins, at its first occurrence.
            (
                "export function Probe() {\n  const label = \"a\";\n  const label = \"ab\";\n  label = \"a\";\n}",
                "x; const label = \"ab\"; const label = \"ab\";\nlabel = \"a\"; const label = \"a\";\nnothing here\n  label = \"a\";",
            ),
            // Equal-length anchors: the later authored line wins.
            (
                "function Probe() {\n  alpha();\n  bravo();\n  alpha();\n}",
                "bravo(); alpha();\nalpha();\nbravo();",
            ),
            // Non-ASCII text before the match moves the UTF-16 column.
            (
                "export function Probe() {\n  return <p>héllo wörld</p>\n}",
                "  const t = \"✓\"; p.textContent = \"héllo wörld\";\n<p>héllo wörld</p>",
            ),
            // No anchors at all.
            ("a\nb\n", "x\ny"),
        ];
        for (source, code) in cases {
            assert_eq!(
                source_map_line_mappings(source, code),
                reference_line_mappings(source, code),
                "source: {source:?}\ncode: {code:?}"
            );
        }
    }

    #[test]
    fn source_map_mappings_should_match_the_per_anchor_search_for_components() {
        let fixtures = [
            (
                "composition-toggle-list.wc.tsx",
                include_str!(
                    "../tests/fixtures/conformance/accepted/composition-toggle-list.wc.tsx"
                ),
            ),
            (
                "dependency-ast-edge-cases.wc.tsx",
                include_str!(
                    "../tests/fixtures/conformance/accepted/dependency-ast-edge-cases.wc.tsx"
                ),
            ),
            (
                "styled-slots.wc.tsx",
                include_str!("../tests/fixtures/conformance/accepted/styled-slots.wc.tsx"),
            ),
            (
                "typed-props.wc.tsx",
                include_str!("../tests/fixtures/conformance/accepted/typed-props.wc.tsx"),
            ),
            (
                "virtual-listbox.wc.tsx",
                include_str!("../tests/fixtures/conformance/accepted/virtual-listbox.wc.tsx"),
            ),
        ];
        let package = crate::model::PackageContext {
            name: "@naos-ui/test".to_owned(),
            version: Some("1.0.0".to_owned()),
            tag_prefix: "x".to_owned(),
        };
        for (filename, source) in fixtures {
            let result = crate::transform_component_module(source, filename, &package)
                .unwrap_or_else(|error| panic!("{filename} should compile: {error}"));
            assert_eq!(
                source_map_line_mappings(source, &result.code),
                reference_line_mappings(source, &result.code),
                "{filename}"
            );
        }
    }

    /// Regression test for #318: the per-anchor search took minutes here.
    #[test]
    fn source_map_mappings_should_scale_linearly() {
        let lines = 8_000;
        let source = (0..lines)
            .map(|index| format!("        <li data-row=\"{index}\"><span>item {index}</span></li>"))
            .collect::<Vec<_>>()
            .join("\n");
        // Every fourth generated line carries an authored line, so the scan
        // both matches and falls back.
        let code = (0..lines * 4)
            .map(|index| match index % 4 {
                0 => format!(
                    "    html += `<li data-row=\"{0}\"><span>item {0}</span></li>`;",
                    index / 4
                ),
                _ => format!(
                    "    node{index}.setAttribute(\"data-row\", \"{}\");",
                    index / 4
                ),
            })
            .collect::<Vec<_>>()
            .join("\n");

        let started = Instant::now();
        let mappings = source_map_line_mappings(&source, &code);
        let elapsed = started.elapsed();

        assert_eq!(mappings.split(';').count(), lines * 4);
        // Generous for a debug build on a loaded machine: the linear scan
        // takes milliseconds, the per-anchor search 32,000 × 8,000 searches.
        assert!(
            elapsed < Duration::from_secs(10),
            "source map took {elapsed:?} for {lines} authored lines"
        );
    }

    #[test]
    fn source_map_vlq_should_encode_signed_deltas() {
        assert_eq!(encode_vlq(0), "A");
        assert_eq!(encode_vlq(1), "C");
        assert_eq!(encode_vlq(-1), "D");
        assert_eq!(encode_vlq(16), "gB");
    }
}
