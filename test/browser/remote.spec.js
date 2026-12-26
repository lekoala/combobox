import { expect, test } from "@playwright/test";
import { modernSupported, setup } from "./helpers.js";

test("rich error rendering keeps the explicitly configured accessible message", async ({ page }) => {
  await setup(page, "/test/fixtures/features.html");
  test.skip(!(await modernSupported(page)), "Modern Popover support is required");
  const state = await page.evaluate(async () => {
    const combo = new Combobox(document.getElementById("tags"), {
      load: async () => {
        throw new Error("Offline");
      },
      messages: { loadError: "Service unavailable. Try again later." },
      render: {
        error: () => {
          const node = document.createElement("strong");
          node.textContent = "Offline — retry later";
          return node;
        },
      },
    });
    await combo.search("remote", { show: true });
    return {
      visual: combo.listbox.querySelector(".cb-error strong").textContent,
      announced: combo.status.textContent,
      values: [...combo.source.selectedOptions].map((option) => option.value),
    };
  });
  expect(state).toEqual({
    visual: "Offline — retry later",
    announced: "Service unavailable. Try again later.",
    values: ["1"],
  });
});

test.describe("Remote loading", () => {
  const REMOTE = "/test/fixtures/remote.html";

  function control(id) {
    return `#${id} + .cb-control .cb-input`;
  }

  const MODERN = "Modern Popover + floating placement support is required";

  test.beforeEach(async ({ page }) => {
    await setup(page, REMOTE);
  });

  test("minChars and shouldLoad gate the load call", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const calls = [];
      const combo = Combobox.getOrCreateInstance(document.getElementById("remote"), {
        debounce: 0,
        minChars: 2,
        shouldLoad: (query) => query !== "blocked",
        load: async (query) => {
          calls.push(query);
          return [{ value: `r${query}`, label: `Remote ${query}` }];
        },
      });
      const input = combo.input;
      input.focus();
      const fire = async (value) => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 30));
      };
      await fire("x"); // below minChars
      await fire("blocked"); // vetoed by shouldLoad
      await fire("xy"); // loads
      return {
        calls,
        rows: Array.from(combo.listbox.querySelectorAll(".cb-option")).map((row) => row.textContent.trim()),
      };
    });
    expect(state.calls).toEqual(["xy"]);
    expect(state.rows).toEqual(["Remote xy"]);
  });

  test("form reset aborts input loading and restores local query/results state", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);

    const state = await page.evaluate(async () => {
      const form = document.getElementById("remote-form");
      const source = document.getElementById("remote-input");
      form.append(source, document.getElementById("remote-input-list"));
      const combo = Combobox.getOrCreateInstance(source, {
        debounce: 0,
        load: (_query, { signal }) =>
          new Promise((resolve) => {
            signal.addEventListener("abort", () => resolve([{ value: "stale", label: "Stale" }]));
          }),
      });
      source.focus();
      source.value = "remote";
      source.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
      const wasLoading = combo.loading;
      form.reset();
      await new Promise((resolve) => setTimeout(resolve, 20));
      return {
        wasLoading,
        loading: combo.loading,
        query: combo.query,
        value: source.value,
        results: combo.results,
        rows: combo.filteredItems.map((item) => item.value),
      };
    });

    expect(state).toEqual({
      wasLoading: true,
      loading: false,
      query: "",
      value: "",
      results: null,
      rows: ["Local Alpha"],
    });
  });

  test("form reset during the debounce prevents the load from starting or reopening", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);

    const state = await page.evaluate(async () => {
      const form = document.getElementById("remote-form");
      const source = document.getElementById("remote-input");
      form.append(source, document.getElementById("remote-input-list"));
      const calls = [];
      const combo = Combobox.getOrCreateInstance(source, {
        debounce: 60,
        load: async (query) => {
          calls.push(query);
          return [{ value: query, label: query }];
        },
      });
      source.focus();
      source.value = "remote";
      source.dispatchEvent(new Event("input", { bubbles: true }));
      // The reset lands while the debounce timer is still pending.
      form.reset();
      await new Promise((resolve) => setTimeout(resolve, 120));
      return {
        calls,
        loading: combo.loading,
        query: combo.query,
        value: source.value,
        results: combo.results,
        rows: combo.filteredItems.map((item) => item.value),
      };
    });

    expect(state).toEqual({
      calls: [],
      loading: false,
      query: "",
      value: "",
      results: null,
      rows: ["Local Alpha"],
    });
  });

  test("a vetoed first load falls back to the native catalogue", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const source = document.getElementById("remote");
      let calls = 0;
      source.addEventListener("combobox:beforeload", (event) => event.preventDefault(), { once: true });
      const combo = Combobox.getOrCreateInstance(source, {
        debounce: 0,
        load: async () => {
          calls++;
          return [{ value: "remote", label: "Remote" }];
        },
      });
      await combo.search("local");
      return {
        calls,
        results: combo.results,
        rows: combo.filteredItems.map((item) => item.value),
      };
    });
    expect(state).toEqual({ calls: 0, results: null, rows: ["local1", "local2"] });
  });

  test("debounce coalesces rapid input into a single load", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const calls = [];
      const combo = Combobox.getOrCreateInstance(document.getElementById("remote"), {
        debounce: 120,
        load: async (query) => {
          calls.push(query);
          return [{ value: query, label: query }];
        },
      });
      const input = combo.input;
      input.focus();
      input.value = "a";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 40));
      input.value = "ab";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 200));
      return {
        calls,
        rows: Array.from(combo.listbox.querySelectorAll(".cb-option")).map((row) => row.textContent.trim()),
      };
    });
    expect(state.calls).toEqual(["ab"]);
    expect(state.rows).toEqual(["ab"]);
  });

  test("a newer query aborts in-flight load; stale results never render and abort emits no events", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const pending = {};
      const calls = [];
      let loads = 0;
      let loadErrors = 0;
      const select = document.getElementById("remote");
      select.addEventListener("combobox:load", () => loads++);
      select.addEventListener("combobox:loaderror", () => loadErrors++);

      const combo = Combobox.getOrCreateInstance(select, {
        debounce: 0,
        // Real-world loaders may ignore the signal and resolve late anyway; the
        // engine must not let the stale resolution win.
        load: (query) =>
          new Promise((resolve) => {
            calls.push(query);
            pending[query] = resolve;
          }),
      });
      const input = combo.input;
      input.focus();
      input.value = "a";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));
      input.value = "ab";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));

      pending.ab([{ value: "ab", label: "Fresh AB" }]);
      await new Promise((resolve) => setTimeout(resolve, 10));
      pending.a([{ value: "a", label: "Stale A" }]); // late, must lose
      await new Promise((resolve) => setTimeout(resolve, 30));

      return {
        calls,
        loads,
        loadErrors,
        query: combo.query,
        rows: Array.from(combo.listbox.querySelectorAll(".cb-option")).map((row) => row.textContent.trim()),
      };
    });
    expect(state.calls).toEqual(["a", "ab"]);
    expect(state.query).toBe("ab");
    expect(state.rows).toEqual(["Fresh AB"]);
    expect(state.loads).toBe(1); // only the winning query fired combobox:load
    expect(state.loadErrors).toBe(0); // the aborted "a" neither rendered nor errored
  });

  test("loading row appears without flashing no-results, then results render", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const combo = Combobox.getOrCreateInstance(document.getElementById("remote"), {
        debounce: 0,
        messages: { loading: "Chargement…" },
        load: (query, { signal }) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => resolve([{ value: query, label: `Result ${query}` }]), 100);
            signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                reject(new DOMException("Aborted", "AbortError"));
              },
              { once: true },
            );
          }),
      });
      const input = combo.input;
      input.focus();
      input.value = "br";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 15));
      const during = {
        open: combo.isOpen(),
        loading: !!combo.listbox.querySelector(".cb-loading"),
        noResultsFlash: !!combo.listbox.querySelector(".cb-empty:not(.cb-loading)"),
        status: combo.status.textContent,
      };
      await new Promise((resolve) => setTimeout(resolve, 150));
      return {
        during,
        after: {
          loading: !!combo.listbox.querySelector(".cb-loading"),
          rows: Array.from(combo.listbox.querySelectorAll(".cb-option")).map((row) => row.textContent.trim()),
        },
      };
    });
    expect(state.during.open).toBe(true);
    expect(state.during.loading).toBe(true);
    expect(state.during.noResultsFlash).toBe(false);
    expect(state.during.status).toBe("Chargement…");
    expect(state.after.loading).toBe(false);
    expect(state.after.rows).toEqual(["Result br"]);
  });

  test("a pending creation keeps its loading row when a remote load settles", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    // loading and creating are independent operations: whichever settles first
    // must not clear the other's pending state or re-expose navigable rows.
    const state = await page.evaluate(async () => {
      let releaseLoad;
      let releaseCreate;
      let markLoad;
      let markCreate;
      const loadStarted = new Promise((resolve) => {
        markLoad = resolve;
      });
      const createStarted = new Promise((resolve) => {
        markCreate = resolve;
      });
      const combo = Combobox.getOrCreateInstance(document.getElementById("remote"), {
        debounce: 0,
        load: () =>
          new Promise((resolve) => {
            releaseLoad = () => resolve([{ value: "r", label: "Remote" }]);
            markLoad();
          }),
        create: () =>
          new Promise((resolve) => {
            releaseCreate = () => resolve({ value: "new", label: "New" });
            markCreate();
          }),
      });
      const input = combo.input;
      input.focus();
      const pendingSearch = combo.search("r", { show: true });
      await loadStarted;
      input.value = "New";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await createStarted;
      const snapshot = () => ({
        loading: combo.loading,
        creating: combo.creating,
        busy: combo.busy,
        loadingRow: !!combo.listbox.querySelector(".cb-loading"),
      });
      const during = snapshot();
      releaseLoad();
      await pendingSearch;
      await new Promise((resolve) => setTimeout(resolve, 10));
      const afterLoad = snapshot();
      releaseCreate();
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        during,
        afterLoad,
        afterCreate: snapshot(),
        values: [...combo.source.selectedOptions].map((option) => option.value),
      };
    });
    expect(state.during).toEqual({ loading: true, creating: true, busy: true, loadingRow: true });
    // The remote response settles first: the creation is still pending, so the
    // list stays replaced by the loading row and nothing becomes navigable.
    expect(state.afterLoad).toEqual({ loading: false, creating: true, busy: true, loadingRow: true });
    expect(state.afterCreate).toEqual({ loading: false, creating: false, busy: false, loadingRow: false });
    expect(state.values).toEqual(["new"]);
  });

  test("transient results stay out of the catalogue; selecting materializes only the chosen one", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    await page.evaluate(() => {
      Combobox.getOrCreateInstance(document.getElementById("remote"), {
        debounce: 0,
        minChars: 1,
        load: async () => [
          { value: "r9", label: "Remote Nine" },
          { value: "r10", label: "Remote Ten" },
        ],
      });
    });

    const input = page.locator(control("remote"));
    await input.click();
    // Clicking the filter focuses it; the load triggers on the first keystroke.
    await input.pressSequentially("nine");

    await page.locator(".cb-popover:visible .cb-option", { hasText: "Remote Nine" }).click();
    await page.waitForTimeout(20);

    const afterSelect = await page.evaluate(() => {
      const select = document.getElementById("remote");
      return {
        selected: select.value,
        catalogue: Array.from(select.options, (option) => option.value),
      };
    });
    expect(afterSelect.selected).toBe("r9");
    expect(afterSelect.catalogue).toContain("r9");
    expect(afterSelect.catalogue).not.toContain("r10"); // never materialized

    // A local query drops the transient store but keeps the materialized option.
    await page.evaluate(async () => {
      const combo = Combobox.getInstance(document.getElementById("remote"));
      combo.input.value = "";
      combo.input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 40));
      return null;
    });

    const afterClear = await page.evaluate(() => {
      const combo = Combobox.getInstance(document.getElementById("remote"));
      return {
        rows: Array.from(combo.listbox.querySelectorAll(".cb-option")).map((row) => row.textContent.trim()),
        resultsStore: combo.results === null,
      };
    });
    expect(afterClear.resultsStore).toBe(true);
    expect(afterClear.rows).toContain("Remote Nine"); // materialized option is durable
    expect(afterClear.rows).not.toContain("Remote Ten"); // transient result was dropped
  });

  test("clearResults() drops unselected transients and keeps a selected materialized option", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(() => {
      const select = document.getElementById("remote");
      const combo = Combobox.getOrCreateInstance(select, { debounce: 0 });

      const hasOption = (value) => Array.from(select.options).some((option) => option.value === value);

      combo.setResults([{ value: "tmp", label: "Temp" }]);
      const beforeSelect = hasOption("tmp"); // setResults never touches the catalogue
      combo.clearResults();
      const afterClearUnselected = hasOption("tmp"); // still never materialized

      combo.setResults([{ value: "mat", label: "Materialized" }]);
      combo.select({ value: "mat", label: "Materialized" });
      combo.clearResults();
      const afterClearSelected = {
        catalog: Array.from(select.options, (option) => option.value),
        value: select.value,
      };
      return { beforeSelect, afterClearUnselected, afterClearSelected };
    });
    expect(state.beforeSelect).toBe(false);
    expect(state.afterClearUnselected).toBe(false);
    expect(state.afterClearSelected.catalog).toContain("mat");
    expect(state.afterClearSelected.value).toBe("mat");
  });

  test("setOptions() preserves selected materialized options and drops unselected ones", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(() => {
      const select = document.getElementById("remote");
      const combo = Combobox.getOrCreateInstance(select, { debounce: 0 });
      combo.select({ value: "kept", label: "Kept selected" });
      combo.addOption({ value: "orphan", label: "Materialized, unselected" });
      combo.setOptions([{ value: "c1", label: "Catalogue One" }]);
      return {
        catalog: Array.from(select.options, (option) => option.value),
        value: select.value,
      };
    });
    expect(state.catalog).toContain("kept"); // selected materialized survives
    expect(state.catalog).toContain("c1");
    expect(state.catalog).not.toContain("orphan"); // unselected materialized is dropped
    expect(state.value).toBe("kept");
  });

  test("a deselected materialized remote disappears on the next setOptions()", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const select = document.getElementById("remote-multi");
      const combo = Combobox.getOrCreateInstance(select, { debounce: 0 });
      combo.select({ value: "loop", label: "Loop A" });
      const whileSelected = Array.from(select.selectedOptions, (option) => option.value);
      combo.remove("loop");
      const afterDeselect = Array.from(select.selectedOptions, (option) => option.value);
      combo.setOptions([{ value: "n1", label: "New One" }]);
      return {
        whileSelected,
        afterDeselect,
        catalog: Array.from(select.options, (option) => option.value),
      };
    });
    expect(state.whileSelected).toContain("loop");
    expect(state.afterDeselect).not.toContain("loop");
    // preserveSelected only guarantees *selected* options: the deselected "loop"
    // materialization is not part of the new catalogue and is gone.
    expect(state.catalog).not.toContain("loop");
    expect(state.catalog).toContain("n1");
  });

  test("cancelling beforeselect does not materialize a transient result", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    await page.evaluate(() => {
      const select = document.getElementById("remote");
      select.addEventListener("combobox:beforeselect", (event) => event.preventDefault());
      Combobox.getOrCreateInstance(select, {
        debounce: 0,
        minChars: 1,
        load: async () => [{ value: "action", label: "Run action", type: "action" }],
      });
    });

    const input = page.locator(control("remote"));
    await input.fill("run");
    await page.locator(".cb-popover:visible .cb-option", { hasText: "Run action" }).click();

    const state = await page.evaluate(() => {
      const select = document.getElementById("remote");
      return {
        value: select.value,
        catalogue: Array.from(select.options, (option) => option.value),
      };
    });
    expect(state.value).toBe("");
    expect(state.catalogue).not.toContain("action");
  });

  test("setQuery and clearQuery keep visible text and search state synchronized", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const combo = Combobox.getOrCreateInstance(document.getElementById("remote-input"));
      await combo.setQuery("Alpha", { show: true });
      const set = {
        input: combo.input.value,
        query: combo.query,
        open: combo.isOpen(),
        rows: Array.from(combo.listbox.querySelectorAll(".cb-option"), (row) => row.textContent.trim()),
      };
      combo.hide();
      await combo.clearQuery();
      return {
        set,
        cleared: { input: combo.input.value, query: combo.query, open: combo.isOpen() },
      };
    });

    expect(state.set).toEqual({ input: "Alpha", query: "Alpha", open: true, rows: ["Local Alpha"] });
    expect(state.cleared).toEqual({ input: "", query: "", open: false });
  });

  test("a consumer anchor is the floating reference and internal-interaction region", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const input = document.getElementById("remote-input");
      const shell = document.createElement("div");
      shell.setAttribute("style", "color: red");
      input.before(shell);
      shell.append(input);
      const button = document.createElement("button");
      button.type = "button";
      shell.append(button);

      const combo = Combobox.getOrCreateInstance(input, { anchor: shell });
      await combo.setQuery("Alpha", { show: true });
      button.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const whileEnhanced = {
        open: combo.isOpen(),
        left: combo.popover.style.left,
        top: combo.popover.style.top,
      };
      combo.dispose();
      return { whileEnhanced, restoredStyle: shell.getAttribute("style") };
    });

    expect(state.whileEnhanced.open).toBe(true);
    expect(state.whileEnhanced.left).not.toBe("");
    expect(state.whileEnhanced.top).not.toBe("");
    expect(state.restoredStyle).toBe("color: red");
  });

  test("selecting a remote result materializes the native option and chip on a multiple", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    await page.evaluate(() => {
      Combobox.getOrCreateInstance(document.getElementById("remote-multi"), {
        debounce: 0,
        minChars: 1,
        load: async () => [{ value: "kiwi", label: "Kiwi" }],
      });
    });

    const input = page.locator(control("remote-multi"));
    await input.click();
    await input.press("k");
    await page.locator(".cb-popover:visible .cb-option", { hasText: "Kiwi" }).click();
    await page.waitForTimeout(30);

    const state = await page.evaluate(() => {
      const select = document.getElementById("remote-multi");
      const option = select.querySelector('option[value="kiwi"]');
      return {
        exists: option !== null,
        selected: option?.selected ?? false,
        chip: !!document.querySelector('.cb-chip[data-value="kiwi"]'),
      };
    });
    expect(state.exists).toBe(true);
    expect(state.selected).toBe(true);
    expect(state.chip).toBe(true);
  });

  test("load error shows a cb-error row, preserves selection, and clears on next load or local query", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const select = document.getElementById("remote");
      const errors = [];
      select.addEventListener("combobox:loaderror", (event) => errors.push(event.detail.error.message));
      let attempts = 0;
      const combo = Combobox.getOrCreateInstance(select, {
        debounce: 0,
        minChars: 1,
        load: async (query) => {
          attempts++;
          if (attempts === 1) throw new Error("boom");
          return [{ value: "ok", label: `${query} recovered` }];
        },
      });
      const input = combo.input;
      input.focus();
      const fire = async (value, wait = 40) => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, wait));
      };

      await fire("a");
      const errored = {
        rows: Array.from(combo.listbox.querySelectorAll(".cb-option")).map((row) => row.textContent.trim()),
        errorRow: combo.listbox.querySelector(".cb-error")?.textContent.trim() ?? null,
        status: combo.status.textContent,
        selection: select.value,
      };
      const activeDescendant = combo.input.getAttribute("aria-activedescendant");

      await fire(""); // below minChars clears the stale error via clearResults()
      const clearedLocal = {
        errorRow: !!combo.listbox.querySelector(".cb-error"),
        rows: Array.from(combo.listbox.querySelectorAll(".cb-option")).map((row) => row.textContent.trim()),
      };

      await fire("ab");
      const recovered = {
        errorRow: !!combo.listbox.querySelector(".cb-error"),
        rows: Array.from(combo.listbox.querySelectorAll(".cb-option")).map((row) => row.textContent.trim()),
      };

      return { errors, attempts, errored, activeDescendant, clearedLocal, recovered };
    });

    expect(state.errors).toEqual(["boom"]);
    expect(state.attempts).toBe(2);
    expect(state.errored.errorRow).toBe("Failed to load results");
    expect(state.errored.status).toBe("Failed to load results");
    expect(state.errored.rows).toEqual([]);
    expect(state.errored.selection).toBe(""); // untouched by the failed load
    expect(state.activeDescendant).toBeNull(); // error state has no stale active row
    expect(state.clearedLocal.errorRow).toBe(false);
    expect(state.clearedLocal.rows).toContain("Local One");
    expect(state.recovered.errorRow).toBe(false);
    expect(state.recovered.rows).toEqual(["ab recovered"]);
  });

  test("messages override the generated state text without touching render", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      let attempts = 0;
      const combo = Combobox.getOrCreateInstance(document.getElementById("remote"), {
        debounce: 0,
        minChars: 1,
        create: true,
        messages: {
          noResults: "Rien",
          loading: "Chargement…",
          loadError: "Aucune donnée",
          create: (query) => `Créer « ${query} »`,
        },
        load: async () => {
          attempts++;
          if (attempts === 1) throw new Error("x");
          return [];
        },
      });
      const input = combo.input;
      input.focus();
      const fire = async (value) => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 40));
      };

      await fire("a");
      const errored = {
        errorRow: combo.listbox.querySelector(".cb-error")?.textContent.trim() ?? null,
        status: combo.status.textContent,
      };

      await fire("ab");
      const created = {
        row: combo.listbox.querySelector(".cb-create")?.textContent.trim() ?? null,
      };

      return { errored, created, attempts };
    });

    expect(state.errored.errorRow).toBe("Aucune donnée");
    expect(state.errored.status).toBe("Aucune donnée");
    expect(state.created.row).toBe("Créer « ab »");
    expect(state.attempts).toBe(2);
  });

  test("{items,cursor} feeds loadMore: cursor passed, appended, maxOptions never bypassed", async ({
    page,
  }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const pages = [
        [
          { value: "p1", label: "Alpha One" },
          { value: "p2", label: "Alpha Two" },
        ],
        [
          { value: "p3", label: "Alpha Three" },
          { value: "p4", label: "Alpha Four" },
        ],
      ];
      let pageIndex = 0;
      const cursors = [];
      const combo = Combobox.getOrCreateInstance(document.getElementById("remote"), {
        debounce: 0,
        maxOptions: 2,
        load: async (_query, { cursor }) => {
          cursors.push(cursor ?? null);
          const items = pages[pageIndex];
          pageIndex++;
          return cursor ? { items } : { items, cursor: "c2" };
        },
      });
      const input = combo.input;
      input.focus();
      input.value = "a";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 40));

      const first = {
        rows: Array.from(combo.listbox.querySelectorAll(".cb-option")).map((row) => row.textContent.trim()),
        nextCursor: combo.nextCursor,
        resultsLength: combo.results.length,
        visibleLength: combo.visibleItems.length,
      };

      const more = await combo.loadMore();
      await new Promise((resolve) => setTimeout(resolve, 40));
      const second = {
        cursors,
        rows: Array.from(combo.listbox.querySelectorAll(".cb-option")).map((row) => row.textContent.trim()),
        nextCursor: combo.nextCursor,
        resultsLength: combo.results.length,
        visibleLength: combo.visibleItems.length,
      };

      const halted = await combo.loadMore(); // null cursor after last page

      return { first, second, more, halted };
    });

    expect(state.first.nextCursor).toBe("c2");
    expect(state.first.resultsLength).toBe(2);
    expect(state.first.visibleLength).toBe(2);
    expect(state.first.rows).toEqual(["Alpha One", "Alpha Two"]);

    expect(state.more).toBe(true);
    expect(state.second.cursors).toEqual([null, "c2"]); // loadMore passed the cursor
    expect(state.second.resultsLength).toBe(4); // store enriched
    expect(state.second.visibleLength).toBe(2); // maxOptions is a rendering cap
    expect(state.second.nextCursor).toBeNull(); // last page returned no cursor
    expect(state.second.rows).toEqual(["Alpha One", "Alpha Two"]); // window stays capped

    expect(state.halted).toBe(false); // no cursor => no further page
  });

  test("dependent loader reads a live field and refreshes when the dependency changes", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      const calls = [];
      const context = [];
      const combo = Combobox.getOrCreateInstance(document.getElementById("dep-city"), {
        debounce: 0,
        minChars: 1,
        shouldLoad: () => document.getElementById("dep-country").value !== "",
        load: async (query, ctx) => {
          calls.push(query);
          context.push({
            sourceIsSelect: ctx.source === document.getElementById("dep-city"),
            input: ctx.input,
          });
          const country = document.getElementById("dep-country").value;
          const cities = { be: ["Brussels", "Antwerp"], fr: ["Paris", "Lyon"] }[country] ?? [];
          return cities
            .filter((city) => city.toLowerCase().includes(query.toLowerCase()))
            .map((city) => ({ value: city.toLowerCase(), label: city }));
        },
      });
      const input = combo.input;
      input.focus();
      const fire = async (value, wait = 40) => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, wait));
      };
      const rows = () =>
        Array.from(combo.listbox.querySelectorAll(".cb-option")).map((row) => row.textContent.trim());

      await fire("b"); // country empty => shouldLoad vetoes
      const gatedCalls = calls.length;
      const gatedRows = rows();

      document.getElementById("dep-country").value = "be";
      await fire("b");
      const belgiumRows = rows();

      document.getElementById("dep-country").value = "fr";
      await fire("p");
      const franceRows = rows();

      return {
        gatedCalls,
        gatedRows,
        belgiumRows,
        franceRows,
        calls,
        context,
      };
    });

    expect(state.gatedCalls).toBe(0);
    expect(state.context[0]?.sourceIsSelect).toBe(true);
    expect(state.belgiumRows).toEqual(["Brussels"]);
    expect(state.franceRows).toEqual(["Paris"]);
    expect(state.calls).toEqual(["b", "p"]); // the "b" for fr was repurposed; stale be results must not persist
  });

  test.describe("Remote request lifecycle", () => {
    test.beforeEach(async ({ page }) => {
      test.skip(!(await modernSupported(page)), "Modern Popover support is required");
    });

    test("remote search respects show during loading and after completion", async ({ page }) => {
      const state = await page.evaluate(async () => {
        let release;
        const combo = new Combobox(document.getElementById("remote-multi"), {
          load: () =>
            new Promise((resolve) => {
              release = resolve;
            }),
        });
        const hidden = combo.search("first");
        const loadingHidden = combo.loading && !combo.isOpen();
        release([{ value: "x", label: "First" }]);
        await hidden;
        const finishedHidden = !combo.isOpen();
        const shown = combo.search("second", { show: true });
        const loadingShown = combo.loading && combo.isOpen();
        release([{ value: "y", label: "Second" }]);
        await shown;
        return {
          loadingHidden,
          finishedHidden,
          loadingShown,
          finishedShown: combo.isOpen(),
          nativeCount: combo.source.options.length,
        };
      });
      expect(state).toEqual({
        loadingHidden: true,
        finishedHidden: true,
        loadingShown: true,
        finishedShown: true,
        nativeCount: 1,
      });
    });

    for (const action of ["clear", "local", "new-query"]) {
      test(`pagination cursor is invalidated by ${action}`, async ({ page }) => {
        const state = await page.evaluate(async (action) => {
          let calls = 0;
          let release;
          const source = document.getElementById("remote-multi");
          const combo = new Combobox(source, {
            shouldLoad: (query) => query.length > 1,
            load: async () => {
              calls++;
              if (calls === 2)
                return new Promise((resolve) => {
                  release = resolve;
                });
              return { items: [{ value: "remote", label: "Remote" }], cursor: "page2" };
            },
          });
          await combo.search("remote");
          if (action === "clear") combo.clearResults();
          if (action === "local") await combo.search("");
          let pending;
          if (action === "new-query") pending = combo.search("different");
          const cursor = combo.nextCursor;
          const more = await combo.loadMore();
          if (pending) {
            release([]);
            await pending;
          }
          return { cursor, more, calls, values: [...source.selectedOptions].map((option) => option.value) };
        }, action);
        expect(state).toEqual({
          cursor: null,
          more: false,
          calls: action === "new-query" ? 2 : 1,
          values: ["mlocal"],
        });
      });
    }

    for (const action of ["clear", "search", "dispose"]) {
      test(`a pending page cannot refilter or restore results after ${action}`, async ({ page }) => {
        const state = await page.evaluate(async (action) => {
          let release;
          let calls = 0;
          const source = document.getElementById("remote-multi");
          const combo = new Combobox(source, {
            load: async (query, { cursor }) => {
              calls++;
              if (cursor)
                return new Promise((resolve) => {
                  release = resolve;
                });
              return { items: [{ value: query, label: query }], cursor: "next" };
            },
          });
          await combo.search("first");
          const pending = combo.loadMore();
          if (action === "clear") combo.clearResults();
          if (action === "search") await combo.search("second");
          if (action === "dispose") combo.dispose();
          const html = source.outerHTML;
          const list = combo.listbox.innerHTML;
          const results = combo.results?.map((item) => item.value) ?? null;
          release({ items: [{ value: "stale", label: "Stale" }], cursor: "obsolete" });
          const more = await pending;
          const after = {
            results: combo.results?.map((item) => item.value) ?? null,
            list: combo.listbox.innerHTML,
            html: source.outerHTML,
          };
          const disposedCall = action === "dispose" ? await combo.loadMore() : false;
          return {
            more,
            unchanged:
              html === after.html &&
              list === after.list &&
              JSON.stringify(results) === JSON.stringify(after.results),
            disposedCall,
            calls,
          };
        }, action);
        expect(state).toEqual({
          more: false,
          unchanged: true,
          disposedCall: false,
          calls: action === "search" ? 3 : 2,
        });
      });
    }

    test("a search finishing after dispose never writes restored option markers", async ({ page }) => {
      const state = await page.evaluate(async () => {
        const source = document.getElementById("remote-multi");
        let release;
        const combo = new Combobox(source, {
          load: () =>
            new Promise((resolve) => {
              release = resolve;
            }),
        });
        const pending = combo.search("remote", { show: true });
        combo.dispose();
        const html = source.outerHTML;
        const list = combo.listbox.innerHTML;
        release([]);
        await pending;
        return { source: html === source.outerHTML, list: list === combo.listbox.innerHTML };
      });
      expect(state).toEqual({ source: true, list: true });
    });

    for (const outcome of ["error", "cancelled"]) {
      test(`loadMore returns false on ${outcome} while preserving selection and usable UI`, async ({
        page,
      }) => {
        const state = await page.evaluate(async (outcome) => {
          const source = document.getElementById("remote-multi");
          const errors = [];
          source.addEventListener("combobox:loaderror", (event) => errors.push(event.detail.error.message));
          const combo = new Combobox(source, {
            load: async (_query, { cursor }) => {
              if (cursor) throw new Error("Page unavailable");
              return { items: [{ value: "remote", label: "Remote" }], cursor: "next" };
            },
          });
          await combo.search("remote");
          if (outcome === "cancelled")
            source.addEventListener("combobox:beforeload", (event) => event.preventDefault(), { once: true });
          const more = await combo.loadMore();
          return {
            more,
            loading: combo.loading,
            loadingRows: combo.listbox.querySelectorAll(".cb-loading").length,
            errorRows: combo.listbox.querySelectorAll(".cb-error").length,
            results: combo.results.map((item) => item.value),
            values: [...source.selectedOptions].map((option) => option.value),
            errors,
          };
        }, outcome);
        expect(state).toEqual({
          more: false,
          loading: false,
          loadingRows: 0,
          errorRows: outcome === "error" ? 1 : 0,
          results: ["remote"],
          values: ["mlocal"],
          errors: outcome === "error" ? ["Page unavailable"] : [],
        });
      });
    }

    test("a superseded pagination request cannot refilter the newer pending page", async ({ page }) => {
      const state = await page.evaluate(async () => {
        const releases = [];
        const source = document.getElementById("remote-multi");
        const combo = new Combobox(source, {
          load: async (_query, { cursor }) => {
            if (cursor) return new Promise((resolve) => releases.push(resolve));
            return { items: [{ value: "first", label: "First" }], cursor: "next" };
          },
        });
        await combo.search("remote");
        const first = combo.loadMore();
        const second = combo.loadMore();
        const changes = [];
        const observer = new MutationObserver((records) => changes.push(...records));
        observer.observe(combo.listbox, { subtree: true, childList: true, attributes: true });
        releases[0]({ items: [{ value: "stale", label: "Stale" }], cursor: "obsolete" });
        const stale = await first;
        const staleChanges = changes.length;
        observer.disconnect();
        releases[1]({ items: [{ value: "fresh", label: "Fresh" }], cursor: null });
        const fresh = await second;
        return {
          stale,
          fresh,
          staleChanges,
          results: combo.results.map((item) => item.value),
          values: [...source.selectedOptions].map((option) => option.value),
        };
      });
      expect(state).toEqual({
        stale: false,
        fresh: true,
        staleChanges: 0,
        results: ["first", "fresh"],
        values: ["mlocal"],
      });
    });
  });
});

test.describe("Remote request cancellation", () => {
  const IDENTITY_HTML = "/test/fixtures/identity.html";
  const MODERN = "Modern Popover + floating placement support is required";

  test.beforeEach(async ({ page }) => {
    await setup(page, IDENTITY_HTML);
  });

  test("a local search aborts the pending remote load", async ({ page }) => {
    test.skip(!(await modernSupported(page)), MODERN);
    const state = await page.evaluate(async () => {
      let release;
      const form = document.createElement("form");
      form.innerHTML = `<select name="choice" multiple><option value="local">Local</option></select>`;
      document.body.append(form);
      const select = form.querySelector("select");
      const combo = Combobox.getOrCreateInstance(select, {
        load: () => new Promise((resolve) => (release = resolve)),
        minChars: 2,
        debounce: 0,
      });
      const pending = combo.search("abc");
      await combo.search("");
      const loadingAfterLocal = combo.loading;
      release([{ value: "old", label: "Old response" }]);
      await pending;
      const result = {
        loadingAfterLocal,
        results: combo.results,
        loading: combo.loading,
        visible: combo.listbox.textContent,
      };
      combo.dispose();
      form.remove();
      return result;
    });

    expect(state.loadingAfterLocal).toBe(false);
    expect(state.results).toBeNull();
    expect(state.loading).toBe(false);
    expect(state.visible).not.toContain("Old response");
  });
});

test.describe("Superseded remote responses", () => {
  const MODERN = "Modern Popover + floating placement support is required";

  test.beforeEach(async ({ page }) => {
    await setup(page, "/test/fixtures/identity.html");
    test.skip(!(await modernSupported(page)), MODERN);
  });

  test("keyboard cannot select a stale row hidden behind the loading row", async ({ page }) => {
    await page.evaluate(() => {
      const source = document.createElement("select");
      source.id = "stale";
      source.multiple = true;
      document.body.append(source);
      window.finishLoad = null;
      const combo = new Combobox(source, {
        debounce: 0,
        load: () => new Promise((resolve) => (window.finishLoad = resolve)),
      });
      combo.input.focus();
      combo.setResults([{ value: "old", label: "Old" }]).applyFilter("", { show: true });
      window.pending = combo.setQuery("new");
    });
    await expect(page.locator(".cb-loading")).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    const state = await page.evaluate(async () => {
      const combo = Combobox.getInstance(document.getElementById("stale"));
      const during = {
        selected: [...combo.source.selectedOptions].map((option) => option.value),
        options: combo.source.options.length,
        activedescendant: combo.input.getAttribute("aria-activedescendant"),
      };
      window.finishLoad([{ value: "new", label: "New" }]);
      await window.pending;
      return { during, rows: combo.visibleItems.map((item) => item.value) };
    });
    expect(state).toEqual({ during: { selected: [], options: 0, activedescendant: null }, rows: ["new"] });
  });

  test("a response superseded by a cancelled beforefilter never overwrites app results", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const source = document.createElement("select");
      source.multiple = true;
      document.body.append(source);
      let finish;
      const combo = new Combobox(source, { load: () => new Promise((resolve) => (finish = resolve)) });
      const old = combo.search("old");
      combo.input.addEventListener("beforefilter", (event) => {
        event.preventDefault();
        combo.setResults([{ value: "new", label: "new" }]).applyFilter("new");
      });
      await combo.search("new");
      const rendered = combo.listbox.querySelector(".cb-loading") === null;
      finish([{ value: "old", label: "old" }]);
      await old;
      combo.refresh();
      return {
        rendered,
        results: combo.results.map((item) => item.value),
        rows: combo.filteredItems.map((item) => item.value),
        native: source.options.length,
      };
    });
    expect(state).toEqual({ rendered: true, results: ["new"], rows: ["new"], native: 0 });
  });

  test("a response landing after the picker closed does not reopen it", async ({ page }) => {
    await page.evaluate(() => {
      const source = document.createElement("select");
      source.id = "late";
      source.multiple = true;
      const outside = document.createElement("button");
      outside.id = "outside";
      outside.textContent = "Outside";
      document.body.append(source, outside);
      window.finishLoad = null;
      new Combobox(source, {
        debounce: 0,
        load: () => new Promise((resolve) => (window.finishLoad = resolve)),
      });
    });
    await page.locator("#late + .cb-control .cb-input").pressSequentially("la");
    await expect(page.locator(".cb-loading")).toBeVisible();
    await page.locator("#outside").focus();
    const state = await page.evaluate(async () => {
      const combo = Combobox.getInstance(document.getElementById("late"));
      await new Promise((resolve) => setTimeout(resolve, 30));
      const closed = !combo.isOpen();
      window.finishLoad([{ value: "late", label: "late" }]);
      await new Promise((resolve) => setTimeout(resolve, 30));
      const reopened = combo.isOpen();
      // An explicit opening stays available afterwards.
      const explicit = combo.search("la", { show: true });
      window.finishLoad([{ value: "late", label: "late" }]);
      await explicit;
      return { closed, reopened, explicit: combo.isOpen(), focus: document.activeElement.id };
    });
    expect(state).toEqual({ closed: true, reopened: false, explicit: true, focus: "outside" });
  });

  test("a response landing after Escape does not reopen the picker", async ({ page }) => {
    await page.evaluate(() => {
      const source = document.createElement("select");
      source.id = "late-escape";
      source.multiple = true;
      document.body.append(source);
      window.finishEscapeLoad = null;
      new Combobox(source, {
        debounce: 0,
        load: () => new Promise((resolve) => (window.finishEscapeLoad = resolve)),
      });
    });
    const input = page.locator("#late-escape + .cb-control .cb-input");
    await input.pressSequentially("la");
    await expect(page.locator(".cb-loading")).toBeVisible();
    await input.press("Escape");
    await page.waitForTimeout(20);
    const state = await page.evaluate(async () => {
      const combo = Combobox.getInstance(document.getElementById("late-escape"));
      const closed = !combo.isOpen();
      window.finishEscapeLoad([{ value: "late", label: "late" }]);
      await new Promise((resolve) => setTimeout(resolve, 40));
      return { closed, reopened: combo.isOpen(), expanded: combo.input.getAttribute("aria-expanded") };
    });
    expect(state).toEqual({ closed: true, reopened: false, expanded: "false" });
  });

  test("a close during debounce cancels the pending opening intent", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const source = document.createElement("select");
      source.multiple = true;
      document.body.append(source);
      const combo = new Combobox(source, {
        debounce: 30,
        load: async (query) => [{ value: query, label: query }],
      });

      const pendingClosed = combo.search("closed", { show: true, reason: "input" });
      const hideResult = combo.hide();
      await pendingClosed;
      const afterClosedHide = combo.isOpen();

      combo.show();
      const pendingExternal = combo.search("external", { show: true, reason: "input" });
      combo.popover.hidePopover();
      await pendingExternal;
      return { hideResult, afterClosedHide, afterExternalHide: combo.isOpen() };
    });
    expect(state).toEqual({ hideResult: false, afterClosedHide: false, afterExternalHide: false });
  });

  test("application results replace the remote error that belonged to the previous search", async ({
    page,
  }) => {
    const state = await page.evaluate(async () => {
      const source = document.createElement("select");
      source.multiple = true;
      document.body.append(source);
      const combo = new Combobox(source, {
        debounce: 0,
        minChars: 1,
        load: async (query) => {
          if (query === "bad") throw new Error("boom");
          return [{ value: query, label: query }];
        },
      });
      await combo.search("bad");
      const errored = {
        error: combo.loadError?.message ?? null,
        errorRow: combo.listbox.querySelector(".cb-error")?.textContent.trim() ?? null,
      };

      combo.input.addEventListener("beforefilter", (event) => {
        if (event.query !== "app") return;
        event.preventDefault();
        combo.setResults([{ value: "owned", label: "Application owned" }]).applyFilter("app");
      });
      await combo.search("app");

      return {
        errored,
        query: combo.query,
        loadError: combo.loadError,
        filtered: combo.filteredItems.map((item) => item.value),
        visible: combo.visibleItems.map((item) => item.value),
        errorRow: combo.listbox.querySelector(".cb-error")?.textContent.trim() ?? null,
        rows: Array.from(combo.listbox.querySelectorAll(".cb-option"), (row) => row.textContent.trim()),
      };
    });
    expect(state).toEqual({
      errored: { error: "boom", errorRow: "Failed to load results" },
      query: "app",
      loadError: null,
      filtered: ["owned"],
      visible: ["owned"],
      errorRow: null,
      rows: ["Application owned"],
    });
  });

  for (const moment of ["while pending", "from combobox:load", "from combobox:loaderror"]) {
    test(`application results supplied ${moment} replace the loading row`, async ({ page }) => {
      const state = await page.evaluate(async (moment) => {
        const source = document.createElement("select");
        document.body.append(source);
        let settle;
        const combo = new Combobox(source, {
          debounce: 0,
          load: () =>
            new Promise((resolve, reject) => {
              settle = () =>
                moment === "from combobox:loaderror"
                  ? reject(new Error("Offline"))
                  : resolve({ items: [{ value: "remote", label: "Remote ab" }], cursor: "next" });
            }),
        });
        const handOff = () => combo.setResults([{ value: "app", label: "Application ab" }]);
        if (moment !== "while pending") source.addEventListener(moment.slice(5), handOff);
        const search = combo.search("ab", { show: true });
        const loadingBefore = combo.listbox.querySelector(".cb-loading") !== null;
        if (moment === "while pending") handOff();
        settle();
        await search;
        return {
          loadingBefore,
          loadingAfter: combo.listbox.querySelector(".cb-loading") !== null,
          rows: [...combo.listbox.querySelectorAll(".cb-option")].map((row) => row.textContent),
          loading: combo.loading,
          error: combo.loadError,
          cursor: combo.nextCursor,
          open: combo.isOpen(),
          nativeOptions: source.options.length,
        };
      }, moment);
      expect(state).toEqual({
        loadingBefore: true,
        loadingAfter: false,
        rows: ["Application ab"],
        loading: false,
        error: null,
        cursor: null,
        open: true,
        nativeOptions: 0,
      });
    });
  }

  test("setResults() after dispose during a load leaves the restored source untouched", async ({ page }) => {
    const markers = await page.evaluate(() => {
      const source = document.createElement("select");
      source.innerHTML = "<option>Alpha</option><option>Beta</option>";
      document.body.append(source);
      const combo = new Combobox(source, { debounce: 0, load: () => new Promise(() => {}) });
      combo.search("alpha");
      combo.dispose();
      combo.setResults([{ value: "Alpha", label: "Alpha" }]);
      return [...source.options].map((option) => option.hasAttribute("data-filtered"));
    });
    expect(markers).toEqual([false, false]);
  });

  test("application-owned results retire the previous pagination cursor", async ({ page }) => {
    const state = await page.evaluate(async () => {
      const source = document.createElement("select");
      source.multiple = true;
      document.body.append(source);
      const calls = [];
      const combo = new Combobox(source, {
        debounce: 0,
        load: async (query, { cursor }) => {
          calls.push([query, cursor ?? null]);
          return {
            items: [{ value: query, label: query }],
            cursor: query === "b" ? "b2" : null,
          };
        },
      });
      await combo.search("b");
      const beforeHandoff = combo.nextCursor;

      combo.input.addEventListener("beforefilter", (event) => {
        if (event.query !== "c") return;
        event.preventDefault();
        combo.setResults([{ value: "c-owned", label: "Application owned" }]).applyFilter("c");
      });
      await combo.search("c");
      const more = await combo.loadMore();

      return {
        beforeHandoff,
        afterHandoff: combo.nextCursor,
        more,
        calls,
        results: combo.results.map((item) => item.value),
      };
    });
    expect(state).toEqual({
      beforeHandoff: "b2",
      afterHandoff: null,
      more: false,
      calls: [["b", null]],
      results: ["c-owned"],
    });
  });
});

test("a creation settling first keeps the remote loading row until the load settles", async ({ page }) => {
  await setup(page, "/test/fixtures/remote.html");
  test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
  const state = await page.evaluate(async () => {
    let releaseLoad;
    let releaseCreate;
    let markLoad;
    let markCreate;
    const loadStarted = new Promise((resolve) => {
      markLoad = resolve;
    });
    const createStarted = new Promise((resolve) => {
      markCreate = resolve;
    });
    const combo = Combobox.getOrCreateInstance(document.getElementById("remote"), {
      debounce: 0,
      load: () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve([{ value: "r", label: "Remote" }]);
          markLoad();
        }),
      create: () =>
        new Promise((resolve) => {
          releaseCreate = () => resolve({ value: "new", label: "New" });
          markCreate();
        }),
    });
    const input = combo.input;
    input.focus();
    const pendingSearch = combo.search("r", { show: true });
    await loadStarted;
    input.value = "New";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await createStarted;
    const snapshot = () => ({
      loading: combo.loading,
      creating: combo.creating,
      busy: combo.busy,
      loadingRow: !!combo.listbox.querySelector(".cb-loading"),
    });
    releaseCreate();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const afterCreate = snapshot();
    releaseLoad();
    await pendingSearch;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { afterCreate, afterLoad: snapshot() };
  });
  expect(state.afterCreate).toEqual({ loading: true, creating: false, busy: true, loadingRow: true });
  expect(state.afterLoad).toEqual({ loading: false, creating: false, busy: false, loadingRow: false });
});

test("a rejected creation keeps the remote loading state while the load is pending", async ({ page }) => {
  await setup(page, "/test/fixtures/remote.html");
  test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
  const state = await page.evaluate(async () => {
    let releaseLoad;
    let releaseCreate;
    let markLoad;
    let markCreate;
    const loadStarted = new Promise((resolve) => {
      markLoad = resolve;
    });
    const createStarted = new Promise((resolve) => {
      markCreate = resolve;
    });
    let createErrors = 0;
    const select = document.getElementById("remote");
    select.addEventListener("combobox:createerror", () => createErrors++);
    const combo = Combobox.getOrCreateInstance(select, {
      debounce: 0,
      load: () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve([{ value: "r", label: "Remote" }]);
          markLoad();
        }),
      create: () =>
        new Promise((_, reject) => {
          releaseCreate = () => reject(new Error("Creation failed"));
          markCreate();
        }),
    });
    const input = combo.input;
    input.focus();
    const pendingSearch = combo.search("r", { show: true });
    await loadStarted;
    input.value = "New";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await createStarted;
    const snapshot = () => ({
      loading: combo.loading,
      creating: combo.creating,
      busy: combo.busy,
      loadingRow: !!combo.listbox.querySelector(".cb-loading"),
    });
    releaseCreate();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const afterReject = snapshot();
    releaseLoad();
    await pendingSearch;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return {
      afterReject,
      afterLoad: snapshot(),
      createErrors,
      hasNew: [...select.options].some((option) => option.value === "new"),
      values: [...select.selectedOptions].map((option) => option.value),
    };
  });
  expect(state.afterReject).toEqual({ loading: true, creating: false, busy: true, loadingRow: true });
  expect(state.afterLoad).toEqual({ loading: false, creating: false, busy: false, loadingRow: false });
  expect(state.createErrors).toBe(1);
  expect(state.hasNew).toBe(false);
  expect(state.values).toEqual([""]);
});

test("form reset invalidates a pending creation and aborts the pending load", async ({ page }) => {
  await setup(page, "/test/fixtures/remote.html");
  test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");
  const state = await page.evaluate(async () => {
    let releaseLoad;
    let releaseCreate;
    let markLoad;
    let markCreate;
    const loadStarted = new Promise((resolve) => {
      markLoad = resolve;
    });
    const createStarted = new Promise((resolve) => {
      markCreate = resolve;
    });
    let loads = 0;
    const select = document.getElementById("remote");
    select.addEventListener("combobox:load", () => loads++);
    const combo = Combobox.getOrCreateInstance(select, {
      debounce: 0,
      load: () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve([{ value: "r", label: "Remote" }]);
          markLoad();
        }),
      create: () =>
        new Promise((resolve) => {
          releaseCreate = () => resolve({ value: "new", label: "New" });
          markCreate();
        }),
    });
    const input = combo.input;
    input.focus();
    const pendingSearch = combo.search("r", { show: true });
    await loadStarted;
    input.value = "New";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await createStarted;
    document.getElementById("remote-form").reset();
    await new Promise((resolve) => setTimeout(resolve, 30));
    releaseCreate();
    releaseLoad();
    await pendingSearch;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return {
      loading: combo.loading,
      creating: combo.creating,
      busy: combo.busy,
      loads,
      hasNew: [...select.options].some((option) => option.value === "new"),
      values: [...select.selectedOptions].map((option) => option.value),
      query: combo.query,
    };
  });
  expect(state.loading).toBe(false);
  expect(state.creating).toBe(false);
  expect(state.busy).toBe(false);
  expect(state.loads).toBe(0);
  expect(state.hasNew).toBe(false);
  expect(state.values).toEqual([""]);
  expect(state.query).toBe("");
});
