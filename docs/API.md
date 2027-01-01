# API reference

This documents the API surface shipped in `@lekoala/combobox`. Its exact contract
may still evolve in a later 0.x.

## Initialization

```js
Combobox.init("select.my-combobox", options);

const combo = new Combobox(element, options);
Combobox.getInstance(element);
Combobox.getOrCreateInstance(element, options);
Combobox.supported;
```

`new Combobox(element)` on an already enhanced element disposes the current
instance first, so the new one always captures the authored native state;
`getOrCreateInstance()` returns the existing instance instead.

`init()` is a discovery/creation API, not a reconfiguration API. It accepts:
- a CSS selector, globally or scoped to a root;
- a root `Element`/`Document` **plus an explicit selector**;
- a list of source elements (`NodeList` or array).

```js
Combobox.init("select");
Combobox.init("select", options);
Combobox.init(root, "select");
Combobox.init(root, "select", options);
Combobox.init([select1, input2], options);
Combobox.init(nodeList, options);
```

Discovery is always explicit: an element root without a selector (or a bare
`init()`) finds nothing — there is no implicit `data-*` marker.

An element that already has an instance is returned as-is and **never** reconfigured — `init(root, { maxItems: 3 })` followed by `init(root, { maxItems: 10 })` upgrades nothing twice and silently reconfigures nothing. Unsupported elements inside a collection are ignored without invalidating the call. `init()` returns the array of `Combobox` instances.

## Element and registration

The engine is wrapped by an autonomous custom element `<combo-box>` (no Shadow DOM, not form-associated). The child `<input>`/`<select>` remains the form-value owner.

Importing the library never registers anything. Register explicitly:

```js
defineCombobox(); // registers <combo-box>, idempotent
```

`defineCombobox()`:
- registers `<combo-box>` with `ComboBoxElement` in the global `customElements`;
- is idempotent — the second call returns the same constructor and never throws;
- returns the `ComboBoxElement` constructor for convenience.

The official component name is fixed. An application-specific tag is native
subclassing on the exported class:

```js
import { ComboBoxElement } from "@lekoala/combobox";

customElements.define("app-combobox", class extends ComboBoxElement {});
```

### Instance surface

- `box.upgrade()` enhances the first direct child `<select>`, else the first direct child `<input list="…">`. Safe to call repeatedly; returns the `Combobox` instance or `null` until a source child exists.
- `box.combobox` is the underlying `Combobox` instance (or `null`).
- `box.whenReady()` returns a promise resolving to the `Combobox` instance once upgraded. If the element is disposed before it ever upgrades, the promise rejects with an `AbortError`; a rebuild does not reject it.
- `box.configure(options)` merges JavaScript-only options (remote `load`, `create`, renderers); JS options always win over attributes.
- `box.dispose()` tears the engine down, restores the native source, and settles a still-pending `whenReady()` (rejection with `AbortError`).

Child lookup is **direct children only**: a source nested inside another element is not found.

### State: value, interaction text and query

Three states stay distinct and must not be collapsed into one another:

| State | Owner | Meaning |
| --- | --- | --- |
| `source.value` / selected options | native form control | what the form submits |
| `combobox.input.value` | interaction input | visible text, which may be a selected option's label in a single select |
| `combobox.query` | engine | the search currently applied to the result store |

`search(query)` applies a search without touching the visible text; `setQuery(value)` writes the interaction input first and then searches. In a single select the input can show the selected label while `query` stays `""`.

### Result state

The observable state is exposed through read-only getters; mutation goes
through the documented methods (`search`, `setQuery`, `setResults`, `select`,
`remove`, `move`, …). The instance, its resolved `options` and the arrays
exposed by `filteredItems`/`results` are construction-owned and frozen;
`selectionOrder` is returned as a copy. Reconfiguration is `box.configure()`
(which rebuilds the engine) or a new imperative instance, never a write to
`combobox.options`.

- `combobox.loading` is true while a remote `load()` is in flight.
- `combobox.creating` is true while an async `create()` callback is in flight.
- `combobox.busy` is the merged view (`loading || creating`) used by rendering and navigation. A pending creation and a pending remote load are independent: whichever settles first never clears the other's state.
- `combobox.query` is the applied search; `combobox.activeIndex`, `combobox.filteredItems` and `combobox.results` are read-only views.
- `combobox.disposed` is true once `dispose()` ran or a replacement instance took over the source.
- `combobox.signal` is a read-only `AbortSignal` that aborts on `dispose()`. Use it for application work that must stop with the instance; the former `abortController` field is no longer exposed.

### Lifecycle

- element connected → `upgrade()` runs on the next microtask;
- element removed → teardown is deferred until a microtask confirms the element is truly gone, so a simple DOM move does not destroy state;
- attribute changes on observed attributes rebuild the instance.

**A rebuild is a full engine replacement, not a disposal of the wrapper.**
`box.configure(options)` and any change to an observed attribute capture the
durable state, tear the current engine down on a microtask, and construct a new
one for the same source. Consequences:

- a `Combobox` reference obtained before the rebuild is **stale** — it is not
  updated in place, and its state/listeners are gone;
- native selection and the option-identity order maintained by
  `selectionOrder: "selected"` survive a rebuild. Ephemeral interaction state
  does not: the typed filter, focus, active row and open picker are reset;
- listeners attached to the generated interaction input (`combo.input`) must be
  re-attached after a rebuild; hold the current instance instead of caching one;
- `box.combobox` always returns the current instance; `box.whenReady()`
  resolves the current instance only when the element is upgraded, so for a
  live element prefer `box.combobox`;
- `box.configure()` merges options **shallowly** (`{ ...current, ...options }`);
  replacing a nested object (e.g. `render`) replaces the whole object;
- `combobox:ready` fires with `detail.combobox` on every upgrade, including
  rebuilds — it is the reliable hook to (re)wire per-instance behavior;
- if the new engine cannot be constructed (for example a missing `<datalist>`),
  the element stays inert but native: `box.combobox` is `null`, no
  `combobox:ready` is emitted, and the error is not swallowed. A later
  `upgrade()` recovers it, and `whenReady()` remains pending until then.

A **form reset** follows the native contract and is also an authority change:
an effective reset invalidates pending searches, creations, removals and
clears, even when the selection it restores is identical to the current one. A
reset cancelled by `preventDefault()` invalidates nothing. The picker may stay
open, but it is repainted from the restored native state and never receives a
late remote result.

### Observed attributes

The table below is driven by a single `OPTION_ATTRIBUTES` schema in
`src/combo-box.js`: presence in that schema means the attribute is observed
and maps to an engine option. Numeric attributes (`min-chars`, `max-items`,
`max-options`, `debounce`) accept integers only; an invalid or non-integer
attribute value is ignored and the DEFAULTS value applies instead of a `NaN`
leaking into the engine.

| Attribute | Option |
|---|---|
| `create` | `create: true` |
| `placeholder` | `placeholder` |
| `chip-class` | `chipClass` |
| `search` | `match` |
| `min-chars` | `minChars` |
| `max-items` | `maxItems` |
| `max-options` | `maxOptions` |
| `selection-order` | `selectionOrder` |
| `separators` | `separators` (pipe-delimited: `",|;"` ⇒ `[",", ";"]`) |
| `create-on-blur` | `createOnBlur: true` |
| `close-on-select` | `closeOnSelect: true` |
| `autoselect-first` | `autoselectFirst: true` |
| `tab-select` | `tabSelect: true` |
| `toggle-selected` | `toggleSelected: true` (multiple only: keep selected rows visible, Enter/click deselects) |
| `search-fields` | `searchFields: ["label", "email", ...]` (comma-delimited) |
| `label-field` | `labelField` |
| `value-field` | `valueField` |
| `load-on-empty` | `loadOnEmpty: true` |
| `allow-empty-option` | `allowEmptyOption: true` |
| `debounce` | `debounce` |

Boolean attributes honor `="false"` to turn off and `="true"` (or plain presence)
to turn on.

The JavaScript API and `<combo-box>` attributes are the **two canonical
configuration surfaces**. `<combo-box>` attributes expose simple serializable
behavior (boolean / number / enum / short string / short list) declaratively;
JavaScript options expose the same configuration plus functions and structured
behavior. Native form semantics stay on the enhanced `<input>`/`<select>`.
`data-*` attributes on **source items** are application metadata exposed as
`item.data` (e.g. they feed `search-fields="label,email"`), never combobox
configuration — there is no generic `data-*` → option mapping and no
source-level `data-*` configuration API. Wrapper options set in JavaScript take precedence over markup.

### Declarative surface freeze (0.1)

The `OPTION_ATTRIBUTES` schema is the **frozen declarative surface for 0.1**: the
attribute → option table above is a commitment, not a proposal. The rule:

- **primitive / simple serializable config** → an attribute (`present`/`absent`,
  numbers, enums, short strings, pipe-delimited lists);
- **function / object behavior** → JavaScript-only.

Consequently these are intentionally **JS-only** and have no `<combo-box>`
attribute: `create` (function form), `createFilter`, `tokenize`, `load`,
`shouldLoad`, `filter`, `score`, `sort`, `render`, `messages`,
`coordinateSpace`, `anchor`, and the `loadMore()` method. `maxItems`/`maxOptions`
are documented separately: `maxItems` caps selection, `maxOptions` caps rendered
rows (see Core options above).

Config must never be smuggled onto the **source** element via `data-*`; the
liaison between a `<select>` and an authored filter `<input>` uses the
proprietary `data-filter-for` attribute (see ARCHITECTURE.md), which is
configuration, not application metadata.

### Event

`combobox:ready` fires (bubbles) on the element once the engine instance exists, with `detail.combobox` and `detail.source`.

## Core options

```js
{
  placeholder: "Search…",
  chipClass: "",            // space-separated author classes; replaces the default chip skin
  messages: {
    add: "Add",               // fallback Add-control label
    noResults: "No results",
    loading: "Loading…",
    loadError: "Failed to load results",
    create: (query) => `Create “${query}”`,
    remove: (label) => `Remove ${label}`,  // chip remove-button accessible label
    position: (label, position, total) => `${label} position ${position} of ${total}`,
  },
  minChars: 0,
  match: "includes",       // includes | startswith | fuzzy | pattern | function
  searchFields: ["label"],
  filter: null,
  score: null,
  sort: null,

  create: false,            // true | sync/async function
  createFilter: null,
  createOnBlur: false,
  maxItems: 0,              // selected-value cap; never mutilates init state
  maxOptions: 0,            // rendering cap only; 0 = unlimited
  separators: [],           // full separator strings (multiple select)
  tokenize: null,           // custom tokenizer seam
  closeOnSelect: undefined, // default: single true, multiple false
  autoselectFirst: false,
  tabSelect: false,          // true: Tab commits the active option / eligible create like Enter
  toggleSelected: false,    // multiple only: selected rows stay visible; Enter/click deselects
  labelField: undefined,
  valueField: undefined,
  load: null,
  shouldLoad: null,
  debounce: 200,
  loadOnEmpty: false,

  selectionOrder: "source", // source | selected
  anchor: null,             // optional consumer-authored HTMLElement
  coordinateSpace: "viewport",  // viewport | document (JS-only)

  render: {
    option: null,
    item: null,
    group: null,
    loading: null,
    error: null,
    noResults: null,
    create: null,
  },
}
```

`messages` centralizes every string the component generates, so i18n is a single object:

```js
new Combobox(select, {
  messages: {
    noResults: "Aucun résultat",
    loading: "Chargement…",
    loadError: "Impossible de charger les résultats",
    create: (query) => `Créer « ${query} »`,
  },
})
```

The full catalog is `add` (fallback Add-control label), `noResults`, `loading`, `loadError`, `create(query)`, `remove(label)` (chip remove-button accessible label) and `position(label, position, total)` (spoken position).

`placeholder` deliberately stays top-level: it maps to the `<combo-box placeholder="…">` attribute and is structural input state, not generated text. It supplies the generated select filter or an input+datalist source only when that interaction input has no authored native `placeholder`; `dispose()` restores authored input state exactly. `render` stays separate from `messages` — messages are the accessible/bypassable text fallback, renderers return DOM.

#### Localization

Shipped base translations live in `src/locales/<lang>.js` and are importable through the `@lekoala/combobox/locales/*` subpaths. Importing one applies it to the engine defaults as a side effect:

```js
import "@lekoala/combobox/locales/fr";       // application-level default becomes French
// or: await import("@lekoala/combobox/locales/fr");
```

```html
<script type="module" src="https://unpkg.com/@lekoala/combobox/src/locales/fr.js"></script>
```

Available locales: `en`, `fr`, `nl`, `de`, `es`, `it`, `pt` (European Portuguese), `ru`, `zh-CN`.

Semantics (mirroring data-grid):

- A locale only affects comboboxes created **after** the import: instances snapshot their `messages` at construction time. Existing instances keep their current text — reconfigure them explicitly with `options.messages` or re-create them.
- Per-instance `messages` always win over the locale defaults.
- `placeholder` is intentionally **not** part of the locales: it is structural input state and stays application-authored.

Programmatic control (re-exported from `src/index.js`):

```js
import { Combobox } from "@lekoala/combobox";
Combobox.getDefaultMessages();              // shallow copy of the current catalog
Combobox.setDefaultMessages({ noResults: "Custom" }); // merge; missing keys keep current values
```

`setDefaultMessages` merges (partial objects are fine) and never replaces the producer functions unless a replacement is provided. It does not refresh already-created instances — same contract as the locale imports.

`ComboBoxElement` exposes the same `getDefaultMessages()`, `setDefaultMessages()`
and `setDefaultChipClass()` statics, delegating to the shared engine defaults.
With the classic script, access them through the registry after loading the
script and before creating instances (defer authored markup until after setup
when necessary):

```js
const ComboBox = customElements.get("combo-box");
ComboBox.setDefaultChipClass("badge primary");
ComboBox.setDefaultMessages({ noResults: "Custom" });
ComboBox.getDefaultMessages(); // shallow copy
```

`Combobox.setDefaultChipClass("badge primary")` sets the chip classes for future
instances. Each instance takes a snapshot at construction; its explicit `chipClass`
option (including `""`) wins. Call `Combobox.setDefaultChipClass("")` to reset the
global default. JavaScript nullish class values normalize to `""` (the library
skin). `<combo-box chip-class="badge primary">` supplies the declarative
equivalent; changing the attribute follows the usual full-rebuild lifecycle.

Classes are split on whitespace. Empty or whitespace-only classes use the default
library skin (`cb-chip-skin`). With author classes, the host stylesheet owns chip
colors, border, radius, typography, height and start padding. The library keeps
layout, label truncation, block/end padding for the remove button, remove-button styling
and the keyboard focus ring. Structural rules use `.cb-chips > .cb-chip` so they
win over a single author class in either stylesheet order; the skin remains
author-controlled. `cb-chip`, `cb-chip-label` and `cb-chip-remove` remain
available. Classes are reapplied on every render, including `sync()`, `setOptions()`
and form reset. Native fallback creates no chips; source values, events, creation behavior
and disabled behavior are unchanged, and `dispose()` removes the generated chips.

### Chip remove geometry

Remove-button geometry uses `--cb-chip-remove-size` (default `1.4286em`) and
`--cb-chip-remove-inset` (default `0.1429em`). The inset is padding inside the
chip border, shared by the block edges and inline end. The default chip grows
with its button, inset and border. For a host badge with a fixed height, map
both variables to its slot geometry: button size + twice the inset + twice the
border width must equal the badge height; its label must also fit that height.
The invisible hit area extends to at least a 24px square without painting a
larger background. Removal, focus, events and native selection behavior stay
the same.

```css
.badge {
  --cb-chip-remove-size: var(--badge-slot-size);
  --cb-chip-remove-inset: var(--badge-slot-inset);
}
```

### Deliberately not config options

No `fixed`, `dropdownParent`, `width`, `server`, `queryParam`, `serverDataKey`, `allowHtml`, Bootstrap modal options, or plugin registry.

`anchor` is the narrow composition seam for a consumer-authored control shell.
The picker uses that element as the `@lekoala/floating` reference for geometry
and as its internal-interaction boundary. This lets an input-backed combobox sit
beside application buttons/tokens without teaching the core what those adornments
mean. The anchor is not mutated by the engine.

`coordinateSpace` (`"viewport"` default, `"document"` opt-in, JS-only, no
attribute) controls how the popup is positioned. `"viewport"` is the default
and uses `position: fixed`. `"document"` uses `position: absolute` and is an
explicit optimization for layouts where the reference is known to move with
root-page scrolling. No layout inference is performed. See the
[`@lekoala/floating` coordinate-space docs](https://github.com/lekoala/floating#coordinate-space).

The value is part of the construction-time configuration snapshot and is read
when the picker opens; it stays frozen for that opening. `document`
coordinates assume an anchor that moves with the page — inside a
fixed/sticky lineage or a stuck container the picker detaches until
`autoUpdate()` corrects it. `demo/position-modes.html` compares both modes
side by side with a sequential measurement.

## Item shape

Canonical normalized item:

```js
{
  value: "205",
  label: "Eva Dupont",
  disabled: false,
  selected: false,
  group: "Specialists",
  data: { ... },
  title: "Tooltip text",
  option: HTMLOptionElement | null,
}
```

Remote/transient results usually have no `option` until selected.

## Filtering

### Matching modes

Every strategy is applied to **each `searchField` value independently** — the
fields are never concatenated, so a match can never span field boundaries. The
strategy decides *how a field matches*, not *which fields are merged*. The
pipeline is `query → match (per field) → filter → score/sort → maxOptions`;
an empty query skips matching entirely (the matcher has nothing to decide) but
`filter` admissibility still applies.

| Mode | Behavior |
|---|---|
| `includes` (default) | plain substring within one field (case- and accent-insensitive) |
| `startswith` | a field starts with the query |
| `fuzzy` | lightweight subsequence match within one field: every non-space query character appears in order (over already-normalized text, so `som` matches `Sómething`). It **never re-ranks** — catalogue order is preserved; use `score`/`sort` for custom ranking |
| `pattern` | escape-hatch regex on a field: the query string becomes a `RegExp` with the `i` flag only (never a caller-supplied regex, so no stateful `g`/`y` matcher); case- and accent-insensitive — `liège`, `Liège`, `LIEGE` and `liege` all match each other while regex structure (classes, anchors) is preserved. An invalid regex yields no results, never an error. JavaScript regex execution cannot be timed out: use this mode only for trusted/bounded patterns, not unrestricted user-authored regexes; use `includes`/`startswith`/`fuzzy` or a custom matcher for untrusted input |
| `function` | `match(item, query, { combobox })` fully owns matching |

`searchFields` reads only own properties on an item or its `data` object; inherited properties are ignored. Built-in matchers prepare the query once per filtering pass, without caching catalogue values.

Multi-token cross-field matching (e.g. `jean paris` matching a name *and* a
city) is deliberately **out of scope** for the matcher; it belongs to
application-level query tokenization, not to `match`.

Declarative entry: `<combo-box search="fuzzy">`; imperative: `match: "fuzzy"`.

### `data-filtered` state mirror

`data-filtered` mirrors the dataset's *filtered* state — not the picker's
*visibility*. While a filter query is active, source `<option>`s that do not
match carry the attribute; it is removed as soon as the query is empty and on
`dispose()`. Opening or closing the popup does **not** touch it: visibility and
filtering are orthogonal. Apps may style or query `[data-filtered]` as their
temporary `:filtered` while the native primitive is not yet interoperable.
The active row is picker interaction state, exposed only through ARIA on the
interaction input and the generated rows; the engine never writes an
application-authored `data-active-option` on source options.

### `search(query, options)`

Runs the full `beforefilter → optional load → filter → render` pipeline.
It deliberately does not assign the interaction input's visible value.
`show` defaults to `false`, including during a remote load: a closed picker
stays closed. Pass `{ show: true }` to show both loading and results. A later
`hide()` (blur, Escape, outside click) cancels that opening intent: a response
landing afterwards updates the results without reopening the picker. Every
search supersedes any pending load, including one whose `beforefilter` is
cancelled, so a stale response never overwrites application-supplied results.
While the loading or error row is shown, no result row is navigable or
selectable.

### `setQuery(value, { show = true, reason = "api" })`

Assigns the visible interaction text, synchronizes `combo.query`, then runs the
normal search pipeline. Like native programmatic value assignment, it does not
emit `input`/`change`.

### `clearQuery({ show = false, reason = "api" })`

Equivalent to `setQuery("")`, with a closed picker staying closed by default.
It is intended for action-like results that transform application state from a
cancellable `combobox:beforeselect` handler.

### `applyFilter(query, { show })`

Runs local filtering without firing `beforefilter` or initiating load. Intended after an application cancels `beforefilter` and provides results itself.

**Choosing between the three search entry points:** `search(query, …)` is the
complete pipeline (used to restart the current search or drive a remote
datasource); `setQuery(value, …)` is the programmatic "type into the combobox"
operation (visible text + `combo.query` + pipeline, no native `input`/`change`);
`applyFilter(query, …)` is the low-level local-only primitive reserved for the
canceled-`beforefilter` escape hatch. If you just want a filtered view of
locally-known options, `setQuery` is the intended call.

### `setResults(items)`

Sets transient picker results. Does not rewrite the native select catalogue.
The handoff starts a new result session: it aborts any pending remote load and
drops the cursor/error that belonged to the previous result owner. It is
normally followed by `applyFilter()` after a cancelled `beforefilter`.

When a load is in progress (including from a `combobox:load` or
`combobox:loaderror` listener), the supplied results immediately replace the
loading row using the current query. The superseded search does not emit
`filter`; call `applyFilter()` when you need that notification, another query or
an explicit opening.

### `clearResults()`

Returns to source-backed results, aborts any pending load and invalidates its
pagination cursor. It never mutates the native source or selection.

### `setOptions(items, { preserveSelected })`

Explicitly replaces the durable native source catalogue. This is intentionally distinct from `setResults()`.

### Durable catalogue vs transient results (contract)

```text
results transitoires
      ↓ sélection / create
source native matérialisée
      ↓
préservée lors des remplacements tant qu'elle est sélectionnée
```

Concretely:

- **`setResults()`/`clearResults()` never touch the native source.** Transient
  results exist only in the picker; dropping them cannot remove or add a single
  `<option>`.
- **Selecting a transient result materializes exactly that one native option**;
  `create` materializes the created option. Both become ordinary catalogue
  entries.
- **`setOptions()` replaces the catalogue but preserves every native option that
  is currently selected, whatever its origin** (`preserveSelected`, the default
  for a select source). Preservation keeps the **same nodes** — option identity,
  `data-*`/title/disabled metadata and the authored `defaultSelected` reset
  baseline all survive — so references held by `remove()`/`move()` stay valid
  and `form.reset()` still restores the authored defaults. A created or materially-realized option therefore
  survives `sync()`, `clearResults()` and a `setOptions()` **as long as it is
  selected** — and a future `setOptions()` may drop it once it is not.
- A native option that was materialized but is **not selected** is not protected:
  the next `setOptions()` drops it when it is absent from the new catalogue. So
  temporary remote collections never accumulate indefinitely in the `<select>`.
- `form.reset()` follows native `<select>` semantics: it restores the authored
  default selection and never rewrites the catalogue. A created option stays in
  the source after a reset, it just stops being selected. The owner form is
  resolved when reset fires, so assigning or changing it after initialization
  still refreshes chips, query and selected order.

### `sync()`

Refresh from externally-mutated native DOM. `sync()` also drops transient `setResults()` results back to the source catalogue, so it is the explicit synchronization point for catalogue and selection changes made outside the API.

There is no MutationObserver option: direct DOM mutation is not implicitly tracked. Use the supported paths instead:

- `addOption()` for one catalogue addition (synchronous and immediately projected);
- `setOptions()` for catalogue replacement;
- `sync()` after direct `<option>`/`<optgroup>`/datalist structure or programmatic `option.selected` changes;
- `refresh()` after naming/state changes (`aria-label`, `aria-labelledby`, `aria-describedby`, `required`, `readonly`, fieldset state) when transient results must be preserved.

`multiple` is fixed at init time; toggling it requires re-initialization. A native `change` event on the source is also treated as an external value commit and refreshes the projection, because native form semantics may legitimately produce that event.

### `readonly`

`readonly` is not a native `<select>` concept, but the engine accepts it as a declarative interaction lock. It is reflected onto the interaction input when `refresh()`/`sync()` re-read the source. On a `readonly` select the **user interaction** is locked: focus and keyboard navigation never open the picker, chips render without a remove button, and `Backspace`/`Delete`, `toggleSelected`, picker clicks and `createOnBlur` never mutate the selection; chip keyboard reorder (`Alt+Arrow/Home/End`) is locked too. The same interaction lock applies to a natively disabled source, including one inside a `<fieldset disabled>` (`:disabled`, not only the `disabled` attribute), which also disables the interaction input. The engine only writes `disabled` onto the interaction input for what it does not already inherit: a generated input sharing the source's `<fieldset>` follows it natively, so re-enabling the fieldset re-enables the input immediately. Chip remove buttons are rendered from the lock state, so after toggling an ancestor fieldset call `refresh()`. The **programmatic API is untouched** — `select()`, `remove()` and `clear()` still work exactly as on a `disabled` source, because the lock targets interaction, not the JS surface. A native `<input list readonly>` is locked the same way: focus and keyboard never open the picker, so the user cannot change its value through it, while `select()`/`clear()` keep working.

## Remote

```js
load: async (query, {
  signal,
  cursor,
  source,
  input,
  combobox,
}) => {
  return items;
  // or { items, cursor }
}
```

`shouldLoad(query, context)` is the cheap business guard. Example: do not hit an endpoint while a date-shaped query is incomplete.

`loadMore()` is a cursor seam, not an infinite-scroll implementation.
It returns `true` only when a page was applied to the current live instance;
missing cursors, cancelled/failed loads and superseded requests return `false`.
Cancelling a first `combobox:beforeload` lets the normal pipeline filter the
native catalogue; cancelling a page keeps the rows already loaded for that
pagination session.
Starting another remote query, providing application-owned results or clearing
results (including a local query below the loading threshold or `sync()`)
invalidates the previous cursor. Pending searches and pages cannot restore
results or render after `dispose()`.

Remote/transient results never rewrite the native catalogue. Selecting a remote result materializes **that one** native option (`addOption`); unpublished results are dropped by `clearResults()`, a below-threshold local query, or `sync()`. `select()` and picker row activation that replaces or clears the query retire a remote response still in flight: late first rows neither render nor emit `combobox:load` after the selection changed, and a late page cannot extend or emit for the retired result session. In `toggleSelected` mode, an activation that keeps its query is a state change for that same query and leaves its pending remote response or page alive.

A failed `load` (non-abort rejection) shows the same `.cb-empty` family as loading with a `cb-error` modifier (text from `messages.loadError`, overridable via `render.error(query, { error, combobox })`), keeps the selection intact, and emits `combobox:loaderror`. The error belongs to the result session that produced it: it is cleared by the next `load()` that runs, by application-owned `setResults()`, or by a local query that clears the result store. There is deliberately no built-in retry affordance — retry/pagination is application-owned. Returns are `[item…]` or `{ items, cursor }`; `cursor` is stored with that same session, exposed as `combobox.nextCursor` and fed back into `load(query, { cursor })` by `loadMore()`, which appends results and never bypasses `maxOptions`.

`render.error` controls the visible DOM; the live status announcement comes from
`messages.loadError`. When a custom error renderer changes the meaning of the
error, configure `messages.loadError` as its accessible text equivalent too.

## Creation

When async creation returns no item, rejects, produces an invalid item or is
vetoed by `combobox:beforeselect`, the loading row is replaced with the normal
search rows. Input text and native selection remain editable and unchanged by
the refused creation. Errors emit `combobox:createerror`; an `AbortError` is
silent. Completion never opens a closed picker merely to clear loading state.
An existing option always wins over creating a new one. A match that is already
selected is an idempotent success — the typed text is consumed, native selection
and `FormData` do not change, and no `input`, `change` or `combobox:select`
fires (even at `maxItems`). A match that is not selected is selected through the
normal `beforeselect`/native commit path, and selecting it is still gated by
`create`/`createFilter` outside tokenization.
Only one creation runs at a time. A repeated Enter/Tab/blur (or Add click) while
creation is pending is ignored rather than queued; issue a fresh intent after
the operation finishes. Fully local creation is synchronous. When `create()`
returns an actual Promise, the interaction input is temporarily `readonly`, so
typing cannot interleave with preparation. The lock ends when preparation ends,
before validation, the synchronous commit and native value notifications.
`create()` is preparation: it may resolve server data, a confirmation or
business authorization, but the local native mutation is synchronous once it
settles.
A successful materialized creation runs a single post-commit search (owned by
the selection commit), so it triggers one `beforefilter`/`filter` pair and at
most one remote load, not two.
After each asynchronous preparation step, creation rechecks the original edit
and exact native selection. A newer programmatic edit or selection, disposal,
or a source that has become readonly or disabled (including through a fieldset)
discards the stale result without adding an option or emitting
selection/creation value events. This also applies to the fallback Add control;
newer text remains editable. Complete separator tokens commit strictly in
sequence within one batch, and the batch owns the trailing remainder write.
The native fallback has no picker or loading row; its Add input and button
mirror the select's `:disabled` state (at init and on `refresh()`/`sync()`) and
refuse interaction on a disabled select; its Add input uses the
placeholder as its accessible name, or `messages.add` when the placeholder is blank.

Creation and remote loads are independent operations with separate state:
`loading` tracks a remote request, `creating` tracks an async `create()` callback,
and `busy` merges both for rendering/navigation. A creation completing never
hides a still-pending remote loading row (and vice versa); remote requests keep
their normal cancellation and stale-response checks.

### `createFilter(value, context)`

Returns false when typed text must not be offered/accepted as a new option.

Example from a real application requirement:

```js
createFilter(value) {
  const term = value.trim();
  if (term.length <= 2) return false;
  if (term && !Number.isNaN(Number(term))) return false;
  return true;
}
```

### `create`

Boolean `true` means `{ value: text, label: text }`. A function may return the item directly for local creation; no Promise or input lock is involved:

```js
create: (label) => ({ value: slugify(label), label }),
```

Async creation can resolve server identity:

```js
create: async (label, { signal }) => {
  const response = await fetch("/tags", { method: "POST", signal /* ... */ });
  const tag = await response.json();
  return { value: tag.id, label: tag.name };
}
```

## Creation authorization and confirmation

`combobox:beforecreate` is the synchronous cancellation point for a brand-new
typed creation. It runs before the `create()` preparation callback. `createFilter`
remains the synchronous admissibility rule. An existing native match is
selected directly: it never runs `beforecreate` or the `create()` callback,
because nothing is being created. A transient result is selected directly only
when its row is active; a typed label that merely matches it otherwise runs
`beforecreate` and `create()`.

The create callback owns asynchronous preparation. A falsy result is a
voluntary refusal and mutates nothing; `true` means the default
`{ value: label, label }` item; a rejection is an application error surfaced as
`combobox:createerror` (detail `{ label, error }`). A result carrying
`disabled: true` is ineligible because it cannot become a submittable value:
creation is refused before materialization, with zero catalogue or value
mutation.

```js
create: async (label, { signal }) => {
  if (!(await confirmDialog(`Add ${label}?`))) return null;
  return true;
}
```

The context is `{ combobox, source, input, signal }`; `input` is the enhanced
filter or fallback Add input that initiated creation. A user cancelling a
confirmation dialog resolves `null`/`false`; do not reject for cancellation.
A callback that settles after `dispose()` mutates nothing and emits no error.
Closing the picker while preparation is pending does not cancel the value
creation, but its late commit refreshes state without reopening the picker.

Removal and clearing are synchronous mutations; applications own confirmation and retry flows around
`combobox:beforeremove`/`combobox:beforeclear`.

`createOnBlur` means genuinely leaving the combobox. Blur caused by internal
interaction (picker click, adornment, chip removal, clear) never creates, and
IME composition also blocks it. Switching tabs or windows does not count as
leaving when `document.activeElement` remains inside the combobox, whether the
picker is open or closed.

## Separators / tokenization

`separators` (multiple-select only) consumes completed tokens as they are typed or pasted:

```js
separators: [",", ";"],
separators: parseSeparators(",|;"),
```

```html
<combo-box create separators=",|;" create-on-blur>…</combo-box>
```

- Separators are **full strings**, matched longest-first (`",|;"` ⇒ `[",", ";"]`); the attribute form is pipe-delimited.
- Tokens are processed strictly sequentially — existing-match resolution, then creation/selection — never `Promise.all` — and `maxItems` is re-evaluated between tokens (`maxOptions` is unrelated). One batch runs at a time; fully local batches commit synchronously. The interaction input is temporarily `readonly` only while an actual asynchronous `create()` preparation is in flight, so typing cannot interleave or overshoot `maxItems`. A repeated batch intent is ignored rather than queued.
- A refused token (vetoed selection, falsy creation result, `maxItems` reached) is **not consumed**: its text stays in the input along with the unprocessed remainder.
- A public value mutation started from a native value notification after a successful token ends the batch's authority; the newer mutation owns the input and the unprocessed tokens are not consumed by the stale batch.
- With a custom `tokenize`, a partial refusal preserves the **entire original batch**,
  including already-accepted tokens: the callback may transform tokens and supplies
  no source offsets for a lossless partial cut. Accepted choices remain selected.
  On success, `rest` stays in the input even after Enter, Tab or blur finalization.
- Existing terms resolve to the first enabled, unselected match in multiple mode; an already-selected match is an idempotent success when no further match is available. A disabled-only match is refused without creating a duplicate, and its text stays editable (including in native fallback).
- The match is re-checked after asynchronous `create()` preparation: if a matching option appeared natively meanwhile (external `addOption()`, `sync()`), that option is selected instead of materializing a twin, and no `combobox:create` is emitted.
- Unexpected token-batch failures (for example a throwing custom tokenizer) emit `combobox:tokenerror` with `{ combobox, error }`. Later input batches still run. Creation failures retain their dedicated `createerror` event.
- A trailing incomplete token stays in the input.
- Empty separator segments consume their separators without creating options,
  including at `maxItems`; a refusal keeps the exact unprocessed tail.
- `tokenize(value, ctx)` replaces the default splitter when the application needs quoting or other rules.
- IME composition feeds search but never tokenizes or creates.

The exported `splitTokens(value, separators)` helper returns `{ done, rest }`.
`done` includes empty segments such as `{ text: "", sep: "," }` for leading or
adjacent separators. This preserves exact consumed offsets. Direct consumers
that only need nonempty tokens can use `done.filter(({ text }) => text.trim())`.

## Item field mapping

`labelField`/`valueField` map **data objects** to canonical items (`setResults`, `setOptions`, `select`, `create` results):

```js
const box = document.querySelector("combo-box");
box.configure({ labelField: "name", valueField: "id", searchFields: ["id", "name", "sku"] });
```

Real `<option>` elements are already canonical `{ value, label }` and are never reinterpreted; an object that already carries `value`/`label` is likewise left untouched.

Grouped results render as named `role="group"` containers inside the listbox;
each container owns its option rows and is labelled by the visible `.cb-group`
header. This preserves native `<optgroup>` structure in the accessible picker
projection, including for transient remote groups.

## Result rendering cap

`maxOptions` caps *displayed/navigable* options only. `results` may hold 500 items with `maxOptions: 20` — at most 20 render, and keyboard navigation stays inside that window. `0` means no cap. Remote `loadMore()` may enrich the result store but never bypasses the cap; a pagination affordance is a separate concept.

## Keyboard interaction

Focus stays in the search input; the picker is driven entirely through it (`role=combobox` + `aria-activedescendant`). Options are non-focusable rows.

### Picker

| Key | Behavior |
| --- | --- |
| `ArrowDown` / `ArrowUp` | open the picker when closed; move the active option, wrapping within the rendered window and skipping `disabled` rows |
| `Home` / `End` | stay on the native caret inside the editable filter input (per the ARIA APG editable-combobox guidance) |
| `PageDown` / `PageUp` | move the active option by a page (listbox viewport height ÷ row height), clamped to the first/last selectable option |
| `Enter` | select the active option, or create/commit an eligible entry when no option is active; with `toggleSelected: true` on a multiple select, Enter on an already-selected row deselects it instead; without a possible commit, preserve native behavior such as form submission |
| `Escape` | close the picker and clear `aria-activedescendant` |
| `Tab` | native focus traversal by default (an open picker closes first without blocking traversal, per the ARIA APG combobox pattern); with `tabSelect: true` commits the active option / eligible create like Enter, and only `preventDefault()`s when a commit is actually possible |

Navigation keys always operate on the filtered, rendered window (`maxOptions`), open a closed picker, skip `disabled` rows, and never land on one. During IME composition, navigation and editing keys remain entirely native: they never move active state or chip focus, remove a chip, tokenize or select. `autoselectFirst: true` preselects the first selectable option after every filter.

### Chips (multiple)

- `ArrowLeft` on an empty search focuses the last chip; `Backspace` on an empty search removes the last selected entry through the normal synchronous `beforeremove` path.
- On a focused chip: `ArrowLeft`/`ArrowRight` move between chips, `Home`/`End` jump to first/last, and moving past the last returns to the search input.
- `Delete` / `Backspace` on a focused chip removes it and refocuses the neighbor (or the input when the list empties); `Escape` returns to the search input.
- Removal never changes picker visibility (closed stays closed, open stays open) and never counts as a search intent: no `beforefilter`/`filter`, no remote `load`. Focus moves only because the removed chip disappears.
- Arrow/handoff keys are physical: in RTL layouts they keep DOM-index semantics while the layout flows right-to-left via logical CSS.

## Value operations

```js
combo.select({ value: data.id, label: data.name });
combo.select("existing-value");
const removed = combo.remove("value");      // boolean
const removedExact = combo.remove(option);  // boolean (exact <option>)
const cleared = combo.clear();              // boolean
combo.addOption(item); // catalogue only
combo.getSelectedValues();
combo.getSelectedItems();
```

For a `<select>`, **option identity is the `HTMLOptionElement`**; `option.value` is only
the serialized payload. Three `<option value="2">` in the catalogue are three distinct
choices — each selectable once, each kept as its own chip, each serialized into FormData.

With `selectionOrder: "selected"`, the `formdata` rewrite keeps every other
control's same-`name` contributions (only the select's own entries are
reordered) and stays out of the way when the select is not submittable
(disabled select/fieldset, disabled option or optgroup). The name and owner
form are resolved when `FormData` is constructed, so assigning `name` or moving
the select into a form after initialization keeps the ordered submission.
Two multiple-selection models are valid, and the picker can work as either:
- default (*pick from what remains*): the picker hides already-selected rows, so
  there is no same-value toggle — best when selecting many values and mostly
  searching for the next thing to add;
- `toggleSelected: true` (or `<combo-box toggle-selected>`, *edit the current
  selection*): selected rows stay visible with `aria-selected="true"` and
  activating one again removes it — best for tags/topics/labels where the list
  doubles as a state editor. The catalogue still decides how many copies exist,
  and nothing magically makes a single option selectable twice.

In `toggleSelected` mode, deselecting goes through the normal synchronous `remove()`
path (`combobox:beforeremove`, native `input`/`change`), and
checking an option is a state change at constant query: the filter text is kept
and the new state is reflected with `refresh()` (no `beforefilter`/`filter`, no
new `load`). Query change → `search`; state change → `refresh`. Because the query
survives unchanged, that activation also leaves a pending remote response or
page for the same query alive. The manipulated row
keeps the active state by exact `<option>` identity (falling back to the
same/nearest index, then to no active row), and the list scroll is preserved.
Programmatic `select()` never toggles; single selects and disabled rows never
toggle. Reaching `maxItems` never blocks a deselection; it only blocks additions.

- `select({value, label})` is the external-create seam: if no selectable catalogue option
  carries that value, the component materializes one, selects it, refreshes UI and emits
  native value events. Passing an exact `<option>` selects that identity.
- `select("value")` is strictly "select the next matching catalogue occurrence": each call
  resolves to the first matching option that is not already selected (in multiple mode)
  and never creates. Repeated `select("2")` on three catalogue `2`s selects all three and
  a fourth call returns `false`.
- `select()` returns a boolean; nothing is created or changed on `false`.
- Selection and creation share one commit step behind `combobox:beforeselect`:
  selecting an existing option, a transient result, or a freshly created option
  all fire the cancellable gate before any native mutation. Vetoing a creation
  leaves zero local side effects (no catalogue entry, no selection); a single
  rule on `combobox:beforeselect` therefore covers every addition. Creation
  preparation runs only for brand-new items, after `combobox:beforecreate`.
- `remove(valueOrOption)` takes an exact `<option>` (e.g. the one behind a chip) or a
  string (the first selected occurrence in the current order).
- `addOption()` always appends a new native option — it never dedupes by `value` — unless
  `item.option` is passed, in which case that exact option is adopted. A node already owned by the source keeps its native state exactly; a detached or foreign node is adopted as catalogue data without importing its previous live selectedness (`defaultSelected` and other node metadata stay with the node). The addition is synchronous and immediately projected (unlike direct DOM mutation, which needs `sync()`). It owns the catalogue only and never runs the live-selection pipeline: use `select(item)` (or `select(combo.addOption(item))` when the exact new identity matters) for an authorized selection.
- The browser remains the native authority even during a catalogue mutation:
  appending the first option to an initially empty single `<select>` implicitly
  selects it, and the combobox projects that native selection. No synthetic
  `input`/`change` pair is emitted for this browser-side effect.
- The display label of a native option is its `label` property (the `label`
  attribute when authored, otherwise the text) — picker rows, chips and the
  single-select field all read it, never raw `textContent`.
- Empty values are handled deliberately, never through truthiness: a selected
  `<option value="">` reports `[""]` from `getSelectedValues()`/`getSelectedItems()`
  for a select source, and an empty free-text input returns `[]` (nothing
  selected). `""` only becomes a *creatable* value through `addOption()` /
  `setOptions()` when `allow-empty-option` admits it; otherwise those APIs throw
  / skip it so the placeholder convention stays the single-select default.

`remove()` and `clear()` are synchronous boolean mutations. They return `false` when the operation is ineligible, vetoed by the synchronous `before*` event, or runs on a disposed instance. There is no asynchronous remove/clear guard: an application that needs confirmation owns that workflow, then calls the mutation once confirmed. For an asynchronous dialog, cancel the first attempt in `combobox:beforeremove`/`combobox:beforeclear`, start the dialog, and retry the same synchronous mutation after confirmation (with application state marking the retry as approved). Retry removal with the exact `<option>` shown in the dialog, not a bare value that may resolve to another duplicate. For `clear()`, bind approval to the selection shown in the dialog and revalidate it before retrying; if the selection changed meanwhile, ask again instead of clearing a value the user never confirmed. Disposal remains a lifecycle transition and may happen inside the synchronous gate; ordinary mutation from the listener is unsupported.

`clear()` on a **multiple** select deselects every selectable option. On a
**single** select it deselects the current option and the browser collapses the
select back to its first option — so author a `value=""` placeholder option as
the first child, otherwise `clear()` silently re-selects the first real option
instead of producing an empty value (`selectedIndex` is never `-1`; the
collapse is the browser's native rule, not an engine behavior). If that native
collapse leaves the exact same option selected, `clear()` is a no-op: it returns
`false` and emits neither native value events nor `combobox:clear`.

Native `<option title="…">` tooltips propagate onto rendered rows and chips; richer
tooltips are the job of `render`. `title` round-trips: it is read into the
canonical item, copied onto materialized options (remote select, create) and
preserved for kept selections across `setOptions()`.

## Ordering

```js
new Combobox(select, {
  selectionOrder: "selected",
});

combo.move("value", 0);
combo.move(option, 2); // exact option identity
```

No built-in drag/drop. Applications may wire any UI to `move()`.

`move()` works on the same reconciled order `getSelectedValues()` reports, and
returns `false` for an option that is not selected in this select. The target
index is truncated to an integer, then clamped to the selection bounds; a
fractional target collapsing to the current position is a no-op. The native
fallback has no ordering model: `move()` returns `false` and
`getSelectedValues()` reports native order, exactly what the form submits.

In ordered mode, a focused chip supports a keyboard reorder gesture:

- `Alt+ArrowLeft` / `Alt+ArrowRight` — move the chip one position;
- `Alt+Home` / `Alt+End` — jump to first/last position;
- the moved chip keeps focus, and the live status region announces its new position (`"<label> position N of M"`);
- reordering emits `combobox:beforereorder` (cancellable) then `combobox:reorder`, and never mutates catalogue order.
- When reordering changes the submitted value sequence, native `input` then
  `change` fire before `combobox:reorder`. Vetoes, no-ops and moves between equal
  values emit no native value events; equal-valued choices still reorder by identity.

`form.reset()` restores native default selections in native catalogue order,
including the submitted and chip order in `selectionOrder: "selected"` mode.
It never rewrites the catalogue or dispatches value/reorder events, and it keeps
pre-existing defaults above `maxItems`. A cancelled reset preserves the current
selection, query and order.

## Picker/lifecycle

```js
combo.show();
combo.hide();
combo.isOpen();
combo.refresh();
combo.dispose();
```

`dispose()` must restore everything the enhancer changed, including datalist linkage and explicit sibling filter-input placement/visibility. That covers `disabled`/`readonly` driven onto an authored filter input, `aria-invalid` cleared by value commits, and preexisting `data-filtered` markers on native options. Operations still pending at dispose time (creation preparation or remote load) settle without mutating the source.

Disposal is idempotent: a stale reference cannot unregister or restore over a
newer instance. On a disposed instance, `refresh()` and `applyFilter()` return the
instance without rendering or mutating the source; `show()` returns `false`.
A disposed instance emits no lifecycle or error event: if native `input`/`change`
delivery disposes it, the commit still happened but the following
`combobox:select`, `combobox:remove`, `combobox:clear`, `combobox:reorder` or
`combobox:create` is not emitted.

## Events

Events split into two dispatch targets. This is deliberate: the `<select>` is
the data/value owner while the interaction input is where filtering actually
happens, so `beforefilter`/`filter` live on that input and `combobox:*`
lifecycle/value events live on the source element.

| Event | Target | Bubbles | Cancelable |
|---|---:|---:|---:|
| `beforefilter` | interaction input | yes | yes |
| `filter` | interaction input | yes | no |
| `combobox:*` (all others) | source element | yes | see below |

All cancellable events are synchronous, cancellation-only decision points. Mutating the component, starting a search or changing native state from inside a `before*` listener is unsupported rather than a second mutation authority. The one intentional exception is a cancelled `beforefilter`: cancellation transfers filtering to the application, which may provide results with `setResults()` and apply them with `applyFilter()`. A value commit is not itself a search: its final state is still projected once, while cancellation suppresses the search notification/opening side effects and preserves the application-owned result store.

A completed-operation notification (`combobox:select`, `combobox:create`, `combobox:remove`, `combobox:clear`, `combobox:reorder`) fires after the operation's local commit and value projection. Native `input`/`change` are the operation's final authority boundary: picker visibility, query cleanup, active-row restoration and creation-input cleanup belonging to that mutation are already final before they dispatch. A stale asynchronous preparation emits no notification.

`beforefilter` also mirrors Open UI by exposing `event.query` directly in
addition to `event.detail.query`. For a select-backed combobox the interaction
input is a sibling of the `<select>` (inside the generated control), so
listeners attached to the `<select>` never see `beforefilter`/`filter` — listen
on `combo.input` or on `document`; for `input+list` the source *is* the input,
so both styles work.

### Open/close

```text
combobox:beforeopen    cancellable
combobox:open
combobox:beforeclose   cancellable
combobox:close
```

### Filtering

```text
beforefilter           cancellable, event.query
filter
```

`filter` fires with `manual: true` when triggered through `applyFilter()`.
Both expose the query in `event.detail.query`. `filter` is a completed-operation
notification: list projection and a requested opening are already finished, so
a listener that calls `hide()` is not reopened by the filtering operation.

### Loading

```text
combobox:beforeload    cancellable
combobox:load
combobox:loaderror
```

### Selection

```text
combobox:beforeselect  cancellable
combobox:select
combobox:beforeremove  cancellable
combobox:remove
combobox:beforeclear   cancellable
combobox:clear
```

### Creation

```text
combobox:beforecreate  cancellable
combobox:create
combobox:createerror
combobox:tokenerror     detail { combobox, error }
```

### Ordering

```text
combobox:beforereorder cancellable
combobox:reorder
```

### Native events

A real value mutation on the source should dispatch:

```text
input
change
```

in that order, once each. Re-selecting the already-current value must not produce a false value-change event in production.

## Rendering

Renderer callbacks should return text-compatible values or DOM `Node`s.

```js
render: {
  option(item, state) {
    const row = document.createElement("span");
    row.textContent = item.label;
    return row;
  },
}
```

State rows (`loading`, `error`, `noResults`, `create`) accept a string or a returned `Node`:

```js
render: {
  error(query, { error, combobox }) {
    const row = document.createElement("span");
    row.textContent = `Couldn't load results (${error.message})`;
    return row;
  },
}
```

Do not return trusted raw HTML strings as an implicit rendering mode. If an application needs rich HTML, it owns the DOM construction/sanitization.

## P0 API questions (all resolved before 0.1)

Resolved during design; kept as an audit trail:

- asynchronous creation confirmation lives in `create()` itself — a falsy result refuses, rejected promises surface via `combobox:createerror`; removal/clearing use synchronous `before*` cancellation plus application-owned confirmation;
- tokenizer: separators splitter + optional `tokenize` seam, sequential token consumption, IME-safe;
- `maxOptions` (rendered) vs `maxItems` (selected): independent options;
- `closeOnSelect` defaults (single closes, multiple stays open) and `autoselectFirst` (default `false`: selection requires ArrowDown);
- `labelField`/`valueField` data-object mapping;
- `init(root, selector?, options?)`: type-dispatched overloads, discovery/creation only, idempotent (returned instance is never reconfigured);
- `tabSelect`: JS option, default `false`; when enabled Tab commits like Enter and only `preventDefault()`s when a commit is possible; IME composition falls through to native Tab.
- ordered-mode keyboard reorder: `Alt+ArrowLeft/Right` and `Alt+Home/End` on a focused chip, status-region position announcement;
- DOM synchronization is explicit: `addOption()`/`setOptions()` project immediately, direct catalogue or programmatic selection mutations call `sync()`, and there is no MutationObserver mode (see `sync()`);
- distribution shape: `src/index.js` barrel + `src/define.js` side-effect entry + generated classic `dist/combobox.js` + all-in-one `dist/combobox.standalone.min.js` (`@lekoala/combobox/standalone`) — see README's integration section;
