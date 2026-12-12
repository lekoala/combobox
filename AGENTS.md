# AGENTS.md

## Mission

Build a small, native-first combobox/filterable-select enhancer. Prefer browser/platform primitives, native form semantics, and a compact declarative API over compatibility machinery or framework-specific abstractions.

## Invariants

- The original `<input>` or `<select>` is the form-value owner.
- Generated search/filter inputs are interaction controls and MUST NOT have a `name`.
- The only engine-read attribute on a native element is the liaison `data-filter-for="<select id>"` on an author-supplied filter input (read-only, never written, not `data-*` application metadata). Everything else is configuration on `<combo-box>` or JS only.
- `input+datalist` means free-form text; `select` means constrained values.
- `<select multiple>` is the multiple-value model. Do not invent a hidden serialized state.
- For a `<select>`, option identity is the `HTMLOptionElement`; `option.value` is serialized payload only. Duplicate `value`s are distinct choices; selection order, chips and `remove`/`move` key on the exact option (a `WeakMap` for chips keeps `data-value` inspection-only). Resolving a bare value means the first selectable matching option; a bare-value `select` never materializes a new option.
- `<combo-box>` is a declarative lifecycle boundary only: the contained `<select>`/`<input list>` stays the value owner. `src/` is pure ESM with zero `window.*`/`globalThis.*`. Importing `src/index.js`/`combobox.js`/`combo-box.js` must never touch `customElements`; only `src/define.js` (and the classic build generated from it) registers the element. Test-only globals are confined to the Playwright harness (`test/browser/helpers.js`).
- Anything the engine mutates on an element it does **not** own (filter input, source input/select, `<label>`) must be snapshot/restored exactly by `dispose()`: attributes via one `captureAttributes(...).restore()` snapshot, invented `<label>` ids stripped again.
- The custom `tokenize` seam returns `{ tokens: string[], rest?: string }`: `tokens` are complete and consumed, `rest` is the trailing incomplete text that must keep living in the input (default `""`). An array-returning tokenizer is not a valid contract.
- Keep catalogue order, result order, and selection order separate.
- Remote results are transient. Do not append every remote result to the native select; materialize a native option when a remote item is selected.
- Enhanced picker = Popover top layer + `@lekoala/floating` placement (`autoUpdate()` follows scroll/resize while open). The coordinate model uses the JS-only `coordinateSpace` option (`"viewport"` default → viewport + fixed, `"document"` opt-in → document + absolute; an invalid value falls back to `"viewport"`). Resolved options are a frozen construction-time snapshot; the coordinate model is read when an opening starts and remains fixed while open. No layout inference is performed. Do not add `getBoundingClientRect()` placement, global scroll/resize positioning listeners, `dropdownParent`, CSS Anchor Positioning, or modal-specific positioning hacks.
- Use `popover="manual"`; outside-click/Escape behavior is owned by the component to avoid light-dismiss races with focus-driven opening.
- ARIA model: focus stays on the input; `role=combobox` + `aria-activedescendant`; picker is `listbox`; results are `option`.
- Strings rendered by the core are text, not HTML. Rich renderers return DOM Nodes.
- Value mutations dispatch native `input` then `change`, and do not fire them when the value did not change.
- All `combobox:before*` events are synchronous, cancellation-only decision points. They are not mutation hooks: starting another mutation or search from one is unsupported, except that a cancelled `beforefilter` transfers filtering to the application (`setResults()`/`applyFilter()`). Do not pretend DOM cancellation can await a modal; asynchronous creation preparation belongs inside `create()`.
- The create callback owns asynchronous preparation, including confirmation. A falsy result is a voluntary refusal and mutates nothing; `true` means the default `{ value: label, label }` item. A rejected promise is an application error surfaced via `combobox:createerror`. A user cancelling a confirmation dialog must resolve falsy, not reject.
- Removal and clearing are synchronous mutations. Applications own confirmation workflows: either confirm before calling `remove()`/`clear()`, or cancel the synchronous `before*` attempt and retry the mutation once confirmed.
- Creation preparation runs for brand-new creations only, after synchronous `beforecreate`; selecting an existing option never runs it. A rule covering every addition is a synchronous `combobox:beforeselect` handler on the native source.
- Tokenized/separator creation is strictly sequential: per token, existing → select, else `canCreate` → `beforecreate` → create preparation → select, then the next token. Never `Promise.all` a batch. `maxItems` is re-evaluated between tokens. A trailing incomplete token stays in the input. One creation/token batch runs at a time and a repeated creation intent is ignored rather than queued; typing is locked only while an actual asynchronous `create()` preparation is in flight.
- `maxOptions` is a rendering cap only. `results.length` may be 500 with `maxOptions: 20`; at most 20 options render. `0` means no cap. `loadMore()` may enrich the result store but must never bypass `maxOptions`; a pagination UI is a separate concept.
- The JavaScript API and `<combo-box>` attributes are the **two** canonical configuration surfaces. `<combo-box>` attributes expose simple serializable behavior declaratively (booleans honor `="false"`); JavaScript options expose the same configuration plus functions and structured behavior. Native form semantics (name, multiple, required, disabled, optgroup, selected) remain on the enhanced `<input>`/`<select>`. `data-*` attributes on source items are application metadata exposed via `item.data`, never combobox configuration; there is no generic `data-*` → option mapping and no source-level `data-*` configuration API.
- `createOnBlur` means actually leaving the combobox. A blur caused by internal interaction (picker click, adornment action, chip removal, clear) must never create input. IME composition (`isComposing`) also blocks blur-creation.
- `maxItems` never corrects pre-existing native state at init/refresh. Six selected options with `max-items="5"` keep all six; the cap only blocks future additions. This matters for server-rendered content and form reset.
- Persistence contract: `setResults()`/`clearResults()` never touch the native source. `setOptions()` replaces the catalogue but preserves every *selected* native option whatever its origin (created or materialized); a materialized option that is no longer selected is dropped when absent from the new catalogue. `form.reset()` restores the authored default selection and never rewrites the catalogue.
- `labelField`/`valueField` map data objects only; real `<option>` elements are already canonical `{ value, label }` and are not reinterpreted.
- No core option auto-injects a clear button. A clear affordance is authored by the application and calls `clear()`.
- Light DOM is a styling/interoperability choice, not a public mutation API. External source mutations are supported only through the documented `sync()`/`refresh()` contract; arbitrary structural mutation is answered by "do not do that" or re-initialization, not by more defensive synchronization.
- Async work prepares data or authorization; it must not keep a suspended local mutation. Once authorization and data are ready, the local native commit is synchronous, projected once, then notified. A stale async preparation emits no commit notification.

## Progressive enhancement

Modern browsers are the preferred target. Unsupported browsers must not break the form.

Fallback may add only low-cost behavior that does not recreate the picker engine. Current example: a creatable native multiple select can get an unnamed Add input. Do not grow fallback into a second implementation.

## Non-goals

Do not add without a concrete use case and design review:

- plugin architecture;
- virtualization;
- drag/drop chip sorting;
- caret positions between chips;
- checkbox dropdowns;
- Bootstrap JS dependency;
- a custom AJAX configuration language.

Ordering itself is a core concern. Expose model operations (`move`) and keyboard-accessible behavior; let applications add drag/drop externally if they truly need it.

## Public seams to preserve

Filtering/search: `match` (includes | startswith | fuzzy | pattern | function), `searchFields`, `filter`, `score`, `sort`, `beforefilter`, `applyFilter`.

Async data: `shouldLoad`, `load(query, { signal, cursor, source, input, combobox })`, `beforeload/load/loaderror`, transient `setResults`, future cursor pagination.

Creation: `createFilter`, sync/async `create`, `beforecreate/create/createerror`.

Value/API: `select`, `remove`, `clear`, `addOption`, `setOptions`, `sync`, `getSelectedValues`, `getSelectedItems`, `move`.

Element/registration: `defineCombobox()`, `upgrade`, `configure`, `whenReady`, `dispose`. The official name is fixed to `combo-box`; an application-specific tag is a native subclass of the exported `ComboBoxElement`. Registration is always explicit: the engine modules never call `customElements.define` on load — `src/define.js` is the designated side-effect entry and the sole input to the generated classic build.

Lifecycle: `init`, `getInstance`, `getOrCreateInstance`, `show`, `hide`, `dispose`.

## Working style

- A scenario outside the supported mutation contract is not a product defect. Classify findings as product defect, unsupported usage, architectural debt or optimization; fix only product defects in supported usage.
- Before adding a guard, name the state authority and check whether the invalid transition can be made impossible by construction. Removing a mutation path beats adding defensive synchronization.
- Keep the implementation readable before making it clever.
- Prefer a small helper with an explicit contract over a new generic abstraction.
- Do not add aliases or compatibility options without a concrete current use case.
- When behavior changes, update the relevant docs and add/adjust a browser test in the same change.
- Record user-facing changes in the `Unreleased` section of `CHANGELOG.md`. Group related changes by their effect for users. Internal changes need an entry only when they affect users.
- Test the native source state, not only generated DOM.
- Organize test files and `describe` groups semantically, by behavior or public
  contract (for example tokenization, forms, lifecycle or ordering), within each
  test level. Add regression tests to the relevant suite; split mixed suites
  when needed. Do not group or name tests by their origin (audit, review, model,
  issue or implementation batch), or use catch-all files such as `features` or
  `fixes`. Preserve coverage, fixtures and browser support/skip conditions when
  moving tests.
- Any bug involving focus, keyboard, popover state, forms, validation, browser layout, IME, or ARIA needs a real-browser regression test.
- Unit-test pure matching/tokenization/order helpers after extraction; do not use a DOM shim as a substitute for browser interaction tests.
- Work inside the project directory. Use the gitignored `.temp/` folder for throwaway artifacts (screenshots, ad-hoc scripts); never write outside the workspace.
- During implementation, run `bun run check`. Regenerate committed artifacts with `bun run sync` once the source change is complete. `bun run verify` is the final pre-commit/release gate; a drift between committed artifacts and a fresh `sync` is a `verify`/CI failure, not a day-to-day `check` failure.

### Lifecycle boundaries vs defensive reentrancy

Synchronous `before*` events are cancellation-only decision points. Arbitrary component mutations from these listeners are outside the supported contract.

Disposal is a distinct lifecycle concern, not another mutation authority. Preserve the existing lifecycle checks at external callback boundaries where teardown can legitimately occur.

Do not propagate defensive checks throughout internal call chains merely because arbitrary application code could theoretically invalidate an intermediate state.

Before proposing a new guard, identify the supported usage, the lifecycle boundary, and the observable product defect. Prefer enforcing the contract or centralizing an existing invariant over adding another defensive mechanism.

## Commands

```bash
bun install
bun run lint
bun run typecheck
bun run test          # unit tests
bun run check         # source quality only: syntax + lint + typecheck + unit (never touches dist/)
bun run sync          # regenerate committed artifacts: bundle + CSS + dist/types + custom-elements.json
bun run verify        # final gate: check + sync + type consumer + generated drift + package contract
bun run test:types    # TypeScript consumer contract (needs sync first)
bun run test:browser  # Chromium behavior suite (source ESM)
bun run test:dist     # dist bundle smoke (needs sync first)
bun run check:package # npm tarball contract
bun run check:generated # drift gate for dist/ + custom-elements.json (part of verify)
bun run check:all     # verify + firefox/webkit browser matrix + dist smoke
```

`check` = syntax + lint + typecheck + unit. It never builds and never runs the drift
gate: a source edit mid-task legitimately produces temporary drift. `verify` is the
final pre-commit/release gate — it regenerates (`sync`) and then rejects any deviation
between the artifacts present before regeneration and the artifacts produced from the
current sources. The gate fingerprints files directly and never reads Git, so
uncommitted regenerated artifacts can pass. The behavioral browser suite targets the
ESM source; only `test/dist` exercises the generated bundle.

The agent's gates are:

- after editing `src/`: `bun run check` + `bun run test:browser`, then `bun run sync`
  followed by `bun run test:dist` so the regenerated bundle is exercised;
- CSS-only changes (`src/combobox.css` + targeted visual test): `bun run check`, then
  the layout-sensitive subset only (`css-polish`, `forced-colors`, `rtl`, `layout`),
  then `bun run sync` + `bun run test:dist`. The full `test:browser` suite is reserved
  for engine (`src/*.js`) changes and pre-commit runs — CI (`.github/workflows/ci.yml`)
  runs the full matrix on push/PR anyway, so a full local pass per visual iteration
  is disproportionate;
- test-only/doc-only changes: `bun run check` + `bun run test:browser`.

Committing happens only when the user explicitly asks.

The demo (`demo/index.html`) always loads the generated classic `dist/combobox.js` and
`dist/combobox.css` (self-registers `<combo-box>` with zero globals), so it works over
both http(s) and `file://` after a single `bun run sync`. The demo validates the
distributable; the source ESM is exercised directly by the unit/browser test suites.
Generated artifacts are committed; never hand-edit `dist/` or `custom-elements.json` —
the `verify`/CI drift gate rejects out-of-sync generated files.

## State transitions (review checklist)

Most regressions live between two moments, not inside one code path. Review and test every change against these:

- **Authority and epochs**: `#editEpoch` (typed intent), `#commitEpoch` (selection/value authority), `#searchEpoch`/`#closeEpoch` (picker intent). Capture an epoch at intent creation, revalidate exactly after every `await`, and never compare unrelated epochs with arithmetic. An effective form reset is a selection-authority change (it invalidates even at identical selection); a cancelled reset invalidates nothing.
- **One creation pipeline** (`#create`) for enhanced, fallback and tokens; entry points use `#mayConsume`; `create()` prepares brand-new items only after `beforecreate`; an already-selected match is an idempotent success with no value event.
- **Rebuild vs dispose**: a rebuild drops transient state (query, results, pending creation, open picker) and preserves durable state (native selection, option identity, explicit selection order); `dispose()` restores the native source exactly and rejects a pending `whenReady()`.
- **After every `await`** (`create`, `load`): re-check that the instance is alive and that the target (option, query, open state, existing match) is still what the operation started with. A stale intent never wins over a newer one and never emits a commit event.
- **One helper per invariant** (`#isLocked()`, `#isRemovable()`, `#findCreateMatch()`…), applied on every path: keyboard, pointer, programmatic API, tokenization, blur, fallback. A per-path check is a future bug.
- **Effective native state, not the IDL property**: `:disabled` (covers `<fieldset disabled>`), `defaultSelected`/`form.reset()`. When mirroring state onto a control the engine generates or drives, write only what it does not inherit natively, so the platform keeps it in sync when an ancestor changes.
- **External changes**: the native source (or an ancestor) may change without going through the API, including during an `await`. Define what is re-read on `refresh()`/`sync()`; unsupported mutations do not acquire a guarantee merely because the engine happens to tolerate them today.
- **Lifecycle**: construct twice, connect → disconnect → reconnect, calls after `dispose()`, `dispose()` while a create/load preparation is pending.
- **Concurrency test shape**: A pending → B mutates the same state → B finishes first → A cannot overwrite B and emits nothing.
- **Distribution**: a test passing on `src/` does not validate the bundle; `test:dist` covers it. Publishing requires the CI browser matrix and `test:dist` to be green — `prepublishOnly` (`verify`) alone does not run browsers.

## Definition of done for a feature

A feature is not done until:

1. the native/fallback behavior is known;
2. the enhanced keyboard path is specified;
3. source/form state stays correct;
4. lifecycle/events are documented;
5. cancellation/error/disabled cases are considered;
6. browser tests cover the normal path plus at least one edge case;
7. `dispose()` restores/cleans up anything the feature changed.
