import { expect, test } from "@playwright/test";
import { modernSupported, setup } from "./helpers.js";

const HTML = "/test/fixtures/popover-context.html";
const MODERN = "Modern Popover + floating placement support is required";

test.beforeEach(async ({ page }) => {
  await setup(page, HTML);
});

test("the popover inherits dynamic custom properties from its theme island", async ({ page }) => {
  test.skip(!(await modernSupported(page)), MODERN);

  const state = await page.evaluate(async () => {
    const theme = document.getElementById("theme");
    const combo = new Combobox(document.getElementById("theme-select"));
    await combo.search("", { show: true });
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const read = () => {
      const style = getComputedStyle(combo.popover);
      return { background: style.backgroundColor, color: style.color };
    };
    const before = read();
    theme.style.setProperty("--cb-bg", "rgb(1, 20, 40)");
    theme.style.setProperty("--cb-color", "rgb(230, 240, 250)");
    theme.style.fontSize = "19px";
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return {
      before,
      after: read(),
      fontSize: getComputedStyle(combo.popover).fontSize,
      copiedFontSize: combo.popover.style.fontSize,
      inTheme: theme.contains(combo.popover),
      controlSibling: combo.popover.previousElementSibling === combo.control,
      open: combo.isOpen(),
    };
  });

  expect(state.open).toBe(true);
  expect(state.inTheme).toBe(true);
  expect(state.controlSibling).toBe(true);
  expect(state.before).toEqual({ background: "rgb(250, 242, 255)", color: "rgb(48, 24, 64)" });
  expect(state.after).toEqual({ background: "rgb(1, 20, 40)", color: "rgb(230, 240, 250)" });
  expect(state.fontSize).toBe("19px");
  expect(state.copiedFontSize).toBe("");
});

test("control-specific typography is refreshed at each opening", async ({ page }) => {
  test.skip(!(await modernSupported(page)), MODERN);

  await page.evaluate(async () => {
    window.typeCombo = new Combobox(document.getElementById("theme-select"));
    window.typeCombo.input.style.fontSize = "22px";
    await window.typeCombo.search("", { show: true });
  });
  const first = await page.evaluate(() => ({
    computed: getComputedStyle(window.typeCombo.popover).fontSize,
    copied: window.typeCombo.popover.style.fontSize,
  }));

  await page.evaluate(() => window.typeCombo.hide());
  await expect(page.locator("#theme .cb-popover:visible")).toHaveCount(0);
  await page.evaluate(async () => {
    window.typeCombo.input.style.fontSize = "";
    await window.typeCombo.search("", { show: true });
  });
  const second = await page.evaluate(() => ({
    computed: getComputedStyle(window.typeCombo.popover).fontSize,
    copied: window.typeCombo.popover.style.fontSize,
  }));

  expect(first).toEqual({ computed: "22px", copied: "22px" });
  expect(second).toEqual({ computed: "16px", copied: "" });
});

test("an input combobox popover inherits its wrapping label context and avoids label activation", async ({
  page,
}) => {
  test.skip(!(await modernSupported(page)), MODERN);

  const state = await page.evaluate(async () => {
    const context = document.getElementById("rtl-context");
    const input = document.getElementById("rtl-input");
    const label = input.closest("label");
    label.style.setProperty("--cb-picker-bg", "rgb(12, 34, 56)");
    const combo = new Combobox(input);
    window.rtlCombo = combo;
    await combo.search("", { show: true });
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const before = getComputedStyle(combo.popover).direction;
    context.dir = "ltr";
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return {
      before,
      after: getComputedStyle(combo.popover).direction,
      inContext: context.contains(combo.popover),
      inputSibling: combo.popover.previousElementSibling === input,
      inWrappingLabel: label.contains(combo.popover),
      background: getComputedStyle(combo.popover).backgroundColor,
      open: combo.isOpen(),
    };
  });

  expect(state.open).toBe(true);
  expect(state.inContext).toBe(true);
  expect(state.inputSibling).toBe(true);
  expect(state.inWrappingLabel).toBe(true);
  expect(state.background).toBe("rgb(12, 34, 56)");
  expect(state.before).toBe("rtl");
  expect(state.after).toBe("ltr");

  await page.locator("#rtl-context .cb-popover .cb-option", { hasText: "Paris" }).click();
  const selection = await page.evaluate(() => ({
    open: window.rtlCombo.isOpen(),
    selected: window.rtlCombo.source.value,
  }));
  expect(selection).toEqual({ open: false, selected: "Paris" });
});

test("the popover remains aligned and interactive inside a scrollable container", async ({ page }) => {
  test.skip(!(await modernSupported(page)), MODERN);

  const state = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const combo = new Combobox(document.getElementById("scroll-select"));
    scroller.scrollTop = 80;
    combo.control.scrollIntoView({ block: "center" });
    combo.input.focus();
    await combo.search("", { show: true });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const firstControl = combo.control.getBoundingClientRect();
    const firstPopover = combo.popover.getBoundingClientRect();
    scroller.scrollTop += 55;
    await new Promise((resolve) => setTimeout(resolve, 80));
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const secondControl = combo.control.getBoundingClientRect();
    const secondPopover = combo.popover.getBoundingClientRect();
    const openAfterScroll = combo.isOpen();
    window.scrollCombo = combo;
    return {
      firstLeftDelta: firstPopover.left - firstControl.left,
      secondLeftDelta: secondPopover.left - secondControl.left,
      secondGap: secondPopover.top - secondControl.bottom,
      moved: firstControl.top - secondControl.top,
      openAfterScroll,
      visible: secondPopover.bottom > 0 && secondPopover.top < innerHeight,
    };
  });

  await page.locator("#scroller .cb-option").filter({ hasText: "Apple" }).click();
  const selection = await page.evaluate(() => ({
    selected: window.scrollCombo.source.value,
    focusInside: document.activeElement === window.scrollCombo.input,
  }));

  expect(state.moved).toBeGreaterThan(20);
  expect(Math.abs(state.secondLeftDelta - state.firstLeftDelta)).toBeLessThan(1);
  expect(Math.abs(state.secondGap - 4)).toBeLessThan(2);
  expect(state.visible).toBe(true);
  expect(state.openAfterScroll).toBe(true);
  expect(selection.selected).toBe("apple");
  expect(selection.focusInside).toBe(true);
});

test("a dialog theme island names, styles and keeps the picker interactive", async ({ page }) => {
  test.skip(!(await modernSupported(page)), MODERN);
  await page.click("#open-dialog");
  await page.evaluate(() => {
    window.dialogCombo = new Combobox(document.getElementById("dialog-select"));
  });

  await page.locator("#context-dialog .cb-input").click();
  await expect(page.locator("#context-dialog .cb-popover:visible")).toHaveCount(1);

  const state = await page.evaluate(() => {
    const dialog = document.getElementById("context-dialog");
    const theme = document.getElementById("dialog-theme");
    const combo = window.dialogCombo;
    const style = getComputedStyle(combo.popover);
    return {
      inDialog: dialog.contains(combo.popover),
      inTheme: theme.contains(combo.popover),
      background: style.backgroundColor,
      color: style.color,
      label: combo.input.getAttribute("aria-labelledby"),
      labelText: document.getElementById(combo.input.getAttribute("aria-labelledby"))?.textContent,
    };
  });

  await page.locator("#context-dialog .cb-popover .cb-option", { hasText: "Banana" }).click();
  const after = await page.evaluate(() => ({
    focusInside: document.activeElement === window.dialogCombo.input,
    selected: window.dialogCombo.source.value,
    dialogOpen: document.getElementById("context-dialog").matches(":modal"),
  }));

  expect(state.inDialog).toBe(true);
  expect(state.inTheme).toBe(true);
  expect(state.background).toBe("rgb(232, 245, 255)");
  expect(state.color).toBe("rgb(12, 44, 72)");
  expect(state.label).toBeTruthy();
  expect(state.labelText).toBe("Dialog fruit");
  expect(after.focusInside).toBe(true);
  expect(after.selected).toBe("banana");
  expect(after.dialogOpen).toBe(true);
});
