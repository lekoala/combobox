import { expect, test } from "@playwright/test";
import { modernSupported, setup } from "./helpers.js";

test.describe("Public instance surface", () => {
  const IDENTITY_HTML = "/test/fixtures/identity.html";
  const MODERN = "Modern Popover + floating placement support is required";

  test.beforeEach(async ({ page }) => {
    await setup(page, IDENTITY_HTML);
  });

  test("resolved coordinate space and token internals are not public surface", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(() => {
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice"><option value="a">A</option></select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const combo = Combobox.getOrCreateInstance(select);
      const result = {
        coordinateSpace: combo.coordinateSpace,
        tokenQueue: combo.tokenQueue,
      };
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state.coordinateSpace).toBeUndefined();
    expect(state.tokenQueue).toBeUndefined();
  });

  test("fallback exposes a frozen initial filtered collection", async ({ page }) => {
    const state = await page.evaluate(() => {
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice"><option value="a">A</option></select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const combo = Combobox.getOrCreateInstance(select, { mode: "fallback" });
      const result = {
        mode: combo.mode,
        filteredFrozen: Object.isFrozen(combo.filteredItems),
        filteredLength: combo.filteredItems.length,
      };
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state).toEqual({ mode: "fallback", filteredFrozen: true, filteredLength: 0 });
  });

  test("configuration and exposed collections are owned by the instance", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(() => {
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice" multiple><option value="a" selected>A</option><option value="b">B</option></select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const combo = Combobox.getOrCreateInstance(select, { separators: [","] });
      const filtered = combo.filteredItems;
      combo.setResults([{ value: "remote", label: "Remote" }]);
      const results = combo.results;
      const firstOrder = combo.selectionOrder;
      const secondOrder = combo.selectionOrder;
      const result = {
        instanceFrozen: Object.isFrozen(combo),
        optionsFrozen: Object.isFrozen(combo.options),
        messagesFrozen: Object.isFrozen(combo.options.messages),
        separatorsFrozen: Object.isFrozen(combo.options.separators),
        filteredFrozen: Object.isFrozen(filtered),
        resultsFrozen: Object.isFrozen(results),
        orderCopied: firstOrder !== secondOrder && firstOrder[0] === secondOrder[0],
      };
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state).toEqual({
      instanceFrozen: true,
      optionsFrozen: true,
      messagesFrozen: true,
      separatorsFrozen: true,
      filteredFrozen: true,
      resultsFrozen: true,
      orderCopied: true,
    });
  });
});
