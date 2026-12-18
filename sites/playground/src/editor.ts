import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands"
import { javascript } from "@codemirror/lang-javascript"
import { bracketMatching, indentOnInput } from "@codemirror/language"
import { type Diagnostic, lintGutter, setDiagnostics } from "@codemirror/lint"
import { EditorState, type Text } from "@codemirror/state"
import { oneDark } from "@codemirror/theme-one-dark"
import { EditorView, keymap, lineNumbers } from "@codemirror/view"

import type { PlaygroundDiagnostic } from "./compiler"

export type PlaygroundEditor = {
  getValue: () => string
  setValue: (value: string) => void
  /** Underlines compiler diagnostics and marks them in the gutter. */
  showDiagnostics: (diagnostics: readonly PlaygroundDiagnostic[]) => void
  /** Moves the cursor to a one-based line and column and focuses the editor. */
  revealLocation: (line: number, column: number) => void
}

// Compiler locations are one-based; columns count characters. Clamp to the
// document so a location from an older compile never throws.
function documentPosition(doc: Text, line: number, column: number): number {
  if (line < 1) return 0
  if (line > doc.lines) return doc.length
  const target = doc.line(line)
  return Math.min(target.from + Math.max(0, column - 1), target.to)
}

function toLintDiagnostic(doc: Text, diagnostic: PlaygroundDiagnostic): Diagnostic | null {
  const loc = diagnostic.loc
  if (!loc) return null
  const from = documentPosition(doc, loc.startLine, loc.startColumn)
  const to = Math.max(from, documentPosition(doc, loc.endLine, loc.endColumn))
  return {
    from,
    to,
    severity:
      diagnostic.severity === "warning" || diagnostic.severity === "info"
        ? diagnostic.severity
        : "error",
    source: diagnostic.code,
    message: diagnostic.hint ? `${diagnostic.message} ${diagnostic.hint}` : diagnostic.message,
  }
}

/**
 * CodeMirror-based TSX editor for the standalone playground page.
 */
export function createEditor(options: {
  parent: HTMLElement
  doc: string
  onChange: (value: string) => void
  onSubmit: () => void
}): PlaygroundEditor {
  const view = new EditorView({
    parent: options.parent,
    state: EditorState.create({
      doc: options.doc,
      extensions: [
        lineNumbers(),
        lintGutter(),
        history(),
        indentOnInput(),
        bracketMatching(),
        javascript({ jsx: true, typescript: true }),
        oneDark,
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              options.onSubmit()
              return true
            },
          },
          // Tab indents (indentWithTab below); Escape blurs the editor so
          // keyboard-only users can Tab onward instead of being trapped.
          {
            key: "Escape",
            run: (currentView) => {
              currentView.contentDOM.blur()
              return true
            },
          },
        ]),
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            options.onChange(update.state.doc.toString())
          }
        }),
        EditorView.theme({
          "&": { fontSize: "0.85rem", height: "100%" },
          ".cm-scroller": {
            overflow: "auto",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          },
          ".cm-gutters": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" },
        }),
      ],
    }),
  })

  return {
    getValue: () => view.state.doc.toString(),
    setValue: (value) => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } })
    },
    showDiagnostics: (diagnostics) => {
      const marks = diagnostics
        .map((diagnostic) => toLintDiagnostic(view.state.doc, diagnostic))
        .filter((mark): mark is Diagnostic => mark !== null)
      view.dispatch(setDiagnostics(view.state, marks))
    },
    revealLocation: (line, column) => {
      const anchor = documentPosition(view.state.doc, line, column)
      view.dispatch({ selection: { anchor }, scrollIntoView: true })
      view.focus()
    },
  }
}
