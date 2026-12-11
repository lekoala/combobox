import { expect, test } from "@playwright/test";
import { modernSupported, setup } from "./helpers.js";

test.describe("Guard decisions", () => {
  const FEATURES = "/test/fixtures/features.html";

  function control(id) {
    return `#${id} + .cb-control .cb-input`;
  }

  test.beforeEach(async ({ page }) => {
    await setup(page, FEATURES);
  });

  test("guards.add: refusal blocks creation, allowance creates", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    await page.evaluate(() => {
      Combobox.getOrCreateInstance(document.getElementById("tags"), {
        create: true,
        guards: { add: ({ label }) => label !== "nope" },
      });
    });

    const input = page.locator(control("tags"));
    await input.fill("nope");
    await input.press("Enter");
    await page.waitForTimeout(40);
    await input.fill("plum");
    await input.press("Enter");
    await page.waitForTimeout(40);

    const states = await page.evaluate(() => {
      const select = document.getElementById("tags");
      return {
        values: Array.from(select.options, (o) => o.value),
        selected: Array.from(select.selectedOptions, (o) => o.value),
      };
    });
    expect(states.values).not.toContain("nope");
    expect(states.values).toContain("plum");
    expect(states.selected).toContain("plum");
  });

  test("guards.add gates new items only, never existing matches", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    await page.evaluate(() => {
      window.guardCalls = [];
      Combobox.getOrCreateInstance(document.getElementById("tags"), {
        create: true,
        guards: {
          add: ({ label }) => {
            window.guardCalls.push(label);
            return true;
          },
        },
      });
    });

    const input = page.locator(control("tags"));
    await input.fill("Banana");
    await input.press("Enter");
    await page.waitForTimeout(40);
    const afterExisting = await page.evaluate(() => ({
      guardCalls: [...window.guardCalls],
      selected: Array.from(document.getElementById("tags").selectedOptions, (o) => o.value),
    }));

    await input.fill("Apple");
    await input.press("Enter");
    await page.waitForTimeout(40);
    const afterSelected = await page.evaluate(() => [...window.guardCalls]);

    await input.fill("Kiwi");
    await input.press("Enter");
    await page.waitForTimeout(40);
    const afterCreate = await page.evaluate(() => ({
      guardCalls: [...window.guardCalls],
      values: Array.from(document.getElementById("tags").options, (o) => o.value),
      selected: Array.from(document.getElementById("tags").selectedOptions, (o) => o.value),
    }));

    // Selecting an existing option and accepting an already-selected match
    // are not additions: only the brand-new item reaches guards.add.
    expect(afterExisting.guardCalls).toEqual([]);
    expect(afterExisting.selected).toEqual(["1", "2"]);
    expect(afterSelected).toEqual([]);
    expect(afterCreate.guardCalls).toEqual(["Kiwi"]);
    expect(afterCreate.values).toContain("Kiwi");
    expect(afterCreate.selected).toContain("Kiwi");
  });

  test("guards.add rejection surfaces guarderror with zero unhandled rejections", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(async () => {
      const select = document.getElementById("tags");
      const guardErrors = [];
      const unhandled = [];
      window.addEventListener("unhandledrejection", (event) =>
        unhandled.push(event.reason?.message ?? String(event.reason)),
      );
      select.addEventListener("combobox:guarderror", (event) =>
        guardErrors.push({ guard: event.detail.guard, message: event.detail.error.message }),
      );
      const combo = Combobox.getOrCreateInstance(select, {
        create: true,
        guards: { add: async () => Promise.reject(new Error("app boom")) },
      });
      const input = combo.input;
      input.focus();
      input.value = "plum";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 40));
      return {
        guardErrors,
        unhandled,
        selected: Array.from(select.selectedOptions, (o) => o.value),
        hasPlum: Array.from(select.options, (o) => o.value).includes("plum"),
      };
    });
    expect(state.guardErrors).toEqual([{ guard: "add", message: "app boom" }]);
    expect(state.unhandled).toEqual([]);
    expect(state.selected).toEqual(["1"]);
    expect(state.hasPlum).toBe(false);
  });
});

test.describe("Application-owned confirmation", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/test/fixtures/features.html");
  });

  test("an application confirmation can veto then commit a removal synchronously", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    await page.evaluate(() => {
      const select = document.getElementById("tags");
      const combo = Combobox.getOrCreateInstance(select);
      let approved = false;
      window.__removeAttempts = 0;
      select.addEventListener("combobox:beforeremove", (event) => {
        window.__removeAttempts++;
        if (approved) return;
        event.preventDefault();
        const option = event.detail.item.option;
        setTimeout(() => {
          approved = true;
          combo.remove(option);
        }, 0);
      });
    });

    await page.locator('.cb-chip[data-value="1"] .cb-chip-remove').click();
    await expect(page.locator('.cb-chip[data-value="1"]')).toHaveCount(0);
    expect(await page.locator('#tags option[value="1"]').evaluate((option) => option.selected)).toBe(false);
    expect(await page.evaluate(() => window.__removeAttempts)).toBe(2);
  });

  test("an application confirmation can veto then commit a clear synchronously", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(async () => {
      const select = document.getElementById("tags");
      const combo = Combobox.getOrCreateInstance(select);
      let approved = false;
      select.addEventListener("combobox:beforeclear", (event) => {
        if (approved) return;
        event.preventDefault();
        setTimeout(() => {
          approved = true;
          combo.clear();
        }, 0);
      });
      const first = combo.clear();
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { first, selected: Array.from(select.selectedOptions, (option) => option.value) };
    });
    expect(state).toEqual({ first: false, selected: [] });
  });
});

test.describe("State revalidated after an async guard", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/test/fixtures/identity.html");
  });

  test("an add guard selects a matching option that appeared meanwhile instead of creating a twin", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(async () => {
      const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const source = document.createElement("select");
      source.multiple = true;
      document.body.append(source);
      let finish;
      let creates = 0;
      let changes = 0;
      source.addEventListener("combobox:create", () => creates++);
      source.addEventListener("change", () => changes++);
      const combo = new Combobox(source, {
        create: true,
        guards: { add: () => new Promise((resolve) => (finish = resolve)) },
      });
      combo.input.focus();
      combo.input.value = "New";
      combo.input.dispatchEvent(new Event("input", { bubbles: true }));
      await tick(20);
      combo.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await tick(10);
      const external = combo.addOption({ value: "New", label: "New" });
      finish(true);
      await tick(30);
      const result = {
        options: [...source.options].map((option) => [option.value, option.selected]),
        externalSelected: external.selected,
        creates,
        changes,
      };
      combo.dispose();
      source.remove();
      return result;
    });
    expect(state).toEqual({ options: [["New", true]], externalSelected: true, creates: 0, changes: 1 });
  });

  test("addOption() keeps the typed single-select query used by a pending creation", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(async () => {
      const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const source = document.createElement("select");
      source.innerHTML = `<option value="" selected></option>`;
      document.body.append(source);
      let finish;
      let guardStarted;
      const ready = new Promise((resolve) => {
        guardStarted = resolve;
      });
      let creates = 0;
      source.addEventListener("combobox:create", () => creates++);
      const combo = new Combobox(source, {
        create: true,
        guards: {
          add: () => {
            guardStarted();
            return new Promise((resolve) => (finish = resolve));
          },
        },
      });
      combo.input.focus();
      combo.input.value = "New";
      combo.input.dispatchEvent(new Event("input", { bubbles: true }));
      await tick(20);
      combo.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await ready;
      const external = combo.addOption({ value: "New", label: "New" });
      const textAfterAdd = combo.input.value;
      finish(true);
      await tick(30);
      const result = {
        textAfterAdd,
        options: [...source.options].map((option) => [option.value, option.selected]),
        externalSelected: external.selected,
        creates,
      };
      combo.dispose();
      source.remove();
      return result;
    });
    expect(state).toEqual({
      textAfterAdd: "New",
      options: [
        ["", false],
        ["New", true],
      ],
      externalSelected: true,
      creates: 0,
    });
  });
});
