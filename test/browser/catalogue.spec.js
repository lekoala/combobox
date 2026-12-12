import { expect, test } from "@playwright/test";
import { modernSupported, setup } from "./helpers.js";

test.describe("Catalogue identity and adoption", () => {
  const IDENTITY_HTML = "/test/fixtures/identity.html";
  const MODERN = "Modern Popover + floating placement support is required";

  test.beforeEach(async ({ page }) => {
    await setup(page, IDENTITY_HTML);
  });

  test("setOptions preserves selected node identity, metadata and reset baseline", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const tick = () => new Promise((resolve) => setTimeout(resolve, 30));
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice" multiple><option value="a" data-meta="keep">Alpha</option></select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const combo = Combobox.getOrCreateInstance(select);
      combo.select("a");
      const original = select.options[0];
      combo.setOptions([{ value: "b", label: "Beta" }]);
      const kept = select.options[0];
      const result = {
        sameNode: original === kept,
        metadata: kept.dataset.meta ?? null,
        defaultSelected: kept.defaultSelected,
        values: combo.getSelectedValues(),
      };
      form.reset();
      await tick();
      result.afterReset = combo.getSelectedValues();
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state.sameNode).toBe(true);
    expect(state.metadata).toBe("keep");
    expect(state.defaultSelected).toBe(false);
    expect(state.values).toEqual(["a"]);
    expect(state.afterReset).toEqual([]);
  });

  test("addOption/select adopt a detached or foreign option node for real", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(() => {
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice" multiple><option value="a">A</option></select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const other = document.createElement("select");
      other.multiple = true;
      other.innerHTML = `<option value="f">Foreign</option>`;
      document.body.append(other);
      const combo = Combobox.getOrCreateInstance(select);

      const detached = new Option("Detached", "d");
      combo.addOption({ value: "d", label: "Detached", option: detached });
      const detachedInSelect = detached.closest("select") === select;

      const foreign = other.options[0];
      combo.addOption({ value: "f", label: "Foreign", option: foreign });
      const foreignMoved = foreign.closest("select") === select && other.options.length === 0;

      const viaSelect = new Option("ViaSelect", "v");
      const selectedViaSelect = combo.select({ value: "v", label: "ViaSelect", option: viaSelect });
      const viaSelectLanded = viaSelect.closest("select") === select && viaSelect.selected;

      const result = {
        detachedInSelect,
        foreignMoved,
        selectedViaSelect,
        viaSelectLanded,
        values: combo.getSelectedValues(),
      };
      combo.dispose();
      form.remove();
      other.remove();
      return result;
    });

    expect(state.detachedInSelect).toBe(true);
    expect(state.foreignMoved).toBe(true);
    expect(state.selectedViaSelect).toBe(true);
    expect(state.viaSelectLanded).toBe(true);
    expect(state.values).toEqual(["v"]);
  });

  test("addOption does not import live selection from an external option", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(() => {
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice" multiple><option value="a" selected>Alpha</option></select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const events = { beforeselect: 0, input: 0, change: 0, select: 0 };
      select.addEventListener("combobox:beforeselect", () => events.beforeselect++);
      select.addEventListener("combobox:select", () => events.select++);
      select.addEventListener("input", () => events.input++);
      select.addEventListener("change", () => events.change++);
      const combo = Combobox.getOrCreateInstance(select, { maxItems: 1 });

      const external = new Option("Beta", "b", false, true);
      combo.addOption({ value: "b", label: "Beta", option: external });
      const result = {
        values: combo.getSelectedValues(),
        catalogue: Array.from(select.options, (option) => option.value),
        externalSelected: external.selected,
        formData: new FormData(form).getAll("choice"),
        events,
      };
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state).toEqual({
      values: ["a"],
      catalogue: ["a", "b"],
      externalSelected: false,
      formData: ["a"],
      events: { beforeselect: 0, input: 0, change: 0, select: 0 },
    });
  });

  test("addOption preserves the state of an option already owned by the source", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(() => {
      const select = document.createElement("select");
      select.multiple = true;
      select.append(new Option("Alpha", "a", false, true));
      document.body.append(select);
      const existing = select.options[0];
      const combo = Combobox.getOrCreateInstance(select);
      combo.addOption({ value: "a", label: "Alpha", option: existing });
      const result = {
        selected: existing.selected,
        options: select.options.length,
        values: combo.getSelectedValues(),
      };
      combo.dispose();
      select.remove();
      return result;
    });

    expect(state).toEqual({ selected: true, options: 1, values: ["a"] });
  });

  test("an adopted external node keeps the browser's implicit first single selection", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(() => {
      const select = document.createElement("select");
      document.body.append(select);
      const events = { beforeselect: 0, input: 0, change: 0, select: 0 };
      select.addEventListener("combobox:beforeselect", () => events.beforeselect++);
      select.addEventListener("combobox:select", () => events.select++);
      select.addEventListener("input", () => events.input++);
      select.addEventListener("change", () => events.change++);
      const combo = Combobox.getOrCreateInstance(select);
      const external = new Option("Alpha", "a", false, true);
      combo.addOption({ value: "a", label: "Alpha", option: external });
      const result = {
        value: select.value,
        selected: external.selected,
        input: combo.input.value,
        values: combo.getSelectedValues(),
        events,
      };
      combo.dispose();
      select.remove();
      return result;
    });

    expect(state).toEqual({
      value: "a",
      selected: true,
      input: "Alpha",
      values: ["a"],
      events: { beforeselect: 0, input: 0, change: 0, select: 0 },
    });
  });

  test("setOptions preserves distinct same-label optgroups for selected option identities", async ({
    page,
  }) => {
    const state = await page.evaluate(() => {
      const select = document.createElement("select");
      select.multiple = true;
      const enabled = document.createElement("optgroup");
      enabled.label = "Same";
      enabled.append(new Option("A", "a", true, true));
      const disabled = document.createElement("optgroup");
      disabled.label = "Same";
      disabled.disabled = true;
      disabled.append(new Option("B", "b", true, true));
      select.append(enabled, disabled);
      document.body.append(select);
      const options = [...select.selectedOptions];
      const combo = new Combobox(select);
      combo.setOptions([]);
      return {
        groups: [...select.querySelectorAll("optgroup")].map((group) => ({
          sameEnabled: group === enabled,
          sameDisabled: group === disabled,
          disabled: group.disabled,
          values: [...group.children].map((option) => option.value),
        })),
        optionsKept: options.every((option) => option.closest("select") === select),
      };
    });
    expect(state).toEqual({
      groups: [
        { sameEnabled: true, sameDisabled: false, disabled: false, values: ["a"] },
        { sameEnabled: false, sameDisabled: true, disabled: true, values: ["b"] },
      ],
      optionsKept: true,
    });
  });
});
