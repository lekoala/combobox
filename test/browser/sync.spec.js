import { expect, test } from "@playwright/test";
import { modernSupported, setup } from "./helpers.js";

test.describe("external sync()", () => {
  const FEATURES = "/test/fixtures/sources.html";

  function init(page, id, options) {
    return page.evaluate(
      ([id, options]) => Combobox.getOrCreateInstance(document.getElementById(id), options),
      [id, options],
    );
  }

  test.beforeEach(async ({ page }) => {
    await setup(page, FEATURES);
  });

  test("sync() reflects externally added and removed options", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    await init(page, "syncs");

    const state = await page.evaluate(() => {
      const combo = Combobox.getInstance(document.getElementById("syncs"));
      const select = document.getElementById("syncs");
      select.append(new Option("Four", "4"));
      combo.sync();
      const added = combo.filteredItems.some((item) => item.value === "4");

      select.querySelector('option[value="4"]').selected = true;
      combo.sync();
      const selectedAfterSelect = combo.getSelectedValues();
      const chipsAfterSelect = Array.from(document.querySelectorAll(".cb-chip")).map((chip) =>
        chip.getAttribute("data-value"),
      );

      select.querySelector('option[value="4"]').remove();
      combo.sync();
      const chipsAfterRemove = Array.from(document.querySelectorAll(".cb-chip")).map((chip) =>
        chip.getAttribute("data-value"),
      );
      return { added, selectedAfterSelect, chipsAfterSelect, chipsAfterRemove };
    });

    expect(state.added).toBe(true);
    expect(state.selectedAfterSelect).toContain("4");
    expect(state.chipsAfterSelect).toContain("4");
    expect(state.chipsAfterRemove).toEqual(["1"]);
  });

  test("removing an unselected option leaves the selection model untouched", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    const state = await page.evaluate(() => {
      const select = document.getElementById("syncs");
      const combo = Combobox.getOrCreateInstance(select);
      select.append(new Option("Four", "4"));
      combo.sync();

      // Remove the unselected catalogue option directly from the DOM.
      select.querySelector('option[value="4"]').remove();
      combo.sync();

      return {
        selection: combo.getSelectedValues(),
        chips: Array.from(document.querySelectorAll(".cb-chip")).map((chip) =>
          chip.getAttribute("data-value"),
        ),
        catalogue: Array.from(select.options, (o) => o.value),
        nativeSelected: Array.from(select.selectedOptions, (o) => o.value),
      };
    });

    expect(state.selection).toEqual(["1"]);
    expect(state.chips).toEqual(["1"]);
    expect(state.catalogue).toEqual(["1", "2", "3"]);
    expect(state.nativeSelected).toEqual(["1"]);
  });

  test("sync() drops transient results back to the source catalogue", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    const state = await page.evaluate(() => {
      const combo = Combobox.getOrCreateInstance(document.getElementById("syncs"));
      combo.setResults([{ value: "x", label: "Transient" }]);
      combo.applyFilter("", { show: false });
      const during = combo.filteredItems.map((item) => item.value);
      combo.sync();
      return { during, after: combo.filteredItems.map((item) => item.value) };
    });
    expect(state.during).toEqual(["x"]);
    // The picker excludes the already-selected "1" for a multiple select.
    expect(state.after.sort()).toEqual(["2", "3"]);
  });

  test("selectionOrder=selected reconciles externally selected options in native order", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    await page.evaluate(() => {
      const select = document.getElementById("syncs");
      Combobox.getOrCreateInstance(select, { selectionOrder: "selected" });
      select.querySelector('option[value="3"]').selected = true;
      Combobox.getInstance(select).sync();
    });
    const order = await page.evaluate(() =>
      Combobox.getInstance(document.getElementById("syncs")).getSelectedValues(),
    );
    expect(order).toEqual(["1", "3"]);
  });

  test("sync() reflects disabled/required/readonly toggled after init", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    const state = await page.evaluate(() => {
      const dis = document.getElementById("dis");
      const disCombo = Combobox.getOrCreateInstance(dis);
      dis.disabled = false;
      disCombo.sync();
      const enabled = !disCombo.input.disabled;

      const req = document.getElementById("req");
      const reqCombo = Combobox.getOrCreateInstance(req);
      req.required = false;
      reqCombo.sync();
      const requiredGone = !reqCombo.input.hasAttribute("aria-required");
      return { enabled, requiredGone };
    });
    expect(state.enabled).toBe(true);
    expect(state.requiredGone).toBe(true);
  });
});

test.describe("explicit source synchronization contract", () => {
  const FEATURES = "/test/fixtures/sources.html";

  function control(id) {
    return `#${id} + .cb-control .cb-input`;
  }

  function init(page, id, options) {
    return page.evaluate(
      ([id, options]) => Combobox.getOrCreateInstance(document.getElementById(id), options),
      [id, options],
    );
  }

  test.beforeEach(async ({ page }) => {
    await setup(page, FEATURES);
  });

  test("external catalogue mutations are not adopted before explicit sync()", async ({ page }) => {
    await init(page, "syncs");
    const state = await page.evaluate(async () => {
      const combo = Combobox.getInstance(document.getElementById("syncs"));
      const before = combo.filteredItems.length;
      document.getElementById("syncs").append(new Option("Unobserved", "unobserved"));
      await new Promise((resolve) => setTimeout(resolve, 80));
      const afterMutation = combo.filteredItems.length;
      combo.sync();
      return { before, afterMutation, afterSync: combo.filteredItems.length };
    });
    expect(state.afterMutation).toBe(state.before);
    expect(state.afterSync).toBe(state.before + 1);
  });

  test("accessible-name changes use refresh() without clearing transient results", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    const state = await page.evaluate(() => {
      const select = document.getElementById("syncs");
      const combo = Combobox.getOrCreateInstance(select);
      combo.setResults([{ value: "remote", label: "Remote result" }]).applyFilter("");
      select.setAttribute("aria-labelledby", "updated-heading");
      combo.refresh();
      return {
        results: combo.results?.map((item) => item.value),
        rows: combo.filteredItems.map((item) => item.value),
        labelledBy: combo.input.getAttribute("aria-labelledby"),
      };
    });
    expect(state).toEqual({
      results: ["remote"],
      rows: ["remote"],
      labelledBy: "updated-heading",
    });
  });

  test("sync() covers structure and attributes; programmatic selection never syncs implicitly", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    const state = await page.evaluate(async () => {
      const select = document.getElementById("syncs");
      const combo = Combobox.getOrCreateInstance(select);
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

      select.append(new Option("Four", "4"));
      combo.sync();
      const listHasFour = combo.filteredItems.some((item) => item.value === "4");

      select.required = true;
      combo.sync();
      const requiredReflected = combo.input.getAttribute("aria-required") === "true";

      select.querySelector('option[value="2"]').selected = true;
      await wait(80);
      const chipsBeforeSync = Array.from(document.querySelectorAll(".cb-chip")).map((chip) =>
        chip.getAttribute("data-value"),
      );

      combo.sync();
      const chipsAfterSync = Array.from(document.querySelectorAll(".cb-chip")).map((chip) =>
        chip.getAttribute("data-value"),
      );
      return { listHasFour, requiredReflected, chipsBeforeSync, chipsAfterSync };
    });
    expect(state.listHasFour).toBe(true);
    expect(state.requiredReflected).toBe(true);
    expect(state.chipsBeforeSync).toEqual(["1"]);
    expect(state.chipsAfterSync).toContain("2");
  });

  test("addOption() is a public synchronous catalogue mutation and projects once", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    const state = await page.evaluate(async () => {
      const select = document.getElementById("syncs");
      const combo = Combobox.getOrCreateInstance(select);
      let renders = 0;
      const replaceChildren = combo.listbox.replaceChildren;
      combo.listbox.replaceChildren = (...nodes) => {
        renders++;
        return replaceChildren.apply(combo.listbox, nodes);
      };
      combo.addOption({ value: "x", label: "Standalone" });
      return { renders, present: combo.filteredItems.some((item) => item.value === "x") };
    });
    expect(state.renders).toBe(1);
    expect(state.present).toBe(true);
  });

  test("addOption() projects the browser's implicit first selection", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    const state = await page.evaluate(() => {
      const select = document.createElement("select");
      document.body.append(select);
      const combo = Combobox.getOrCreateInstance(select);
      combo.addOption({ value: "a", label: "Alpha" });
      return {
        value: select.value,
        values: combo.getSelectedValues(),
        input: combo.input.value,
      };
    });
    expect(state).toEqual({ value: "a", values: ["a"], input: "Alpha" });
  });

  test("addOption() has no live-selection authority", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    const state = await page.evaluate(() => {
      const select = document.createElement("select");
      select.multiple = true;
      select.append(new Option("Alpha", "a", false, true));
      document.body.append(select);
      const beforeselects = [];
      select.addEventListener("combobox:beforeselect", () => beforeselects.push("beforeselect"));
      const combo = Combobox.getOrCreateInstance(select, { maxItems: 1 });
      // The pre-0.10 second argument is inert: catalogue enrichment never
      // bypasses the authorized select() mutation pipeline.
      combo.addOption({ value: "b", label: "Beta" }, { selected: true });
      return {
        values: combo.getSelectedValues(),
        catalogue: Array.from(select.options, (option) => option.value),
        beforeselects,
      };
    });
    expect(state).toEqual({ values: ["a"], catalogue: ["a", "b"], beforeselects: [] });
  });

  test("explicit sync while search is focused preserves focus and query", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    await init(page, "syncs");
    const input = page.locator(control("syncs"));
    await input.fill("Tw");
    await input.click();

    await page.evaluate(() => {
      const select = document.getElementById("syncs");
      for (let i = 0; i < 30; i++) select.append(new Option(`Extra ${i}`, `e${i}`));
      Combobox.getInstance(select).sync();
    });

    const state = await page.evaluate(() => ({
      focused: document.activeElement === document.querySelector("#syncs + .cb-control .cb-input"),
      query: document.querySelector("#syncs + .cb-control .cb-input").value,
      matches: Combobox.getInstance(document.getElementById("syncs")).filteredItems.filter((item) =>
        item.label.toLowerCase().includes("tw"),
      ).length,
    }));
    expect(state.focused).toBe(true);
    expect(state.query).toBe("Tw");
    expect(state.matches).toBeGreaterThan(0);
  });

  test("input+datalist uses explicit sync and relinks on dispose", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    const state = await page.evaluate(() => {
      const source = document.getElementById("city2");
      const combo = Combobox.getOrCreateInstance(source);
      const datalist = combo.datalist;

      const discoverableWhileEnhanced = document.getElementById("city2-list") === datalist;
      datalist.append(
        (() => {
          const option = document.createElement("option");
          option.value = "Namur";
          return option;
        })(),
      );
      const beforeSync = combo.filteredItems.some((item) => item.value === "Namur");
      combo.sync();
      const afterSync = combo.filteredItems.some((item) => item.value === "Namur");

      combo.dispose();
      const restoredInDocument = document.getElementById("city2-list") !== null;
      const listLinked = source.getAttribute("list") === "city2-list";
      const instanceGone = Combobox.getInstance(source) === null;
      return {
        discoverableWhileEnhanced,
        beforeSync,
        afterSync,
        restoredInDocument,
        listLinked,
        instanceGone,
      };
    });
    expect(state).toEqual({
      discoverableWhileEnhanced: true,
      beforeSync: false,
      afterSync: true,
      restoredInDocument: true,
      listLinked: true,
      instanceGone: true,
    });
  });
});
