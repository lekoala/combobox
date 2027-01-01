import { expect, test } from "@playwright/test";
import * as fc from "fast-check";
import { modernSupported, setup } from "./helpers.js";

const LOCAL_ROWS = ["local1", "local2"];
const LOCAL_LABELS = ["Local One", "Local Two"];
const APP_ROWS = ["app1-ab", "app2-ab"];

const step = fc.oneof(
  fc.record({ type: fc.constant("query"), query: fc.constantFrom("", "a", "ab", "b") }),
  fc.record({ type: fc.constant("resolve"), index: fc.nat(5) }),
  fc.record({ type: fc.constant("reject"), index: fc.nat(5) }),
  fc.record({ type: fc.constant("reset") }),
  fc.record({ type: fc.constant("select"), value: fc.constantFrom("local1", "local2") }),
  fc.record({ type: fc.constant("setResults") }),
);

function interpret(steps, settleOrder) {
  let nextId = 0;
  let activeId = 0;
  let selected = "";
  const pending = [];
  let state = { kind: "local", rows: LOCAL_ROWS };

  const act = (action) => {
    if (action.type === "query") {
      const id = ++nextId;
      activeId = id;
      pending.push({ id, query: action.query });
      state = { kind: "loading", id, query: action.query };
    } else if (action.type === "resolve" || action.type === "reject") {
      if (!pending.length) return;
      const request = pending.splice(action.index % pending.length, 1)[0];
      if (request.id !== activeId) return;
      state = action.type === "resolve" ? { kind: "result", ...request } : { kind: "error", ...request };
    } else if (action.type === "reset") {
      activeId = 0;
      selected = "";
      state = { kind: "local", rows: LOCAL_ROWS };
    } else if (action.type === "select") {
      // Reselecting the current single value is a native no-op: it is not a
      // newer value authority and does not retire a pending search.
      if (selected !== action.value && state.kind === "loading") {
        activeId = 0;
        state = { kind: "local", rows: LOCAL_ROWS };
      }
      if (selected !== action.value) selected = action.value;
    } else if (action.type === "setResults") {
      activeId = 0;
      state = { kind: "custom", rows: APP_ROWS };
    }
  };

  for (const action of steps) act(action);
  for (let index = 0; pending.length; index++) act({ type: "resolve", index: settleOrder[index] ?? 0 });
  return { ...state, selected };
}

function expectedFor(state) {
  if (state.kind === "loading") {
    return { rows: [], loading: true, error: false, results: null, loadingRow: true, errorRow: false };
  }
  if (state.kind === "error") {
    return { rows: [], loading: false, error: true, results: null, loadingRow: false, errorRow: true };
  }
  if (state.kind === "local") {
    return {
      rows: LOCAL_ROWS,
      loading: false,
      error: false,
      results: null,
      loadingRow: false,
      errorRow: false,
    };
  }
  if (state.kind === "custom") {
    return {
      rows: APP_ROWS,
      loading: false,
      error: false,
      results: APP_ROWS,
      loadingRow: false,
      errorRow: false,
    };
  }
  const rows = [`remote-${state.id}-${state.query}`];
  return { rows, loading: false, error: false, results: rows, loadingRow: false, errorRow: false };
}

test.describe("Remote query sequences", () => {
  test("the newest search or value commit wins whatever order responses arrive in", async ({ page }) => {
    await setup(page, "/test/fixtures/remote.html");
    test.skip(!(await modernSupported(page)), "Modern Popover + floating placement support is required");

    await fc.assert(
      fc.asyncProperty(
        fc.array(step, { minLength: 1, maxLength: 10 }),
        fc.array(fc.nat(5), { maxLength: 10 }),
        async (steps, settleOrder) => {
          const actual = await page.evaluate(
            async ({ actions, settleOrder: order }) => {
              document.body.innerHTML = `<form id="remote-form"><select id="remote" name="remote">
            <option value="">Choose</option><option value="local1">Local One</option><option value="local2">Local Two</option>
          </select></form>`;
              const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
              const pending = [];
              let nextId = 0;
              const combo = Combobox.getOrCreateInstance(document.getElementById("remote"), {
                debounce: 0,
                minChars: 0,
                loadOnEmpty: true,
                load: (query) =>
                  new Promise((resolve, reject) => {
                    const id = ++nextId;
                    pending.push({
                      resolve: () =>
                        resolve([{ value: `remote-${id}-${query}`, label: `remote-${id}-${query}` }]),
                      reject: () => reject(new Error(`error-${id}-${query}`)),
                    });
                  }),
              });
              const settle = (index, outcome) => {
                if (!pending.length) return;
                pending.splice(index % pending.length, 1)[0][outcome]();
              };

              for (const action of actions) {
                if (action.type === "query") combo.setQuery(action.query, { show: false });
                else if (action.type === "reset") document.getElementById("remote-form").reset();
                else if (action.type === "select") combo.select(action.value);
                else if (action.type === "setResults") {
                  combo
                    .setResults([
                      { value: "app1-ab", label: "app1-ab" },
                      { value: "app2-ab", label: "app2-ab" },
                    ])
                    .applyFilter(combo.query);
                } else settle(action.index, action.type);
                await tick();
              }
              for (let index = 0; pending.length; index++) {
                settle(order[index] ?? 0, "resolve");
                await tick();
              }
              await tick();

              const rows = combo.filteredItems.map((item) => item.value);
              return {
                rows,
                domRows: Array.from(combo.listbox.querySelectorAll(".cb-option"), (row) =>
                  row.textContent.trim(),
                ),
                loading: combo.loading,
                error: !!combo.loadError,
                results: combo.results?.map((item) => item.value) ?? null,
                loadingRow: !!combo.listbox.querySelector(".cb-loading"),
                errorRow: !!combo.listbox.querySelector(".cb-error"),
                selected: combo.source.value,
              };
            },
            { actions: steps, settleOrder },
          );

          const model = interpret(steps, settleOrder);
          const expectation = expectedFor(model);
          const expected = {
            ...expectation,
            domRows: model.kind === "local" ? LOCAL_LABELS : expectation.rows,
            selected: model.selected,
          };
          expect(actual).toEqual(expected);
        },
      ),
      {
        numRuns: 60,
        examples: [
          [
            [
              { type: "query", query: "a" },
              { type: "select", value: "local1" },
              { type: "resolve", index: 0 },
            ],
            [],
          ],
        ],
      },
    );
  });
});
