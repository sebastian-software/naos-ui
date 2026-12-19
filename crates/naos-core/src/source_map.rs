//! Line-level source maps for generated component modules.
//!
//! Each generated line maps to the authored text it contains: an authored
//! line (trimmed), or a single-line JSX expression such as an event handler
//! or a text binding. The longest match wins. Authored text that occurs more
//! than once maps its generated copies to the occurrences in turn, since the
//! generator emits each phase (mount, update, listeners) in template order.
//! A generated line without a match maps to the component function.

use std::collections::HashMap;

use aho_corasick::AhoCorasick;
use oxc_allocator::Allocator;
use oxc_ast::ast::{JSXExpression, JSXExpressionContainer};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType};

use crate::model::SourceMap;

pub(crate) fn source_map_for_transform(source: &str, filename: &str, code: &str) -> SourceMap {
    SourceMap {
        file: filename.to_owned(),
        mappings: source_map_line_mappings(source, filename, code),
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

/// A matched pattern in one generated line.
#[derive(Clone, Copy)]
struct PatternMatch {
    pattern: usize,
    byte_column: usize,
}

/// One anchor per authored line worth matching, in source order.
fn line_anchors(source: &str) -> Vec<SourceMapAnchor<'_>> {
    source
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
        .collect()
}

/// Anchors for JSX expressions that fit on one line and are only part of it,
/// such as `onClick={() => count.set(count() + 1)}` or `{count()}`: the
/// generator copies them into lines that do not contain the whole authored
/// line (#370).
fn expression_anchors<'a>(source: &'a str, filename: &str) -> Vec<SourceMapAnchor<'a>> {
    let allocator = Allocator::default();
    let source_type = SourceType::from_path(filename).unwrap_or_else(|_| SourceType::tsx());
    let parsed = Parser::new(&allocator, source, source_type).parse();
    if !parsed.errors.is_empty() {
        return Vec::new();
    }
    let mut collector = ExpressionSpans::default();
    collector.visit_program(&parsed.program);

    let line_starts = std::iter::once(0)
        .chain(source.match_indices('\n').map(|(index, _)| index + 1))
        .collect::<Vec<_>>();
    collector
        .spans
        .into_iter()
        .filter_map(|(start, end)| {
            let raw = source.get(start..end)?;
            let text = raw.trim();
            // Locate the trimmed text, not the span: a span can start with a
            // line break.
            let start = start + (raw.len() - raw.trim_start().len());
            let line = line_starts.partition_point(|&line_start| line_start <= start) - 1;
            let line_start = line_starts[line];
            let line_text = source[line_start..].lines().next().unwrap_or_default();
            if text.len() < 4 || text.contains('\n') || text == line_text.trim() {
                return None;
            }
            let byte_column = start - line_start;
            Some(SourceMapAnchor {
                column: utf16_column(line_text, byte_column),
                line,
                text,
            })
        })
        .collect()
}

/// Byte spans of the expressions in JSX expression containers.
#[derive(Default)]
struct ExpressionSpans {
    spans: Vec<(usize, usize)>,
}

impl<'a> Visit<'a> for ExpressionSpans {
    fn visit_jsx_expression_container(&mut self, container: &JSXExpressionContainer<'a>) {
        let span = container.expression.span();
        // `{/* comment */}` holds no code.
        if !matches!(container.expression, JSXExpression::EmptyExpression(_))
            && span.start < span.end
        {
            self.spans.push((span.start as usize, span.end as usize));
        }
        walk::walk_jsx_expression_container(self, container);
    }
}

fn source_map_line_mappings(source: &str, filename: &str, code: &str) -> String {
    line_mappings_with(
        source,
        filename,
        code,
        |matcher: &AnchorMatcher<'_>, line: &str| matcher.best_match(line),
    )
}

fn line_mappings_with(
    source: &str,
    filename: &str,
    code: &str,
    find: impl Fn(&AnchorMatcher<'_>, &str) -> Option<PatternMatch>,
) -> String {
    let mut anchors = line_anchors(source);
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
    anchors.extend(expression_anchors(source, filename));
    mappings_for_anchors(&anchors, fallback, code, find)
}

/// Encodes one segment per generated line. `find` returns the best pattern
/// in a line; repeated authored text takes its occurrences in turn.
fn mappings_for_anchors(
    anchors: &[SourceMapAnchor<'_>],
    fallback: usize,
    code: &str,
    find: impl Fn(&AnchorMatcher<'_>, &str) -> Option<PatternMatch>,
) -> String {
    let matcher = AnchorMatcher::new(anchors);
    let mut next_occurrence = vec![0_usize; matcher.patterns.len()];
    let mut previous_source = 0_i64;
    let mut previous_line = 0_i64;
    let mut previous_column = 0_i64;
    code.lines()
        .map(|generated_line| {
            let (anchor, byte_column) = match find(&matcher, generated_line) {
                Some(found) => {
                    let occurrences = &matcher.patterns[found.pattern];
                    let next = &mut next_occurrence[found.pattern];
                    let anchor = occurrences[*next % occurrences.len()];
                    *next += 1;
                    (anchor, found.byte_column)
                }
                None => (fallback, 0),
            };
            let anchor = &anchors[anchor];
            let generated_column = utf16_column(generated_line, byte_column) as i64;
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
/// Anchors with the same text share one pattern. The result is the longest
/// matching pattern, the one occurring later in the source on a tie, at its
/// first occurrence in the line.
struct AnchorMatcher<'a> {
    automaton: Option<AhoCorasick>,
    /// The anchors of each pattern, in source order.
    patterns: Vec<Vec<usize>>,
    anchors: &'a [SourceMapAnchor<'a>],
}

impl<'a> AnchorMatcher<'a> {
    fn new(anchors: &'a [SourceMapAnchor<'a>]) -> Self {
        let mut pattern_by_text = HashMap::<&str, usize>::new();
        let mut patterns = Vec::<Vec<usize>>::new();
        for (index, anchor) in anchors.iter().enumerate() {
            let pattern = *pattern_by_text.entry(anchor.text).or_insert_with(|| {
                patterns.push(Vec::new());
                patterns.len() - 1
            });
            patterns[pattern].push(index);
        }
        for occurrences in &mut patterns {
            occurrences.sort_unstable_by_key(|&index| (anchors[index].line, anchors[index].column));
        }
        let automaton = AhoCorasick::new(
            patterns
                .iter()
                .map(|occurrences| anchors[occurrences[0]].text),
        );
        Self {
            // Building only fails past the automaton's size limits; lines then
            // map to the fallback anchor.
            automaton: automaton.ok(),
            patterns,
            anchors,
        }
    }

    /// Orders patterns by length, then by the source position of their last
    /// occurrence.
    fn rank(&self, pattern: usize) -> (usize, usize, usize) {
        let occurrences = &self.patterns[pattern];
        let last = &self.anchors[occurrences[occurrences.len() - 1]];
        (last.text.len(), last.line, last.column)
    }

    fn best_match(&self, generated_line: &str) -> Option<PatternMatch> {
        let automaton = self.automaton.as_ref()?;
        let mut best: Option<PatternMatch> = None;
        // Overlapping matches arrive by end offset, so the first match of a
        // pattern is its leftmost occurrence.
        for found in automaton.find_overlapping_iter(generated_line) {
            let pattern = found.pattern().as_usize();
            if best.is_none_or(|current| self.rank(pattern) > self.rank(current.pattern)) {
                best = Some(PatternMatch {
                    pattern,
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

    use super::{
        AnchorMatcher, PatternMatch, encode_vlq, line_mappings_with, source_map_line_mappings,
    };

    /// The per-pattern search the automaton replaced, kept to pin its choice
    /// of pattern and column.
    fn reference_line_mappings(source: &str, code: &str) -> String {
        line_mappings_with(source, "probe.wc.tsx", code, |matcher, line| {
            (0..matcher.patterns.len())
                .filter_map(|pattern| {
                    let text = matcher.anchors[matcher.patterns[pattern][0]].text;
                    line.find(text).map(|byte_column| PatternMatch {
                        pattern,
                        byte_column,
                    })
                })
                .max_by_key(|found| matcher.rank(found.pattern))
        })
    }

    fn mappings(source: &str, code: &str) -> String {
        source_map_line_mappings(source, "probe.wc.tsx", code)
    }

    /// Decodes the `(line, column)` each generated line maps to.
    fn decoded(mappings: &str) -> Vec<(i64, i64)> {
        const BASE64: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut line = 0;
        let mut column = 0;
        mappings
            .split(';')
            .map(|segment| {
                let mut values = Vec::new();
                let mut value = 0_i64;
                let mut shift = 0;
                for digit in segment.chars() {
                    let digit = BASE64.find(digit).unwrap_or_default() as i64;
                    value += (digit & 31) << shift;
                    shift += 5;
                    if digit & 32 == 0 {
                        values.push(if value & 1 == 1 {
                            -(value >> 1)
                        } else {
                            value >> 1
                        });
                        value = 0;
                        shift = 0;
                    }
                }
                line += values[2];
                column += values[3];
                (line, column)
            })
            .collect()
    }

    #[test]
    fn source_map_mappings_should_track_authored_lines() {
        let source =
            "export function Probe() {\n  effect(() => {\n    throw new Error(\"boom\");\n  });\n}";
        let code = "class ProbeElement {\n  run() {\n    throw new Error(\"boom\");\n  }\n}";
        let mappings = mappings(source, code);

        assert_eq!(mappings.split(';').count(), code.lines().count());
        assert_ne!(
            mappings,
            std::iter::repeat_n("AAAA", code.lines().count())
                .collect::<Vec<_>>()
                .join(";")
        );
        assert!(mappings.split(';').collect::<BTreeSet<_>>().len() > 1);
    }

    /// Regression test for #370: repeated lines map to their own authored
    /// line, and handlers and bindings to their JSX expression.
    #[test]
    fn source_map_mappings_should_map_repeated_lines_and_jsx_expressions() {
        let source = "export function Probe() {
  const count = state(0)
  effect(() => {
    console.log(count())
  })
  effect(() => {
    console.log(count())
  })
  return <button onClick={() => count.set(count() + 1)}>{count()}</button>
}";
        let code = "class ProbeElement {
  #effect0() {
    console.log(count());
  }
  #effect1() {
    console.log(count());
  }
  #listen() {
    ((() => count.set(count() + 1)))(event);
  }
  #update() {
    this.#text0.data = __naosChildText(count());
  }
}";
        let lines = decoded(&mappings(source, code));
        assert_eq!(lines[2], (3, 4), "first effect body");
        assert_eq!(lines[5], (6, 4), "second effect body");
        assert_eq!(lines[8], (8, 26), "handler");
        assert_eq!(lines[11], (8, 57), "text binding");
        // Unmatched lines still map to the component function.
        assert_eq!(lines[0], (0, 0));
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
            // JSX expressions next to whole lines.
            (
                "export function Probe() {\n  return <p title={label()}>{count() + 1}</p>\n}",
                "a(label()); b(count() + 1);\nreturn <p title={label()}>{count() + 1}</p>",
            ),
            // No anchors at all.
            ("a\nb\n", "x\ny"),
        ];
        for (source, code) in cases {
            assert_eq!(
                mappings(source, code),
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
                mappings(source, &result.code),
                reference_line_mappings(source, &result.code),
                "{filename}"
            );
        }
    }

    /// Regression test for #318: the per-anchor search took minutes here.
    #[test]
    fn source_map_mappings_should_scale_linearly() {
        let lines = 8_000;
        let source = std::iter::once("export function Probe() {\n  return (\n    <ul>".to_owned())
            .chain((0..lines).map(|index| {
                format!(
                    "        <li data-row=\"{index}\" title={{label({index})}}><span>item {index}</span></li>"
                )
            }))
            .chain(std::iter::once("    </ul>\n  )\n}".to_owned()))
            .collect::<Vec<_>>()
            .join("\n");
        // Every fourth generated line carries an authored line, so the scan
        // both matches and falls back.
        let code = (0..lines * 4)
            .map(|index| match index % 4 {
                0 => format!(
                    "    html += `<li data-row=\"{0}\" title={{label({0})}}><span>item {0}</span></li>`;",
                    index / 4
                ),
                1 => format!("    node{index}.title = label({});", index / 4),
                _ => format!(
                    "    node{index}.setAttribute(\"data-row\", \"{}\");",
                    index / 4
                ),
            })
            .collect::<Vec<_>>()
            .join("\n");

        let started = Instant::now();
        let mappings = mappings(&source, &code);
        let elapsed = started.elapsed();

        assert_eq!(mappings.split(';').count(), lines * 4);
        // Generous for a debug build on a loaded machine: the linear scan
        // takes milliseconds, the per-anchor search 32,000 × 8,000 searches.
        assert!(
            elapsed < Duration::from_secs(10),
            "source map took {elapsed:?} for {lines} authored lines"
        );
    }

    /// Review finding on #506: a span that starts with a line break, such as
    /// a JSX comment container, put the column past the end of its line.
    #[test]
    fn source_map_mappings_should_skip_comments_and_expressions_after_line_breaks() {
        let source = "export function Probe() {
  return (
    <div title={
      label()
    }>{
      /* a long comment */
    }{
      count() + 1
    }</div>
  )
}";
        let code = "a(label());\nb(count() + 1);\n/* a long comment */";
        let lines = decoded(&mappings(source, code));
        assert_eq!(lines[0], (3, 6));
        assert_eq!(lines[1], (7, 6));
        assert_eq!(lines[2], (5, 6));
    }

    #[test]
    fn source_map_vlq_should_encode_signed_deltas() {
        assert_eq!(encode_vlq(0), "A");
        assert_eq!(encode_vlq(1), "C");
        assert_eq!(encode_vlq(-1), "D");
        assert_eq!(encode_vlq(16), "gB");
    }

    #[test]
    fn anchor_matcher_should_group_repeated_text() {
        let anchors = [
            super::SourceMapAnchor {
                column: 2,
                line: 3,
                text: "alpha();",
            },
            super::SourceMapAnchor {
                column: 2,
                line: 1,
                text: "alpha();",
            },
        ];
        let matcher = AnchorMatcher::new(&anchors);
        assert_eq!(matcher.patterns, vec![vec![1, 0]]);
    }
}
