import { expect, test } from "@playwright/test";
import { modernSupported, setup } from "./helpers.js";

test.describe("Internal blur and async creation completion", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/test/fixtures/features.html");
    test.skip(!(await modernSupported(page)), "Modern Popover support is required");
  });

  test("a refused async creation clears loading without reopening a picker closed while pending", async ({
    page,
  }) => {
    const state = await page.evaluate(async () => {
      const source = document.getElementById("tags");
      let release;
      let started;
      const ready = new Promise((resolve) => {
        started = resolve;
      });
      const combo = new Combobox(source, {
        create: () =>
          new Promise((resolve) => {
            release = () => resolve(null);
            started();
          }),
      });
      combo.input.value = "New";
      await combo.search("New", { show: true });
      combo.input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      await ready;
      combo.hide();
      release();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return {
        open: combo.isOpen(),
        loadingRows: combo.listbox.querySelectorAll(".cb-loading").length,
        input: combo.input.value,
        values: [...source.selectedOptions].map((option) => option.value),
      };
    });
    expect(state).toEqual({ open: false, loadingRows: 0, input: "New", values: ["1"] });
  });

  test("a successful async creation does not reopen a picker closed with Escape while pending", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const source = document.getElementById("tags");
      window.releaseEscapeCreate = null;
      window.escapeCreateStarted = false;
      new Combobox(source, {
        create: (label) =>
          new Promise((resolve) => {
            window.escapeCreateStarted = true;
            window.releaseEscapeCreate = () => resolve({ value: label, label });
          }),
      });
    });
    const input = page.locator("#tags + .cb-control .cb-input");
    await input.pressSequentially("New");
    await input.press("Enter");
    await page.waitForFunction(() => window.escapeCreateStarted);
    await input.press("Escape");
    await page.waitForTimeout(20);
    const closed = await page.evaluate(() => !Combobox.getInstance(document.getElementById("tags")).isOpen());
    await page.evaluate(() => window.releaseEscapeCreate());
    await page.waitForTimeout(40);
    const state = await page.evaluate(() => {
      const combo = Combobox.getInstance(document.getElementById("tags"));
      return { open: combo.isOpen(), selected: combo.getSelectedValues(), input: combo.input.value };
    });
    expect(closed).toBe(true);
    expect(state).toEqual({ open: false, selected: ["1", "New"], input: "" });
  });

  test("a disabled created item is refused before materialization", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const source = document.getElementById("tags");
      const combo = new Combobox(source, {
        create: (label) => ({ value: label, label, disabled: true }),
      });
      const events = [];
      for (const type of ["input", "change", "combobox:create"])
        source.addEventListener(type, () => events.push(type));
      combo.input.value = "Blocked";
      await combo.search("Blocked", { show: true });
      combo.input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        options: Array.from(source.options, (option) => option.value),
        selected: Array.from(source.selectedOptions, (option) => option.value),
        formData: new FormData(source.form).getAll(source.name),
        input: combo.input.value,
        events,
      };
    });
    expect(state).toEqual({
      options: ["1", "2", "3"],
      selected: ["1"],
      formData: ["1"],
      input: "Blocked",
      events: [],
    });
  });

  for (const target of ["chip", "remove", "button"]) {
    test(`closed picker internal blur to ${target} keeps uncreated text`, async ({ page }) => {
      await page.evaluate(() => {
        const combo = new Combobox(document.getElementById("tags"), { create: true, createOnBlur: true });
        const button = document.createElement("button");
        button.type = "button";
        button.className = "internal-action";
        button.textContent = "Action";
        combo.control.append(button);
      });
      const input = page.locator("#tags + .cb-control .cb-input");
      await input.fill("ghost");
      await input.press("Escape");
      const selectors = { chip: ".cb-chip", remove: ".cb-chip-remove", button: ".internal-action" };
      const internal = page.locator(`#tags + .cb-control ${selectors[target]}`);
      await internal.focus();
      await expect(internal).toBeFocused();
      await expect(input).toHaveValue("ghost");
      await expect(page.locator('#tags option[value="ghost"]')).toHaveCount(0);
      await expect(page.locator("#tags option:checked")).toHaveAttribute("value", "1");
      await expect(page.locator(".cb-popover:visible")).toHaveCount(0);
    });
  }

  test("ArrowLeft from a closed picker keeps chip focus with createOnBlur", async ({ page }) => {
    await page.evaluate(
      () => new Combobox(document.getElementById("tags"), { create: true, createOnBlur: true }),
    );
    const input = page.locator("#tags + .cb-control .cb-input");
    await input.focus();
    await input.press("Escape");
    await input.press("ArrowLeft");
    await expect(page.locator("#tags + .cb-control .cb-chip")).toBeFocused();
    await expect(page.locator("#tags option:checked")).toHaveAttribute("value", "1");
  });

  for (const outcome of ["null", "reject", "abort", "veto", "invalid"]) {
    test(`async creation ${outcome} restores normal rows and preserves native selection`, async ({
      page,
    }) => {
      const state = await page.evaluate(async (outcome) => {
        const source = document.getElementById("tags");
        let release;
        let started;
        const ready = new Promise((resolve) => {
          started = resolve;
        });
        const errors = [];
        const native = [];
        source.addEventListener("combobox:createerror", (event) => errors.push(event.detail.error.message));
        for (const type of ["input", "change"]) source.addEventListener(type, () => native.push(type));
        if (outcome === "veto")
          source.addEventListener("combobox:beforeselect", (event) => event.preventDefault());
        const combo = new Combobox(source, {
          create: async () => {
            await new Promise((resolve) => {
              release = resolve;
              started();
            });
            if (outcome === "reject") throw new Error("Creation failed");
            if (outcome === "abort") throw new DOMException("Cancelled", "AbortError");
            if (outcome === "null") return null;
            return { value: outcome === "invalid" ? "" : "new", label: "New" };
          },
        });
        combo.input.value = "New";
        await combo.search("New", { show: true });
        combo.input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
        );
        await ready;
        const loadingDuring = !!combo.listbox.querySelector(".cb-loading");
        release();
        await new Promise((resolve) => setTimeout(resolve, 0));
        return {
          loadingDuring,
          loading: combo.loading,
          open: combo.isOpen(),
          loadingRows: combo.listbox.querySelectorAll(".cb-loading").length,
          rows: combo.listbox.children.length,
          input: combo.input.value,
          count: source.options.length,
          values: [...source.selectedOptions].map((option) => option.value),
          errors: errors.length,
          native,
        };
      }, outcome);
      expect(state).toEqual({
        loadingDuring: true,
        loading: false,
        open: true,
        loadingRows: 0,
        rows: 1,
        input: "New",
        count: 3,
        values: ["1"],
        errors: ["reject", "invalid"].includes(outcome) ? 1 : 0,
        native: [],
      });
    });
  }

  test("creation input cleanup precedes native and create notifications", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const source = document.getElementById("tags");
      const combo = new Combobox(source, { create: async (label) => ({ value: label, label }) });
      const input = combo.input;
      input.value = "New";
      await combo.search("New", { show: true });

      const events = [];
      const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      Object.defineProperty(input, "value", {
        get() {
          return descriptor.get.call(this);
        },
        set(value) {
          events.push({ type: "write", text: value });
          descriptor.set.call(this, value);
        },
      });
      for (const type of ["input", "change", "combobox:create"]) {
        source.addEventListener(type, () => events.push({ type, text: input.value }));
      }
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { events, values: [...source.selectedOptions].map((option) => option.value) };
    });
    expect(state.values).toEqual(["1", "New"]);
    const types = state.events.map((event) => event.type);
    expect(types.lastIndexOf("write")).toBeGreaterThanOrEqual(0);
    expect(types.indexOf("input")).toBeGreaterThan(types.lastIndexOf("write"));
    expect(types.slice(types.indexOf("input"))).toEqual(["input", "change", "combobox:create"]);
    expect(state.events.filter((event) => event.type !== "write").every((event) => event.text === "")).toBe(
      true,
    );
  });
});

test.describe("Creation decisions and interaction", () => {
  const FEATURES = "/test/fixtures/features.html";

  function control(id) {
    return `#${id} + .cb-control .cb-input`;
  }

  test.beforeEach(async ({ page }) => {
    await setup(page, FEATURES);
  });

  test("createOnBlur creates on real leave but never on chip removal", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    await page.evaluate(() => {
      Combobox.getOrCreateInstance(document.getElementById("tags"), {
        create: true,
        createOnBlur: true,
      });
    });

    const input = page.locator(control("tags"));
    await input.fill("plum");
    await page.locator("#blur-target").click();
    await page.waitForTimeout(40);

    const afterLeaf = await page.evaluate(() => ({
      selected: Array.from(document.getElementById("tags").selectedOptions, (o) => o.value),
    }));
    expect(afterLeaf.selected).toContain("plum");

    // Internal interaction (focus into the control subtree) must never
    // blur-create: it is a leave-internal transition, not a real leave.
    const remove = page.locator('.cb-chip[data-value="1"] .cb-chip-remove');
    await input.fill("ghost");
    await remove.focus();
    await page.waitForTimeout(40);
    const focusedInside = await page.evaluate(() => ({
      selected: Array.from(document.getElementById("tags").selectedOptions, (o) => o.value),
      hasGhost: Array.from(document.getElementById("tags").options, (o) => o.value).includes("ghost"),
    }));
    expect(focusedInside.selected).toContain("1");
    expect(focusedInside.hasGhost).toBe(false);

    await remove.click();
    await page.waitForTimeout(40);
    const afterRemoval = await page.evaluate(() => ({
      selected: Array.from(document.getElementById("tags").selectedOptions, (o) => o.value),
      hasGhost: Array.from(document.getElementById("tags").options, (o) => o.value).includes("ghost"),
    }));
    expect(afterRemoval.selected).not.toContain("1");
    expect(afterRemoval.hasGhost).toBe(false);
  });

  test("createOnBlur is blocked during IME composition", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    await page.evaluate(() => {
      Combobox.getOrCreateInstance(document.getElementById("tags"), {
        create: true,
        createOnBlur: true,
      });
    });

    const during = await page.evaluate(async () => {
      const select = document.getElementById("tags");
      const input = select.nextElementSibling.querySelector(".cb-input");
      document.body.tabIndex = -1;
      input.focus();
      input.dispatchEvent(new CompositionEvent("compositionstart"));
      input.value = "한글";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      document.body.focus();
      await new Promise((resolve) => setTimeout(resolve, 40));
      const hasCompositionToken = Array.from(select.options, (o) => o.value).includes("한글");
      input.dispatchEvent(new CompositionEvent("compositionend"));
      input.focus();
      document.body.focus();
      await new Promise((resolve) => setTimeout(resolve, 40));
      const hasRealToken = Array.from(select.options, (o) => o.value).includes("한글");
      return { hasCompositionToken, hasRealToken };
    });

    expect(during.hasCompositionToken).toBe(false);
    expect(during.hasRealToken).toBe(true);
  });

  test("createFilter refusal hides create and leaves Enter to the form", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    await page.evaluate(() => {
      const form = document.getElementById("form");
      form.dataset.submissions = "0";
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        form.dataset.submissions = String(Number(form.dataset.submissions) + 1);
      });
      Combobox.getOrCreateInstance(document.getElementById("tags"), {
        create: true,
        createFilter: (value) => value.trim().length > 2,
      });
    });

    const input = page.locator(control("tags"));
    const row = (text) => page.locator(".cb-popover:visible .cb-create", { hasText: text });

    await input.fill("xy");
    await expect(row("xy")).toHaveCount(0);
    await input.press("Enter");
    await page.waitForTimeout(40);
    let state = await page.evaluate(() => ({
      selected: Array.from(document.getElementById("tags").selectedOptions, (o) => o.value),
      submissions: document.getElementById("form").dataset.submissions,
    }));
    expect(state.selected).toEqual(["1"]);
    expect(state.submissions).toBe("1");

    await input.fill("xyz");
    await expect(row("xyz")).toHaveCount(1);
    await input.press("Enter");
    await page.waitForTimeout(40);
    state = await page.evaluate(() => ({
      selected: Array.from(document.getElementById("tags").selectedOptions, (o) => o.value),
    }));
    expect(state.selected).toContain("xyz");
  });

  test("async create shows a loading row and selects the resolved item", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(async () => {
      const select = document.getElementById("tags");
      const events = [];
      select.addEventListener("combobox:create", () => events.push("create"));
      select.addEventListener("input", () => events.push("input"));
      select.addEventListener("change", () => events.push("change"));

      let resolveCreate;
      const gate = new Promise((resolve) => (resolveCreate = resolve));
      const combo = Combobox.getOrCreateInstance(select, {
        create: async (label) => {
          await gate;
          return { value: label.toUpperCase(), label };
        },
      });
      const input = combo.input;
      input.focus();
      input.value = "plum";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));

      const during = {
        loadingRow: combo.listbox.querySelector(".cb-loading")?.textContent.trim() ?? null,
      };

      resolveCreate();
      await new Promise((resolve) => setTimeout(resolve, 40));

      return {
        during,
        selected: Array.from(select.selectedOptions, (o) => o.value),
        optionExists: !!select.querySelector('option[value="PLUM"]'),
        inputValue: input.value,
        events,
      };
    });

    expect(state.during.loadingRow).toBe("Loading…");
    expect(state.optionExists).toBe(true);
    expect(state.selected).toContain("PLUM");
    expect(state.inputValue).toBe("");
    expect(state.events).toEqual(["input", "change", "create"]);
  });

  test("a created option runs a single post-commit search", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(async () => {
      const tick = () => new Promise((resolve) => setTimeout(resolve, 30));
      const select = document.getElementById("tags");
      const combo = Combobox.getOrCreateInstance(select, { create: true });
      const input = combo.input;
      const searches = [];
      input.addEventListener("beforefilter", (event) => searches.push(`before:${event.detail.reason}`));
      input.addEventListener("filter", () => searches.push("filter"));

      input.focus();
      input.value = "Plum";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await tick();
      // Ignore the incremental search for the typed query: only the commit
      // transition after creation is under test.
      searches.length = 0;

      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await tick();
      return {
        searches,
        selected: Array.from(select.selectedOptions, (option) => option.value),
        inputValue: input.value,
      };
    });

    // One beforefilter + one filter, owned by the selection commit. The
    // creation cleanup must not start a second search ("create").
    expect(state.searches).toEqual(["before:select", "filter"]);
    expect(state.selected).toEqual(["1", "Plum"]);
    expect(state.inputValue).toBe("");
  });

  test("create rejection emits createerror and AbortError stays silent", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(async () => {
      const select = document.getElementById("tags");
      const errors = [];
      select.addEventListener("combobox:createerror", (event) =>
        errors.push({ label: event.detail.label, message: event.detail.error.message }),
      );
      const combo = Combobox.getOrCreateInstance(select, {
        create: async () => {
          throw new Error("boom");
        },
      });
      const input = combo.input;
      input.focus();
      input.value = "plum";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));

      const rejected = {
        errors,
        hasPlum: Array.from(select.options, (o) => o.value).includes("plum"),
        inputValue: input.value,
      };

      const abortSelect = document.createElement("select");
      abortSelect.multiple = true;
      abortSelect.innerHTML = `<option value="1" selected>One</option>`;
      document.body.append(abortSelect);
      const abortErrors = [];
      abortSelect.addEventListener("combobox:createerror", (event) =>
        abortErrors.push(event.detail.error.message),
      );
      const abortCombo = Combobox.getOrCreateInstance(abortSelect, {
        create: async () => {
          throw new DOMException("Aborted", "AbortError");
        },
      });
      const abortInput = abortCombo.input;
      abortInput.focus();
      abortInput.value = "ghost";
      abortInput.dispatchEvent(new Event("input", { bubbles: true }));
      abortInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 30));

      return {
        rejected,
        aborted: {
          errors: abortErrors,
          hasGhost: Array.from(abortSelect.options, (o) => o.value).includes("ghost"),
        },
      };
    });

    expect(state.rejected.errors).toEqual([{ label: "plum", message: "boom" }]);
    expect(state.rejected.hasPlum).toBe(false);
    expect(state.rejected.inputValue).toBe("plum");
    expect(state.aborted.errors).toEqual([]);
    expect(state.aborted.hasGhost).toBe(false);
  });

  test("beforecreate preventDefault blocks creation and keeps the query", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(async () => {
      const select = document.getElementById("tags");
      select.addEventListener("combobox:beforecreate", (event) => event.preventDefault());
      const combo = Combobox.getOrCreateInstance(select, { create: true });
      const input = combo.input;
      input.focus();
      input.value = "plum";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        hasPlum: Array.from(select.options, (o) => o.value).includes("plum"),
        inputValue: input.value,
      };
    });
    expect(state.hasPlum).toBe(false);
    expect(state.inputValue).toBe("plum");
  });

  test("blank and whitespace never create an option", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(async () => {
      const select = document.getElementById("tags");
      const combo = Combobox.getOrCreateInstance(select, { create: true });
      const input = combo.input;
      input.focus();
      input.value = "   ";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        hasWhitespace: Array.from(select.options, (o) => o.value).includes("   "),
        inputValue: input.value,
        selected: Array.from(select.selectedOptions, (o) => o.value),
      };
    });
    expect(state.hasWhitespace).toBe(false);
    expect(state.inputValue).toBe("   ");
    expect(state.selected).toEqual(["1"]);
  });

  test("case-insensitive existing label is selected, never duplicated", async ({ page }) => {
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
    const state = await page.evaluate(async () => {
      const select = document.getElementById("tags");
      select.querySelector('option[value="2"]').selected = false;
      const combo = Combobox.getOrCreateInstance(select, { create: true });
      const input = combo.input;
      input.focus();
      input.value = "BANANA";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        bananaSelected: Array.from(select.selectedOptions, (o) => o.value).includes("2"),
        bananaCount: Array.from(select.options, (o) => o.value).filter((v) => v === "2").length,
        hasDuplicate: Array.from(select.options, (o) => o.textContent.trim()).includes("BANANA"),
      };
    });
    expect(state.bananaSelected).toBe(true);
    expect(state.bananaCount).toBe(1);
    expect(state.hasDuplicate).toBe(false);
  });
});

test.describe("Creation resolution and idempotency", () => {
  const IDENTITY_HTML = "/test/fixtures/identity.html";
  const MODERN = "Modern Popover + floating placement support is required";

  test.beforeEach(async ({ page }) => {
    await setup(page, IDENTITY_HTML);
  });

  test("an already-selected match at maxItems is consumed without value events", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice" multiple>
        <option value="a" selected>Alpha</option>
        <option value="b" selected>Beta</option>
      </select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const events = [];
      for (const type of ["input", "change", "combobox:select", "combobox:create"]) {
        select.addEventListener(type, () => events.push(type));
      }
      let creates = 0;
      const combo = Combobox.getOrCreateInstance(select, {
        create: () => {
          creates++;
          return { value: "new", label: "New" };
        },
        maxItems: 2,
      });
      const input = combo.input;
      input.focus();
      input.value = "alpha";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        events,
        creates,
        inputValue: input.value,
        selected: Array.from(select.selectedOptions, (o) => o.value),
        options: Array.from(select.options, (o) => o.value),
        formData: new FormData(form).getAll("choice"),
      };
    });
    expect(state).toEqual({
      events: [],
      creates: 0,
      inputValue: "",
      selected: ["a", "b"],
      options: ["a", "b"],
      formData: ["a", "b"],
    });
  });

  test("creation disabled leaves an unselected existing match to the native form", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const select = document.createElement("select");
      select.multiple = true;
      select.innerHTML = `<option value="a" selected>Alpha</option><option value="b">Beta</option>`;
      document.body.append(select);
      const events = [];
      for (const type of ["input", "change", "combobox:select"]) {
        select.addEventListener(type, () => events.push(type));
      }
      const combo = Combobox.getOrCreateInstance(select);
      const input = combo.input;
      input.focus();
      input.value = "Beta";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      const keydown = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      input.dispatchEvent(keydown);
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        prevented: keydown.defaultPrevented,
        events,
        inputValue: input.value,
        selected: Array.from(select.selectedOptions, (o) => o.value),
        options: Array.from(select.options, (o) => o.value),
      };
    });
    expect(state).toEqual({
      prevented: false,
      events: [],
      inputValue: "Beta",
      selected: ["a"],
      options: ["a", "b"],
    });
  });

  test("re-entering an existing or just-created label never creates a twin", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const tick = () => new Promise((resolve) => setTimeout(resolve, 30));
      const select = document.createElement("select");
      select.multiple = true;
      select.innerHTML = `<option value="plum" selected>Plum</option>`;
      document.body.append(select);
      let creates = 0;
      const combo = Combobox.getOrCreateInstance(select, {
        create: (label) => {
          creates++;
          return { value: label.toLowerCase(), label };
        },
        createOnBlur: true,
        tabSelect: true,
      });
      const input = combo.input;
      const enter = async (text) => {
        input.focus();
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await tick();
      };
      const tab = async (text) => {
        input.focus();
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
        await tick();
      };
      const blur = async (text) => {
        input.focus();
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        document.body.tabIndex = -1;
        document.body.focus();
        await tick();
        await tick();
      };

      // New label: the only real creation.
      await enter("Kiwi");
      const afterCreate = { creates, selected: Array.from(select.selectedOptions, (o) => o.value) };

      // Same label through every interaction path: selection/idempotent only.
      await enter("kiwi");
      await tab("Kiwi");
      await blur("KIWI");
      return {
        afterCreate,
        creates,
        selected: Array.from(select.selectedOptions, (o) => o.value),
        options: Array.from(select.options, (o) => o.value),
        inputValue: input.value,
      };
    });
    expect(state.afterCreate).toEqual({ creates: 1, selected: ["plum", "kiwi"] });
    expect(state.creates).toBe(1);
    expect(state.selected).toEqual(["plum", "kiwi"]);
    expect(state.options).toEqual(["plum", "kiwi"]);
  });
});

test.describe("Creation vetoes", () => {
  const IDENTITY_HTML = "/test/fixtures/identity.html";
  const MODERN = "Modern Popover + floating placement support is required";

  test.beforeEach(async ({ page }) => {
    await setup(page, IDENTITY_HTML);
  });

  test("creation runs the beforeselect gate", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const tick = () => new Promise((resolve) => setTimeout(resolve, 30));
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice"></select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const combo = Combobox.getOrCreateInstance(select, { create: true });
      let beforeSelect = 0;
      select.addEventListener("combobox:beforeselect", (event) => {
        beforeSelect++;
        event.preventDefault();
      });
      await combo.setQuery("New");
      combo.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await tick();
      await tick();
      const result = { beforeSelect, selected: combo.getSelectedValues() };
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state.beforeSelect).toBeGreaterThanOrEqual(1);
    expect(state.selected).toEqual([]);
  });

  test("beforeselect observes no created catalogue option before authorization", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const tick = () => new Promise((resolve) => setTimeout(resolve, 30));
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice" multiple></select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const combo = Combobox.getOrCreateInstance(select, { create: true });
      let presentDuringGate = null;
      select.addEventListener("combobox:beforeselect", (event) => {
        presentDuringGate = [...select.options].some((option) => option.value === "New");
        event.preventDefault();
      });
      await combo.setQuery("New");
      combo.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await tick();
      const result = {
        presentDuringGate,
        count: select.options.length,
        selected: combo.getSelectedValues(),
      };
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state).toEqual({ presentDuringGate: false, count: 0, selected: [] });
  });

  test("createOnBlur keeps the typed text when creation is refused", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const tick = () => new Promise((resolve) => setTimeout(resolve, 30));
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice" multiple></select><button type="button">Away</button>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const combo = Combobox.getOrCreateInstance(select, {
        create: () => null,
        createOnBlur: true,
      });
      combo.input.value = "keepme";
      combo.input.focus();
      await tick();
      form.querySelector("button").focus();
      await tick();
      await tick();
      const result = { text: combo.input.value, selected: combo.getSelectedValues() };
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state.text).toBe("keepme");
    expect(state.selected).toEqual([]);
  });
});

test.describe("Concurrent creation intents", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/test/fixtures/identity.html");
    test.skip(!(await modernSupported(page)), "Modern Popover support is required");
  });

  test("a repeated Enter while create() is pending creates one option", async ({ page }) => {
    await page.evaluate(() => {
      const source = document.createElement("select");
      source.id = "twice";
      source.multiple = true;
      document.body.append(source);
      window.creates = [];
      new Combobox(source, {
        create: (label) =>
          new Promise((resolve) => window.creates.push(() => resolve({ value: label, label }))),
      });
    });
    const input = page.locator("#twice + .cb-control .cb-input");
    await input.pressSequentially("new");
    await input.press("Enter");
    await input.press("Enter");
    const state = await page.evaluate(async () => {
      const calls = window.creates.length;
      for (const finish of window.creates) finish();
      await new Promise((resolve) => setTimeout(resolve, 30));
      const source = document.getElementById("twice");
      return {
        calls,
        options: source.options.length,
        selected: [...source.selectedOptions].map((option) => option.value),
      };
    });
    expect(state).toEqual({ calls: 1, options: 1, selected: ["new"] });
  });

  test("a newer selection during the native notification does not suppress combobox:create", async ({
    page,
  }) => {
    const state = await page.evaluate(async () => {
      const tick = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
      const source = document.createElement("select");
      source.multiple = true;
      source.innerHTML = `<option value="x">Existing</option>`;
      document.body.append(source);
      let release;
      let started;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const ready = new Promise((resolve) => {
        started = resolve;
      });
      const combo = new Combobox(source, {
        create: async (label) => {
          started();
          await gate;
          return { value: label, label };
        },
      });
      let creates = 0;
      let reentered = false;
      source.addEventListener("combobox:create", () => creates++);
      source.addEventListener("input", () => {
        if (reentered) return;
        reentered = true;
        combo.select("x");
      });
      combo.input.value = "New";
      await combo.search("New", { show: true });
      combo.input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      await ready;
      release();
      await tick();
      await tick();
      const result = {
        creates,
        selected: combo.getSelectedValues(),
        options: [...source.options].map((option) => option.value),
      };
      combo.dispose();
      source.remove();
      return result;
    });

    expect(state.creates).toBe(1);
    expect(state.selected).toEqual(expect.arrayContaining(["New", "x"]));
    expect(state.options).toEqual(expect.arrayContaining(["New", "x"]));
  });
});

test.describe("Async creation intent validity", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/test/fixtures/identity.html");
  });

  for (const [mode, multiple] of [
    ["enhanced", false],
    ["enhanced", true],
    ["fallback", false],
    ["fallback", true],
  ]) {
    for (const phase of ["create"]) {
      for (const change of ["edit", "selection", "readonly", "disabled", "fieldset", "dispose"]) {
        test(`${mode} ${multiple ? "multiple" : "single"}: ${change} supersedes pending ${phase}`, async ({
          page,
        }) => {
          if (mode === "enhanced") test.skip(!(await modernSupported(page)), "Popover support required");
          const state = await page.evaluate(
            async ({ mode, multiple, change }) => {
              const fieldset = document.createElement("fieldset");
              fieldset.innerHTML =
                '<select name="choice"><option value="old" selected>Old</option><option value="beta">Beta</option></select>';
              document.body.append(fieldset);
              const source = fieldset.querySelector("select");
              source.multiple = multiple;
              let release;
              let started;
              const ready = new Promise((resolve) => {
                started = resolve;
              });
              const gate = new Promise((resolve) => {
                release = resolve;
              });
              let creates = 0;
              const combo = new Combobox(source, {
                ...(mode === "fallback" ? { mode } : {}),
                create: async (label) => {
                  creates++;
                  started();
                  await gate;
                  return { value: label, label };
                },
              });
              const input =
                mode === "fallback" ? source.nextElementSibling.querySelector("input") : combo.input;
              input.value = "Alpha";
              if (mode === "enhanced") await combo.search("Alpha", { show: true });
              input.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
              );
              await ready;
              if (change === "edit") {
                input.value = "Beta";
                input.dispatchEvent(new Event("input", { bubbles: true }));
              }
              if (change === "selection") combo.select("beta");
              if (change === "readonly") source.setAttribute("readonly", "");
              if (change === "disabled") source.disabled = true;
              if (change === "fieldset") fieldset.disabled = true;
              if (change === "dispose") combo.dispose();
              const text = input.value;
              const events = [];
              for (const name of ["input", "change", "combobox:select", "combobox:create"]) {
                source.addEventListener(name, () => events.push(name));
              }
              release();
              await new Promise((resolve) => setTimeout(resolve, 0));
              return {
                text,
                after: input.value,
                events,
                creates,
                values: [...source.selectedOptions].map((option) => option.value),
                options: [...source.options].map((option) => option.value),
              };
            },
            { mode, multiple, phase, change },
          );
          expect(state.after).toBe(state.text);
          expect(state.events).toEqual([]);
          expect(state.creates).toBe(1);
          expect(state.values).toEqual(
            change.includes("selection") ? (multiple ? ["old", "beta"] : ["beta"]) : ["old"],
          );
          expect(state.options).toEqual(["old", "beta"]);
        });
      }
    }
  }
});

test.describe("Synchronous local creation", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/test/fixtures/features.html");
    test.skip(!(await modernSupported(page)), "Modern Popover support is required");
  });

  test("a local creation commits before the activation returns", async ({ page }) => {
    const state = await page.evaluate(() => {
      const source = document.getElementById("tags");
      const combo = new Combobox(source, { create: true });
      combo.input.focus();
      combo.input.value = "New";
      combo.input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      return {
        selected: Array.from(source.selectedOptions, (option) => option.value),
        text: combo.input.value,
        readOnly: combo.input.readOnly,
      };
    });
    expect(state).toEqual({ selected: ["1", "New"], text: "", readOnly: false });
  });

  test("the post-selection search is final before native creation notifications", async ({ page }) => {
    const state = await page.evaluate(() => {
      const source = document.getElementById("tags");
      const combo = new Combobox(source, { create: true });
      combo.input.focus();
      const events = [];
      combo.input.addEventListener("beforefilter", (event) => events.push(`before:${event.detail.reason}`));
      combo.input.addEventListener("filter", () => events.push("filter"));
      for (const type of ["input", "change", "combobox:select", "combobox:create"]) {
        source.addEventListener(type, () => events.push(type));
      }
      combo.input.value = "New";
      combo.input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      return events;
    });
    expect(state).toEqual([
      "before:select",
      "filter",
      "input",
      "change",
      "combobox:select",
      "combobox:create",
    ]);
  });

  test("the preparation lock ends before native creation notifications", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const source = document.getElementById("tags");
      let release;
      let started;
      const ready = new Promise((resolve) => {
        started = resolve;
      });
      const combo = new Combobox(source, {
        create: (label) =>
          new Promise((resolve) => {
            release = () => resolve({ value: label, label });
            started();
          }),
      });
      const duringNative = [];
      for (const type of ["input", "change"]) {
        source.addEventListener(type, () => duringNative.push({ type, readOnly: combo.input.readOnly }));
      }
      combo.input.focus();
      combo.input.value = "Remote";
      combo.input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      await ready;
      const readOnlyDuringPreparation = combo.input.readOnly;
      release();
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        readOnlyDuringPreparation,
        duringNative,
        readOnlyAfter: combo.input.readOnly,
        selected: Array.from(source.selectedOptions, (option) => option.value),
      };
    });
    expect(state).toEqual({
      readOnlyDuringPreparation: true,
      duringNative: [
        { type: "input", readOnly: false },
        { type: "change", readOnly: false },
      ],
      readOnlyAfter: false,
      selected: ["1", "Remote"],
    });
  });

  test("a blur creation closes the picker before native notifications", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const source = document.getElementById("tags");
      const combo = new Combobox(source, { create: true, createOnBlur: true });
      const duringNative = [];
      for (const type of ["input", "change"]) {
        source.addEventListener(type, () =>
          duringNative.push({
            type,
            open: combo.isOpen(),
            expanded: combo.input.getAttribute("aria-expanded"),
            text: combo.input.value,
          }),
        );
      }
      combo.input.focus();
      combo.show();
      combo.input.value = "Blur created";
      const outside = document.createElement("button");
      document.body.append(outside);
      outside.focus();
      await new Promise((resolve) => setTimeout(resolve, 40));
      const result = {
        duringNative,
        open: combo.isOpen(),
        expanded: combo.input.getAttribute("aria-expanded"),
        selected: Array.from(source.selectedOptions, (option) => option.value),
      };
      outside.remove();
      return result;
    });
    expect(state).toEqual({
      duringNative: [
        { type: "input", open: false, expanded: "false", text: "" },
        { type: "change", open: false, expanded: "false", text: "" },
      ],
      open: false,
      expanded: "false",
      selected: ["1", "Blur created"],
    });
  });
});
