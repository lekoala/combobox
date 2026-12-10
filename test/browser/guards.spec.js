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

  test("guards.remove: refusal keeps the chip selected", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    await page.evaluate(() => {
      Combobox.getOrCreateInstance(document.getElementById("tags"), {
        guards: { remove: () => false },
      });
    });

    await page.locator('.cb-chip[data-value="1"] .cb-chip-remove').click();
    await page.waitForTimeout(40);

    expect(await page.locator('#tags option[value="1"]').evaluate((option) => option.selected)).toBe(true);
    await expect(page.locator('.cb-chip[data-value="1"]')).toHaveCount(1);
  });

  test("guards.remove rejection emits guarderror and leaves state unchanged", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    await page.evaluate(() => {
      const select = document.getElementById("tags");
      window.__guardErrors = [];
      select.addEventListener("combobox:guarderror", (event) => {
        window.__guardErrors.push({ guard: event.detail.guard, message: event.detail.error.message });
      });
      Combobox.getOrCreateInstance(select, {
        guards: {
          remove: () => Promise.reject(new Error("app boom")),
        },
      });
    });

    await page.locator('.cb-chip[data-value="1"] .cb-chip-remove').click();
    await page.waitForTimeout(40);

    const state = await page.evaluate(() => ({
      selected: document.getElementById("tags").querySelector('option[value="1"]').selected,
      errors: window.__guardErrors,
    }));
    expect(state.selected).toBe(true);
    expect(state.errors).toEqual([{ guard: "remove", message: "app boom" }]);
  });

  test("guards.clear: cancelled confirmation resolves false and clears nothing", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const canceled = await page.evaluate(async () => {
      const select = document.getElementById("tags");
      const combo = Combobox.getOrCreateInstance(select, {
        guards: { clear: () => Promise.resolve(false) },
      });
      const result = await combo.clear();
      return { result, selected: Array.from(select.selectedOptions, (o) => o.value) };
    });
    expect(canceled.result).toBe(false);
    expect(canceled.selected).toEqual(["1"]);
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

  test("guards.clear rejection surfaces guarderror and keeps the selection", async ({ page }) => {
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
        guards: { clear: async () => Promise.reject(new Error("app boom")) },
      });
      let result;
      try {
        result = await combo.clear();
      } catch (error) {
        result = `rejected: ${error.message}`;
      }
      return {
        result,
        guardErrors,
        unhandled,
        selected: Array.from(select.selectedOptions, (o) => o.value),
      };
    });
    // A rejected guard is an application error: it propagates to the
    // programmatic caller (unlike a voluntary `false` refusal) while the
    // generic guarderror event still fires and the selection is kept.
    expect(state.result).toBe("rejected: app boom");
    expect(state.guardErrors).toEqual([{ guard: "clear", message: "app boom" }]);
    expect(state.unhandled).toEqual([]);
    expect(state.selected).toEqual(["1"]);
  });
});

test.describe("Programmatic guard errors", () => {
  const IDENTITY_HTML = "/test/fixtures/identity.html";
  const MODERN = "Modern Popover + floating placement support is required";

  test.beforeEach(async ({ page }) => {
    await setup(page, IDENTITY_HTML);
  });

  test("a rejected guard rejects the programmatic caller", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice" multiple><option value="a" selected>A</option></select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const combo = Combobox.getOrCreateInstance(select, {
        guards: {
          remove: async () => {
            throw new Error("broken guard");
          },
        },
      });
      let emitted = 0;
      select.addEventListener("combobox:guarderror", () => emitted++);
      let resolved;
      try {
        resolved = await combo.remove("a");
      } catch (error) {
        resolved = `rejected: ${error.message}`;
      }
      const result = { resolved, emitted, selected: Array.from(select.selectedOptions, (o) => o.value) };
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state.resolved).toBe("rejected: broken guard");
    expect(state.emitted).toBe(1);
    expect(state.selected).toEqual(["a"]);
  });
});

test.describe("State revalidated after an async guard", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/test/fixtures/identity.html");
  });

  test("remove() never mutates an option that moved to another select meanwhile", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const source = document.createElement("select");
      source.multiple = true;
      source.add(new Option("A", "a", true, true));
      const other = document.createElement("select");
      other.multiple = true;
      document.body.append(source, other);
      let changes = 0;
      source.addEventListener("change", () => changes++);
      let finish;
      const combo = new Combobox(source, {
        guards: { remove: () => new Promise((resolve) => (finish = resolve)) },
      });
      const option = source.options[0];
      const pending = combo.remove(option);
      other.append(option);
      finish(true);
      return {
        result: await pending,
        stillSelected: option.selected,
        other: [...other.selectedOptions].map((entry) => entry.value),
        changes,
      };
    });
    expect(state).toEqual({ result: false, stillSelected: true, other: ["a"], changes: 0 });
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
      const external = new Option("New", "New");
      source.add(external);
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

  test("clear() resolves false when the selection emptied during its guard", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const source = document.createElement("select");
      source.multiple = true;
      source.add(new Option("A", "a", true, true));
      document.body.append(source);
      let changes = 0;
      source.addEventListener("change", () => changes++);
      let finish;
      const combo = new Combobox(source, {
        guards: { clear: () => new Promise((resolve) => (finish = resolve)) },
      });
      const pending = combo.clear();
      source.options[0].selected = false;
      finish(true);
      return { result: await pending, changes };
    });
    expect(state).toEqual({ result: false, changes: 0 });
  });
});

test("a reentrant beforeselect selection is authoritative and respects maxItems", async ({ page }) => {
  await setup(page, "/test/fixtures/features.html");
  test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
  const state = await page.evaluate(() => {
    const select = document.getElementById("twinlabels");
    const combo = Combobox.getOrCreateInstance(select, { maxItems: 1 });
    select.addEventListener("combobox:beforeselect", (event) => {
      if (event.detail.item.value === "a") combo.select("b");
    });
    const accepted = combo.select("a");
    return { accepted, values: [...select.selectedOptions].map((option) => option.value) };
  });
  // A is superseded by B: it must not mutate the selection, and the cap holds.
  expect(state.accepted).toBe(false);
  expect(state.values).toEqual(["b"]);
});
