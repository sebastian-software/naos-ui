// The catalogue and playground share the same examples and public tag names.
export const componentExamples = [
  {
    id: "dialogs",
    label: "Dialogs and confirmations",
    description:
      "Open a dialog that holds a form, or an alert dialog that starts on its safe action. Escape closes both.",
    markup: `<naos-dialog label="Rename draft" title="Rename draft">
        <label>Name <input name="title" value="Field notes" /></label>
      </naos-dialog>
      <naos-dialog alert label="Review removal" title="Remove this draft?" description="This deletes the saved draft.">
        <span slot="close">Cancel</span>
      </naos-dialog>`,
  },
  {
    id: "popovers",
    label: "Popovers and dropdowns",
    description:
      "Open a positioned popover or an inline panel, then press Escape or click outside to dismiss it.",
    markup: `<naos-popover label="Storage details" title="Draft storage">Drafts are kept on this device.</naos-popover>
      <naos-dropdown label="Booking details">Confirmation number N42.</naos-dropdown>`,
  },
  {
    id: "menus",
    label: "Menus and checked items",
    description: "Toggle a checkbox, switch between radio choices or open the context menu.",
    markup: `<naos-menu label="View options">
        <naos-menu-item type="checkbox" value="grid" label="Show grid" checked />
        <naos-menu-item type="radio" name="density" value="roomy" label="Roomy" checked />
        <naos-menu-item type="radio" name="density" value="compact" label="Compact" />
      </naos-menu>
      <naos-context-menu>
        <span slot="trigger">Right-click this file</span>
        <naos-menu-item value="rename" label="Rename" />
        <naos-menu-item value="copy" label="Copy" />
      </naos-context-menu>`,
  },
  {
    id: "hints",
    label: "Tooltips and hover cards",
    description: "Hover or focus a trigger to reveal a short hint or a preview card.",
    markup: `<naos-tooltip label="Keyboard shortcut" text="Press Escape to dismiss." />
      <naos-hover-card label="Draft owner" title="Editorial team" text="Reviews and publishes drafts." />`,
  },
  {
    id: "feedback",
    label: "Progress and notifications",
    description: "Advance or reset the native progress bar, then trigger a notification.",
    setup: "const progress = state(25)",
    markup: `<progress aria-label="Upload progress" value={progress()} max="100" />
      <div role="group" aria-label="Upload controls">
        <button type="button" onClick={() => progress.update((n) => Math.min(n + 25, 100))}>Advance</button>
        <button type="button" onClick={() => progress.set(0)}>Reset</button>
      </div>
      <naos-toast label="Show notification" title="Upload complete" description="Your file is ready." type="success" />
      <naos-toast-root label="Notifications" />`,
  },
].map((example) => ({
  ...example,
  tags: [...new Set(Array.from(example.markup.matchAll(/<(naos-[\w-]+)/g), ([, tag]) => tag!))],
}))
