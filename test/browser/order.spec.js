import { expect, test } from "@playwright/test";
import { modernSupported, setup } from "./helpers.js";

test.describe("Selection order", () => {
  const ORDER_HTML = "/test/fixtures/order.html";

  function control(id) {
    return `#${id} + .cb-control`;
  }

  test.beforeEach(async ({ page }) => {
    await setup(page, ORDER_HTML);
  });

  test("default source order keeps chips, move() and FormData in native selected order", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    await page.evaluate(() => {
      Combobox.getOrCreateInstance(document.getElementById("sourceordered"));
    });

    const input = page.locator(`${control("sourceordered")} .cb-input`);
    await input.fill("Four");
    await page.locator(".cb-popover:visible .cb-option", { hasText: "Four" }).click();
    await page.waitForTimeout(40);

    const state = await page.evaluate(() => {
      const select = document.getElementById("sourceordered");
      const combo = Combobox.getInstance(select);
      return {
        chips: Array.from(document.querySelectorAll("#sourceordered + .cb-control .cb-chip")).map(
          (chip) => chip.dataset.value,
        ),
        values: combo.getSelectedValues(),
        moved: combo.move("1", 0),
        catalogue: Array.from(select.options, (o) => o.value),
        formData: new FormData(document.getElementById("source-form")).getAll("sourceordered[]"),
      };
    });

    expect(state.chips).toEqual(["1", "2", "3", "4"]);
    expect(state.values).toEqual(["1", "2", "3", "4"]);
    expect(state.moved).toBe(false);
    expect(state.catalogue).toEqual(["1", "2", "3", "4"]);
    expect(state.formData).toEqual(["1", "2", "3", "4"]);
  });

  test("ordered mode records the click sequence; catalogue and result order stay distinct", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    await page.evaluate(() => {
      Combobox.getOrCreateInstance(document.getElementById("ordered"), {
        selectionOrder: "selected",
        sort: (a, b) => (a.value === "c" ? -1 : b.value === "c" ? 1 : 0),
      });
    });

    const input = page.locator(`${control("ordered")} .cb-input`);
    for (const label of ["Beta", "Gamma"]) {
      await input.fill(label);
      await page.locator(".cb-popover:visible .cb-option", { hasText: label }).click();
      await page.waitForTimeout(30);
    }

    const state = await page.evaluate(() => {
      const select = document.getElementById("ordered");
      const combo = Combobox.getInstance(select);
      return {
        chips: Array.from(document.querySelectorAll("#ordered + .cb-control .cb-chip")).map(
          (chip) => chip.dataset.value,
        ),
        values: combo.getSelectedValues(),
        catalogue: Array.from(select.options, (o) => o.value),
      };
    });

    expect(state.chips).toEqual(["a", "b", "c"]);
    expect(state.values).toEqual(["a", "b", "c"]);
    expect(state.catalogue).toEqual(["a", "b", "c", "d"]);
  });

  test("move() reorders chips and fires beforereorder/reorder; a canceled beforedefreorder pins the order", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(() => {
      const select = document.getElementById("ordered");
      const reorders = [];
      select.addEventListener("combobox:reorder", (event) =>
        reorders.push({
          value: event.detail.value,
          from: event.detail.from,
          to: event.detail.to,
          values: event.detail.values,
        }),
      );
      const combo = Combobox.getOrCreateInstance(select, { selectionOrder: "selected" });
      combo.select("b");

      const moved = combo.move("b", 0);
      const catalogueAfterMove = Array.from(select.options, (o) => o.value);

      select.addEventListener("combobox:beforereorder", (event) => event.preventDefault());
      const canceled = combo.move("b", 1);

      return {
        moved,
        valuesAfterMove: combo.getSelectedValues(),
        catalogueAfterMove,
        reorders,
        canceled,
        valuesAfterCancel: combo.getSelectedValues(),
      };
    });

    expect(state.moved).toBe(true);
    expect(state.valuesAfterMove).toEqual(["b", "a"]);
    expect(state.catalogueAfterMove).toEqual(["a", "b", "c", "d"]);
    expect(state.reorders).toEqual([{ value: "b", from: 1, to: 0, values: ["b", "a"] }]);
    expect(state.canceled).toBe(false);
    expect(state.valuesAfterCancel).toEqual(["b", "a"]);
  });

  test("move() no-ops return false and emit nothing", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(() => {
      const select = document.getElementById("ordered");
      const reorders = [];
      select.addEventListener("combobox:reorder", () => reorders.push(1));
      const combo = Combobox.getOrCreateInstance(select, { selectionOrder: "selected" });
      combo.select("b"); // order: a, b
      return {
        unknown: combo.move("zzz", 0),
        unselected: combo.move("d", 0),
        noopStart: combo.move("a", 0),
        noopCurrent: combo.move("b", 1),
        reorders,
      };
    });

    expect(state.unknown).toBe(false);
    expect(state.unselected).toBe(false);
    expect(state.noopStart).toBe(false);
    expect(state.noopCurrent).toBe(false);
    expect(state.reorders).toEqual([]);
  });

  test("Alt+Arrow and Alt+Home/End reorder a focused chip, keep focus and announce position", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(() => {
      const select = document.getElementById("ordered");
      const reorders = [];
      select.addEventListener("combobox:reorder", (event) => reorders.push(event.detail.values.join("")));
      const combo = Combobox.getOrCreateInstance(select, { selectionOrder: "selected" });
      combo.select("b");
      combo.select("c"); // order: a, b, c

      const chip = (value) =>
        Array.from(document.querySelectorAll("#ordered + .cb-control .cb-chip")).find(
          (candidate) => candidate.dataset.value === value,
        );
      const press = (key, value) => {
        const target = chip(value);
        target.focus();
        target.dispatchEvent(
          new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true }),
        );
        return {
          values: combo.getSelectedValues(),
          focused: document.activeElement?.dataset?.value ?? null,
          status: document.querySelector(".cb-status")?.textContent ?? "",
        };
      };

      const results = [
        { key: "ArrowLeft", value: "c" },
        { key: "Home", value: "c" },
        { key: "End", value: "c" },
        { key: "ArrowRight", value: "a" },
      ].map(({ key, value }) => ({ key, ...press(key, value) }));

      return {
        results,
        reorders,
        catalogue: Array.from(select.options, (o) => o.value),
      };
    });

    const [left, home, end, right] = state.results;
    expect(left.values).toEqual(["a", "c", "b"]);
    expect(left.focused).toBe("c");
    expect(left.status).toBe("Gamma position 2 of 3");

    expect(home.values).toEqual(["c", "a", "b"]);
    expect(home.focused).toBe("c");
    expect(home.status).toBe("Gamma position 1 of 3");

    expect(end.values).toEqual(["a", "b", "c"]);
    expect(end.focused).toBe("c");
    expect(end.status).toBe("Gamma position 3 of 3");

    expect(right.values).toEqual(["b", "a", "c"]);
    expect(right.focused).toBe("a");
    expect(right.status).toBe("Alpha position 2 of 3");

    expect(state.reorders).toEqual(["acb", "cab", "abc", "bac"]);
    expect(state.catalogue).toEqual(["a", "b", "c", "d"]);
  });

  test("reorder gesture consumes only real moves and leaves source mode native", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(() => {
      const ordered = document.getElementById("ordered");
      const reorders = [];
      ordered.addEventListener("combobox:reorder", () => reorders.push(1));
      const combo = Combobox.getOrCreateInstance(ordered, { selectionOrder: "selected" });
      combo.select("b"); // order: a, b

      const chip = (value) =>
        Array.from(document.querySelectorAll("#ordered + .cb-control .cb-chip")).find(
          (candidate) => candidate.dataset.value === value,
        );
      // Alt+ArrowLeft on the first chip cannot move: no reorder, focus kept.
      chip("a").focus();
      chip("a").dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true, cancelable: true }),
      );
      const orderedFocused = document.activeElement?.dataset?.value ?? null;

      const src = document.getElementById("sourceordered");
      const srcCombo = Combobox.getOrCreateInstance(src);
      const srcChip = Array.from(document.querySelectorAll("#sourceordered + .cb-control .cb-chip"))[0];
      srcChip.focus();
      srcChip.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true }),
      );

      return {
        values: combo.getSelectedValues(),
        focused: orderedFocused,
        status: document.querySelector(".cb-status")?.textContent ?? "",
        reorders,
        srcValues: srcCombo.getSelectedValues(),
      };
    });

    expect(state.values).toEqual(["a", "b"]);
    expect(state.focused).toBe("a");
    expect(state.status).toBe("");
    expect(state.reorders).toEqual([]);
    expect(state.srcValues).toEqual(["1", "2", "3"]);
  });

  test("ordered FormData repeats values in explicit selection order", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(() => {
      const select = document.getElementById("ordered");
      const combo = Combobox.getOrCreateInstance(select, { selectionOrder: "selected" });
      combo.select("b");
      combo.move("b", 0);
      return {
        selected: combo.getSelectedValues(),
        formData: new FormData(document.getElementById("order-form")).getAll("ordered[]"),
      };
    });

    expect(state.selected).toEqual(["b", "a"]);
    expect(state.formData).toEqual(["b", "a"]);
  });

  test("remove then re-add appends at the end of the selection sequence", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(async () => {
      const select = document.getElementById("ordered");
      const combo = Combobox.getOrCreateInstance(select, { selectionOrder: "selected" });
      combo.select("b");
      combo.select("c"); // a, b, c
      combo.remove("b"); // a, c
      combo.select("b"); // a, c, b
      return {
        values: combo.getSelectedValues(),
        chips: Array.from(document.querySelectorAll("#ordered + .cb-control .cb-chip")).map(
          (chip) => chip.dataset.value,
        ),
        catalogue: Array.from(select.options, (o) => o.value),
      };
    });

    expect(state.values).toEqual(["a", "c", "b"]);
    expect(state.chips).toEqual(["a", "c", "b"]);
    expect(state.catalogue).toEqual(["a", "b", "c", "d"]);
  });

  test.describe("Native value events on reorder", () => {
    test.beforeEach(async ({ page }) => {
      test.skip(!(await modernSupported(page)), "Modern Popover support is required");
    });

    test("move emits native value events for changed submission order, with veto and no-op silence", async ({
      page,
    }) => {
      const state = await page.evaluate(() => {
        const source = document.getElementById("sourceordered");
        const combo = new Combobox(source, { selectionOrder: "selected" });
        const events = [];
        for (const type of ["input", "change"])
          source.addEventListener(type, () =>
            events.push([type, new FormData(source.form).getAll(source.name)]),
          );
        combo.move("2", 0);
        const noop = combo.move("2", 0);
        source.addEventListener("combobox:beforereorder", (event) => event.preventDefault(), { once: true });
        const veto = combo.move("1", 0);
        return {
          events,
          noop,
          veto,
          values: combo.getSelectedValues(),
          nativeOrder: [...source.options].map((option) => option.value),
        };
      });
      expect(state).toEqual({
        events: [
          ["input", ["2", "1", "3"]],
          ["change", ["2", "1", "3"]],
        ],
        noop: false,
        veto: false,
        values: ["2", "1", "3"],
        nativeOrder: ["1", "2", "3", "4"],
      });
    });

    test("moving equal-valued choices preserves identity without emitting unchanged value events", async ({
      page,
    }) => {
      const state = await page.evaluate(() => {
        const source = document.createElement("select");
        source.multiple = true;
        source.append(new Option("First", "same", true, true), new Option("Second", "same", true, true));
        document.body.append(source);
        const second = source.options[1];
        const combo = new Combobox(source, { selectionOrder: "selected" });
        const events = [];
        for (const type of ["input", "change"]) source.addEventListener(type, () => events.push(type));
        const moved = combo.move(second, 0);
        return { moved, events, labels: combo.getSelectedItems().map((item) => item.label) };
      });
      expect(state).toEqual({ moved: true, events: [], labels: ["Second", "First"] });
    });
  });
});

test.describe("Invalid reorder targets", () => {
  const IDENTITY_HTML = "/test/fixtures/identity.html";
  const MODERN = "Modern Popover + floating placement support is required";

  test.beforeEach(async ({ page }) => {
    await setup(page, IDENTITY_HTML);
  });

  test("move(value, NaN) refuses instead of moving to the head", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(() => {
      const form = document.createElement("form");
      form.innerHTML = `<select name="order" multiple>
      <option value="a" selected>A</option>
      <option value="b" selected>B</option>
      <option value="c" selected>C</option>
    </select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const combo = Combobox.getOrCreateInstance(select, { selectionOrder: "selected" });
      let reorderEvents = 0;
      select.addEventListener("combobox:reorder", () => reorderEvents++);
      const moved = combo.move("c", Number("x"));
      const result = { moved, values: combo.getSelectedValues(), reorderEvents };
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state.moved).toBe(false);
    expect(state.values).toEqual(["a", "b", "c"]);
    expect(state.reorderEvents).toBe(0);
  });

  test("move() reports integer positions for fractional targets and refuses fractional no-ops", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(() => {
      const form = document.createElement("form");
      form.innerHTML = `<select name="order" multiple>
      <option value="a" selected>A</option>
      <option value="b" selected>B</option>
      <option value="c" selected>C</option>
    </select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const combo = Combobox.getOrCreateInstance(select, { selectionOrder: "selected" });
      const reorders = [];
      select.addEventListener("combobox:reorder", (event) =>
        reorders.push({ from: event.detail.from, to: event.detail.to, values: event.detail.values }),
      );
      const fractionalNoop = combo.move("a", 0.5);
      const moved = combo.move("c", 1.5);
      const result = { fractionalNoop, moved, values: combo.getSelectedValues(), reorders };
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state).toEqual({
      fractionalNoop: false,
      moved: true,
      values: ["a", "c", "b"],
      reorders: [{ from: 2, to: 1, values: ["a", "c", "b"] }],
    });
  });
});

test.describe("Reorder model ownership", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/test/fixtures/order.html");
  });

  test("move() follows external selections and refuses a foreign or detached option", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(() => {
      const select = document.getElementById("ordered");
      const combo = Combobox.getOrCreateInstance(select, { selectionOrder: "selected" });
      let reorders = 0;
      select.addEventListener("combobox:reorder", () => reorders++);

      // Selected behind the engine's back (no change event, no refresh).
      select.querySelector('option[value="c"]').selected = true;
      const reported = combo.getSelectedValues();
      const movedExternal = combo.move("c", 0);
      const afterExternal = combo.getSelectedValues();

      const foreign = document.createElement("select");
      foreign.multiple = true;
      const moving = select.querySelector('option[value="a"]');
      foreign.append(moving);
      moving.selected = true;
      const movedForeign = combo.move(moving, 0);
      const detached = new Option("X", "x", true, true);
      const movedDetached = combo.move(detached, 0);

      return { reported, movedExternal, afterExternal, movedForeign, movedDetached, reorders };
    });

    expect(state.reported).toEqual(["a", "c"]);
    expect(state.movedExternal).toBe(true);
    expect(state.afterExternal).toEqual(["c", "a"]);
    expect(state.movedForeign).toBe(false);
    expect(state.movedDetached).toBe(false);
    expect(state.reorders).toBe(1);
  });

  test("native fallback has no ordering model: move() refuses and values follow native order", async ({
    page,
  }) => {
    const state = await page.evaluate(() => {
      const select = document.getElementById("ordered");
      const combo = new Combobox(select, { mode: "fallback", selectionOrder: "selected" });
      combo.select("c");
      const moved = combo.move("c", 0);
      return {
        moved,
        values: combo.getSelectedValues(),
        submitted: new FormData(select.form).getAll(select.name),
      };
    });

    expect(state.moved).toBe(false);
    expect(state.values).toEqual(["a", "c"]);
    expect(state.submitted).toEqual(["a", "c"]);
  });
});
