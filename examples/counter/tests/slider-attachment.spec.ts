import { expect, test } from "@playwright/test"

test("a keyed slider releases its thumb style guard while the list stays connected (#542)", async ({
  page,
}) => {
  await page.goto("/")
  await page.evaluate(async (modulePath) => {
    await import(modulePath)
    const NativeObserver = window.MutationObserver
    ;(window as unknown as { __naosSliderStyleObservers?: number }).__naosSliderStyleObservers = 0
    window.MutationObserver = class extends NativeObserver {
      override observe(target: Node, options?: MutationObserverInit) {
        if (
          target instanceof HTMLInputElement &&
          target.part.contains("thumb") &&
          options?.attributeFilter?.length === 1 &&
          options.attributeFilter[0] === "style"
        ) {
          const w = window as unknown as { __naosSliderStyleObservers: number }
          w.__naosSliderStyleObservers += 1
        }
        super.observe(target, options)
      }
    }
    document.body.prepend(document.createElement("demo-slider-list"))
  }, "/fixtures/slider-list.wc.tsx")
  const list = page.locator("demo-slider-list")
  const toggle = list.getByRole("button", { name: "Toggle row" })
  const thumb = list.locator("input[part~=thumb]")
  await expect(thumb).toHaveCount(1)
  const first = await thumb.elementHandle()
  if (!first) throw new Error("Missing initial slider thumb")
  await first.evaluate((el) => el.style.setProperty("opacity", "0"))
  await expect.poll(() => first.evaluate((el) => el.style.opacity)).toBe("")
  await toggle.click()
  await expect(thumb).toHaveCount(0)
  expect(await list.evaluate((el) => el.isConnected)).toBe(true)
  await first.evaluate((el) => el.style.setProperty("opacity", "0"))
  await toggle.click()
  await expect(thumb).toHaveCount(1)
  await thumb.evaluate((el) => (el as HTMLInputElement).style.setProperty("opacity", "0"))
  await expect.poll(() => thumb.evaluate((el) => (el as HTMLInputElement).style.opacity)).toBe("")
  expect(
    await first.evaluate((el) => ({ connected: el.isConnected, opacity: el.style.opacity })),
  ).toEqual({ connected: false, opacity: "0" })
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __naosSliderStyleObservers?: number }).__naosSliderStyleObservers,
    ),
  ).toBe(0)
  await first.dispose()
})
