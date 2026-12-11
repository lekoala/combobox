import { expect, test } from "@playwright/test";
import { modernSupported, setup } from "./helpers.js";

test.describe("Projection ownership", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/test/fixtures/features.html");
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
  });

  test("local selection, creation, removal, refresh and search each project once", async ({ page }) => {
    const state = await page.evaluate(() => {
      const select = document.getElementById("tags");
      const combo = new Combobox(select, { create: true });
      const counts = { list: 0, chips: 0 };
      const originals = new Map();
      const count = (element, key) => {
        const original = element.replaceChildren;
        originals.set(element, original);
        element.replaceChildren = (...nodes) => {
          counts[key]++;
          return original.apply(element, nodes);
        };
      };
      count(combo.listbox, "list");
      count(combo.chips, "chips");
      const sample = (operation) => {
        const before = { ...counts };
        operation();
        return { list: counts.list - before.list, chips: counts.chips - before.chips };
      };

      const selection = sample(() => combo.select("2"));
      combo.input.focus();
      combo.input.value = "plum";
      combo.input.dispatchEvent(new Event("input", { bubbles: true }));
      const creation = sample(() =>
        combo.input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
        ),
      );
      const removal = sample(() => combo.remove("2"));
      const refresh = sample(() => combo.refresh());
      const search = sample(() => void combo.search("app", { show: false }));
      for (const [element, original] of originals) element.replaceChildren = original;
      combo.dispose();
      return { selection, creation, removal, refresh, search };
    });

    expect(state.selection).toEqual({ list: 1, chips: 1 });
    expect(state.creation).toEqual({ list: 1, chips: 1 });
    expect(state.removal).toEqual({ list: 1, chips: 1 });
    expect(state.refresh).toEqual({ list: 1, chips: 1 });
    expect(state.search).toEqual({ list: 1, chips: 0 });
  });

  test("asynchronous creation projects its commit once after preparation", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const select = document.getElementById("tags");
      let release;
      const combo = new Combobox(select, {
        create: () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      });
      const counts = { list: 0, chips: 0 };
      for (const [key, element] of [
        ["list", combo.listbox],
        ["chips", combo.chips],
      ]) {
        const original = element.replaceChildren;
        element.replaceChildren = function (...nodes) {
          counts[key]++;
          return original.apply(this, nodes);
        };
      }
      combo.input.focus();
      combo.input.value = "created";
      combo.input.dispatchEvent(new Event("input", { bubbles: true }));
      combo.input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      counts.list = 0;
      counts.chips = 0;
      release(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const selected = Array.from(select.selectedOptions, (option) => option.value);
      combo.dispose();
      return { counts, selected };
    });
    expect(state).toEqual({ counts: { list: 1, chips: 1 }, selected: ["1", "created"] });
  });

  test("selection filter notification precedes native value notifications", async ({ page }) => {
    const state = await page.evaluate(() => {
      const select = document.getElementById("tags");
      const combo = new Combobox(select);
      const order = [];
      combo.input.addEventListener("filter", () => order.push("filter"));
      select.addEventListener("input", () => order.push("input"));
      select.addEventListener("change", () => order.push("change"));
      combo.select("2");
      combo.dispose();
      return order;
    });
    expect(state).toEqual(["filter", "input", "change"]);
  });

  test("a cancelled selection beforefilter supersedes a pending remote search without double projection", async ({
    page,
  }) => {
    const state = await page.evaluate(async () => {
      const select = document.getElementById("tags");
      let releaseLoad;
      const combo = new Combobox(select, {
        load: () =>
          new Promise((resolve) => {
            releaseLoad = resolve;
          }),
      });
      const counts = { list: 0, chips: 0, filters: 0 };
      for (const [key, element] of [
        ["list", combo.listbox],
        ["chips", combo.chips],
      ]) {
        const original = element.replaceChildren;
        element.replaceChildren = function (...nodes) {
          counts[key]++;
          return original.apply(this, nodes);
        };
      }
      combo.input.addEventListener("filter", () => counts.filters++);
      combo.input.addEventListener("beforefilter", (event) => {
        if (event.detail.reason !== "select") return;
        event.preventDefault();
        combo.setResults([{ value: "app", label: "Application" }]).applyFilter("", { show: false });
      });

      const pendingSearch = combo.search("remote", { show: false, reason: "api" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      counts.list = 0;
      counts.chips = 0;
      counts.filters = 0;
      combo.select("2");
      releaseLoad([{ value: "stale", label: "Stale" }]);
      await pendingSearch;
      await new Promise((resolve) => setTimeout(resolve, 0));
      const result = {
        counts,
        results: combo.results?.map((item) => item.value),
        filtered: combo.filteredItems.map((item) => item.value),
        selected: Array.from(select.selectedOptions, (option) => option.value),
      };
      combo.dispose();
      return result;
    });
    expect(state).toEqual({
      counts: { list: 1, chips: 1, filters: 1 },
      results: ["app"],
      filtered: ["app"],
      selected: ["1", "2"],
    });
  });

  test("synchronous blur creation projects and finalizes once", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const select = document.createElement("select");
      select.multiple = true;
      document.body.append(select);
      const combo = new Combobox(select, { create: true, createOnBlur: true });
      const counts = { list: 0, chips: 0 };
      for (const [key, element] of [
        ["list", combo.listbox],
        ["chips", combo.chips],
      ]) {
        const original = element.replaceChildren;
        element.replaceChildren = function (...nodes) {
          counts[key]++;
          return original.apply(this, nodes);
        };
      }
      const outside = document.createElement("button");
      document.body.append(outside);
      combo.input.focus();
      combo.show();
      combo.input.value = "created";
      counts.list = 0;
      counts.chips = 0;
      outside.focus();
      await new Promise((resolve) => setTimeout(resolve, 30));
      const result = {
        counts,
        open: combo.isOpen(),
        expanded: combo.input.getAttribute("aria-expanded"),
        selected: Array.from(select.selectedOptions, (option) => option.value),
      };
      combo.dispose();
      select.remove();
      outside.remove();
      return result;
    });
    expect(state).toEqual({
      counts: { list: 1, chips: 1 },
      open: false,
      expanded: "false",
      selected: ["created"],
    });
  });

  test("asynchronous blur creation projects and finalizes once", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const select = document.createElement("select");
      select.multiple = true;
      document.body.append(select);
      let release;
      const combo = new Combobox(select, {
        create: () =>
          new Promise((resolve) => {
            release = resolve;
          }),
        createOnBlur: true,
      });
      const counts = { list: 0, chips: 0 };
      for (const [key, element] of [
        ["list", combo.listbox],
        ["chips", combo.chips],
      ]) {
        const original = element.replaceChildren;
        element.replaceChildren = function (...nodes) {
          counts[key]++;
          return original.apply(this, nodes);
        };
      }
      const outside = document.createElement("button");
      document.body.append(outside);
      combo.input.focus();
      combo.show();
      combo.input.value = "created";
      outside.focus();
      await new Promise((resolve) => setTimeout(resolve, 20));
      counts.list = 0;
      counts.chips = 0;
      release(true);
      await new Promise((resolve) => setTimeout(resolve, 30));
      const result = {
        counts,
        open: combo.isOpen(),
        expanded: combo.input.getAttribute("aria-expanded"),
        selected: Array.from(select.selectedOptions, (option) => option.value),
      };
      combo.dispose();
      select.remove();
      outside.remove();
      return result;
    });
    expect(state).toEqual({
      counts: { list: 1, chips: 1 },
      open: false,
      expanded: "false",
      selected: ["created"],
    });
  });

  test("a change mutation during blur creation owns the final picker state", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const run = async (asyncCreate) => {
        const select = document.createElement("select");
        select.multiple = true;
        select.innerHTML = `<option value="other">Other</option>`;
        document.body.append(select);
        let release;
        const combo = new Combobox(select, {
          create: asyncCreate
            ? () =>
                new Promise((resolve) => {
                  release = resolve;
                })
            : true,
          createOnBlur: true,
        });
        let replaced = false;
        select.addEventListener("change", () => {
          if (replaced || !Array.from(select.selectedOptions, (option) => option.value).includes("created"))
            return;
          replaced = true;
          combo.select("other");
        });
        const outside = document.createElement("button");
        document.body.append(outside);
        combo.input.focus();
        combo.show();
        combo.input.value = "created";
        outside.focus();
        await new Promise((resolve) => setTimeout(resolve, 20));
        release?.(true);
        await new Promise((resolve) => setTimeout(resolve, 40));
        const result = {
          open: combo.isOpen(),
          selected: Array.from(select.selectedOptions, (option) => option.value),
        };
        combo.dispose();
        select.remove();
        outside.remove();
        return result;
      };
      return { sync: await run(false), async: await run(true) };
    });
    expect(state.sync).toEqual({ open: true, selected: ["other", "created"] });
    expect(state.async).toEqual({ open: true, selected: ["other", "created"] });
  });
});
