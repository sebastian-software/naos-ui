import { expect, test, type Page } from "@playwright/test"

// Primitives format in the page's language and take their text from `i18n`
// (#307). Each element is created in script so its `i18n` property is set
// before it connects, the way a framework passes a property.

type Spec = { tag: string; attributes?: Record<string, string>; i18n?: Record<string, string> }

/**
 * Mounts `specs` in a German container. With `shadow`, they go into the
 * shadow root of a plain host, so the `lang` they read is outside their tree.
 */
async function mount(page: Page, specs: Spec[], { shadow = false, lang = "de-DE" } = {}) {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(
    ({ specs, shadow, lang }) => {
      const area = document.createElement("div")
      area.id = "i18n-area"
      area.lang = lang
      area.style.cssText = "position: fixed; top: 0; left: 0; z-index: 99999; background: white"
      const parent = shadow ? area.attachShadow({ mode: "open" }) : area
      for (const { tag, attributes = {}, i18n } of specs) {
        const element = document.createElement(tag) as HTMLElement & { i18n?: unknown }
        for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
        if (i18n) element.i18n = i18n
        parent.append(element)
      }
      document.body.append(area)
    },
    { specs, shadow, lang },
  )
  return page.locator("#i18n-area")
}

test.describe("primitive locale (#307)", () => {
  test("date picker formats in the nearest lang, across shadow roots", async ({ page }) => {
    const area = await mount(
      page,
      [{ tag: "naos-date-picker", attributes: { value: "2026-03-04" } }],
      {
        shadow: true,
      },
    )
    const picker = area.locator("naos-date-picker")
    await expect(picker.locator("ui-date-picker")).toHaveAttribute("locale", "de-DE")
    await expect(picker.locator("[part~='input']")).toHaveAttribute("placeholder", "tt.mm.jjjj")
    await expect(picker.locator("[part~='input']")).toHaveValue("04.03.2026")
    await picker.locator("[part~='trigger']").click()
    await expect(picker.locator("[part~='range']")).toHaveText("März 2026")
  })

  test("an explicit locale and placeholder still win", async ({ page }) => {
    const area = await mount(page, [
      { tag: "naos-date-picker", attributes: { locale: "fr-FR" } },
      { tag: "naos-progress", attributes: { locale: "en-US", value: "50" } },
    ])
    const input = area.locator("naos-date-picker [part~='input']")
    await expect(input).toHaveAttribute("placeholder", "jj/mm/aaaa")
    await area
      .locator("naos-date-picker")
      .evaluate((element) => element.setAttribute("placeholder", "Datum"))
    await expect(input).toHaveAttribute("placeholder", "Datum")
    await expect(area.locator("naos-progress [part~='track']")).toHaveAttribute(
      "aria-valuetext",
      "50%",
    )
  })

  test("an invalid locale or lang falls back instead of throwing", async ({ page }) => {
    const area = await mount(
      page,
      [
        { tag: "naos-date-picker", attributes: { locale: "de_DE" } },
        { tag: "naos-progress", attributes: { locale: "not a tag!", value: "50" } },
      ],
      { lang: "!!" },
    )
    // `de_DE` reads as `de-DE`. The progress's tag and the page's `lang` are
    // invalid, so it uses the browser's language (English in these runs).
    await expect(area.locator("naos-date-picker [part~='input']")).toHaveAttribute(
      "placeholder",
      "tt.mm.jjjj",
    )
    await expect(area.locator("naos-progress [part~='track']")).toHaveAttribute(
      "aria-valuetext",
      "50%",
    )
  })

  test("progress formats its value in the page's lang", async ({ page }) => {
    const area = await mount(page, [
      { tag: "naos-progress", attributes: { value: "50", label: "Fortschritt" } },
      {
        tag: "naos-progress",
        attributes: { indeterminate: "", label: "Upload" },
        i18n: { indeterminate: "läuft" },
      },
    ])
    const [determinate, indeterminate] = [
      area.locator("naos-progress").first(),
      area.locator("naos-progress").last(),
    ]
    // German puts a no-break space before the percent sign.
    await expect(determinate.locator("[part~='track']")).toHaveAttribute(
      "aria-valuetext",
      "50\u00a0%",
    )
    await expect(determinate.locator("[part~='value']")).toHaveText("Fortschritt: 50\u00a0%")
    await expect(indeterminate.locator("[part~='value']")).toHaveText("Upload: läuft")
  })
})

test.describe("primitive i18n text (#307)", () => {
  test("date picker takes its button text and accessible names", async ({ page }) => {
    const area = await mount(page, [
      {
        tag: "naos-date-picker",
        attributes: { value: "2026-03-04", required: "" },
        i18n: {
          trigger: "Wählen",
          clear: "Leeren",
          previous: "Zurück",
          next: "Weiter",
          chooseDate: "Datum wählen",
          previousMonth: "Vorheriger Monat",
          nextMonth: "Nächster Monat",
          valueMissing: "Bitte ein Datum eingeben.",
        },
      },
    ])
    const picker = area.locator("naos-date-picker")
    const trigger = picker.locator("[part~='trigger']")
    await expect(trigger).toHaveText("Wählen")
    // Like the SDK's own English name, the picked date follows in the long form.
    await expect(trigger).toHaveAccessibleName("Datum wählen, Mittwoch, 4. März 2026")
    await expect(picker.locator("[part~='clear']")).toHaveText("Leeren")
    await trigger.click()
    await expect(picker.locator("ui-date-picker-content")).toHaveAccessibleName("Datum wählen")
    // Opening re-renders the trigger; its name has to survive that.
    await expect(trigger).toHaveAccessibleName("Datum wählen, Mittwoch, 4. März 2026")
    const previous = picker.locator("[part~='prev']")
    await expect(previous).toHaveText("Zurück")
    await expect(previous).toHaveAccessibleName("Vorheriger Monat")
    await expect(picker.locator("[part~='next']")).toHaveText("Weiter")
    await expect(picker.locator("[part~='next']")).toHaveAccessibleName("Nächster Monat")
    await page.keyboard.press("Escape")
    await picker.locator("[part~='clear']").click()
    await expect(trigger).toHaveAccessibleName("Datum wählen")
    await expect
      .poll(() => picker.evaluate((element) => (element as HTMLInputElement).validationMessage))
      .toBe("Bitte ein Datum eingeben.")
  })

  test("file upload takes its text and remove label", async ({ page }) => {
    const area = await mount(page, [
      {
        tag: "naos-file-upload",
        i18n: {
          dropzone: "Datei wählen oder hier ablegen",
          browse: "Durchsuchen",
          remove: "Entfernen",
          removeFile: "{file} entfernen",
          clear: "Alle entfernen",
        },
      },
    ])
    const upload = area.locator("naos-file-upload")
    await expect(upload.locator("[part~='message']")).toHaveText("Datei wählen oder hier ablegen")
    await expect(upload.locator("[part~='trigger']")).toHaveText("Durchsuchen")
    await upload.locator("input[type=file]").setInputFiles({
      name: "bericht.txt",
      mimeType: "text/plain",
      buffer: Buffer.alloc(1500),
    })
    const remove = upload.locator("[part~='item-delete']")
    await expect(remove).toHaveText("Entfernen")
    await expect(remove).toHaveAttribute("aria-label", "bericht.txt entfernen")
    await expect(upload.locator("[part~='clear']")).toHaveText("Alle entfernen")
    // Sizes follow the page's lang too: German writes a decimal comma.
    await expect(upload.locator("[part~='item-size']")).toHaveText("1,5\u00a0kB")
  })

  test("number input takes its stepper labels", async ({ page }) => {
    const area = await mount(page, [
      {
        tag: "naos-number-input",
        attributes: { label: "Menge" },
        i18n: { decrement: "{label} verringern", increment: "{label} erhöhen" },
      },
    ])
    const input = area.locator("naos-number-input")
    await expect(input.locator("[part~='decrement']")).toHaveAttribute(
      "aria-label",
      "Menge verringern",
    )
    await expect(input.locator("[part~='increment']")).toHaveAttribute(
      "aria-label",
      "Menge erhöhen",
    )
  })

  test("tags input takes its labels and announcements", async ({ page }) => {
    const area = await mount(page, [
      {
        tag: "naos-tags-input",
        attributes: { value: "rot,grün" },
        i18n: {
          deleteTag: "Tag {tag} löschen",
          editTag: "Tag {tag} bearbeiten",
          clear: "Leeren",
          clearTags: "Alle Tags löschen",
          tagSelected: "{tag} ausgewählt.",
          tagDeleted: "{tag} gelöscht.",
        },
      },
    ])
    const tags = area.locator("naos-tags-input")
    await expect(tags.locator("[part~='item-delete']").first()).toHaveAttribute(
      "aria-label",
      "Tag rot löschen",
    )
    await expect(tags.locator("[part~='item-input']").first()).toHaveAttribute(
      "aria-label",
      "Tag rot bearbeiten",
    )
    await expect(tags.locator("[part~='clear']")).toHaveText("Leeren")
    await expect(tags.locator("[part~='clear']")).toHaveAttribute("aria-label", "Alle Tags löschen")
    const input = tags.locator("[part~='input']")
    await input.click()
    await input.press("Backspace")
    await expect(tags.locator("[part~='live']")).toHaveText("grün ausgewählt.")
    await input.press("Backspace")
    await expect(tags.locator("[part~='live']")).toHaveText("grün gelöscht.")
  })

  test("editable takes its button text and labels", async ({ page }) => {
    const area = await mount(page, [
      {
        tag: "naos-editable",
        attributes: { label: "Titel", required: "" },
        i18n: {
          edit: "Bearbeiten",
          save: "Speichern",
          cancel: "Abbrechen",
          editLabel: "{label} bearbeiten",
          saveLabel: "{label} speichern",
          cancelLabel: "{label} verwerfen",
          valueMissing: "Bitte ausfüllen.",
        },
      },
    ])
    const editable = area.locator("naos-editable")
    const edit = editable.locator("[part~='edit']")
    await expect(edit).toHaveText("Bearbeiten")
    await expect(edit).toHaveAttribute("aria-label", "Titel bearbeiten")
    await expect(editable.locator("[part~='preview']")).toHaveAttribute(
      "aria-label",
      "Titel bearbeiten",
    )
    await expect(editable.locator("[part~='submit']")).toHaveText("Speichern")
    await expect(editable.locator("[part~='submit']")).toHaveAttribute(
      "aria-label",
      "Titel speichern",
    )
    await expect(editable.locator("[part~='cancel']")).toHaveText("Abbrechen")
    await expect(editable.locator("[part~='cancel']")).toHaveAttribute(
      "aria-label",
      "Titel verwerfen",
    )
    expect(
      await editable.evaluate((element) => (element as HTMLInputElement).validationMessage),
    ).toBe("Bitte ausfüllen.")
  })

  test("option lists take their status text", async ({ page }) => {
    const area = await mount(page, [
      { tag: "naos-combobox", i18n: { empty: "Keine Treffer", loading: "Lädt …" } },
      { tag: "naos-select", attributes: { loading: "" }, i18n: { loading: "Lädt …" } },
      { tag: "naos-listbox", attributes: { loading: "" }, i18n: { loading: "Lädt …" } },
    ])
    await page.evaluate(() => {
      const items = [{ value: "a", label: "Apfel" }]
      for (const tag of ["naos-combobox", "naos-select", "naos-listbox"])
        (document.querySelector(`#i18n-area ${tag}`) as HTMLElement & { items: unknown }).items =
          items
    })
    for (const tag of ["naos-select", "naos-listbox"])
      await expect(area.locator(`${tag} [part~='status']`)).toHaveText("Lädt …")
    const combobox = area.locator("naos-combobox")
    await combobox.locator("input").fill("zzz")
    await expect(combobox.locator("[part~='status']")).toHaveText("Keine Treffer")
    await combobox.evaluate((element) => element.setAttribute("loading", ""))
    await expect(combobox.locator("[part~='status']")).toHaveText("Lädt …")
  })

  test("toasts take their dismiss text", async ({ page }) => {
    const area = await mount(page, [
      { tag: "naos-toast-root", i18n: { close: "Benachrichtigung schließen" } },
      {
        tag: "naos-toast",
        attributes: { title: "Gespeichert" },
        i18n: { dismiss: "Ausblenden" },
      },
    ])
    await area.locator("naos-toast [part~='trigger']").click()
    const toast = area.locator("naos-toast-root [part~='toast']").filter({ hasText: "Gespeichert" })
    await expect(toast.locator("[part~='close']")).toHaveAttribute(
      "aria-label",
      "Benachrichtigung schließen",
    )
    await expect(toast.locator("[part~='close']")).toHaveText("Ausblenden")
  })
  test("date picker keeps the English names it doesn't replace", async ({ page }) => {
    const area = await mount(
      page,
      [{ tag: "naos-date-picker", attributes: { value: "2026-03-04" } }],
      {
        lang: "en-US",
      },
    )
    const picker = area.locator("naos-date-picker")
    const trigger = picker.locator("[part~='trigger']")
    await expect(trigger).toHaveAccessibleName("Choose date, Wednesday, March 4, 2026")
    await trigger.click()
    await expect(trigger).toHaveAccessibleName("Choose date, Wednesday, March 4, 2026")
    await expect(picker.locator("[part~='prev']")).toHaveAccessibleName("Previous month")
    // A partial `i18n` set later replaces only its own keys.
    await picker.evaluate((element) => {
      ;(element as HTMLElement & { i18n: unknown }).i18n = { trigger: "Wählen" }
    })
    await expect(trigger).toHaveText("Wählen")
    await expect(trigger).toHaveAccessibleName("Choose date, Wednesday, March 4, 2026")
    await expect(picker.locator("[part~='prev']")).toHaveAccessibleName("Previous month")
    await expect(picker.locator("[part~='next']")).toHaveAccessibleName("Next month")
    await page.keyboard.press("Escape")
    await picker.locator("[part~='clear']").click()
    await expect(trigger).toHaveAccessibleName("Choose date")
  })

  test("toast root relabels toasts already shown", async ({ page }) => {
    const area = await mount(page, [
      { tag: "naos-toast-root" },
      { tag: "naos-toast", attributes: { title: "Gespeichert" } },
    ])
    await area.locator("naos-toast [part~='trigger']").click()
    const close = area
      .locator("naos-toast-root [part~='toast']")
      .filter({ hasText: "Gespeichert" })
      .locator("[part~='close']")
    await expect(close).toHaveAttribute("aria-label", "Dismiss notification")
    await area.locator("naos-toast-root").evaluate((element) => {
      ;(element as HTMLElement & { i18n: unknown }).i18n = { close: "Schließen" }
    })
    await expect(close).toHaveAttribute("aria-label", "Schließen")
  })
})
