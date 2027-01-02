# Architecture

## 1. Why one component

Open UI currently discusses free-form comboboxes and filterable selects as different platform primitives because their value semantics differ. A JavaScript enhancer can share almost all interaction machinery while preserving that semantic distinction internally.

```text
                           Combobox
                              │
                 ┌────────────┴────────────┐
                 │                         │
           input value model         select value model
                 │                         │
        input owns arbitrary text    option(s) own values
                 │                         │
                 └────────────┬────────────┘
                              │
                search / active option / picker
                load / render / keyboard / events
```

The public component is therefore `Combobox`; the source element determines the value model.

## 2. Four separate pieces of state

Treat these as distinct even when local/simple cases make them look identical.

### Native source catalogue

For a select this is the declared `<option>` / `<optgroup>` catalogue. For an input combobox it is the `<datalist>`.

It represents durable source data, including labels, disabled state, optgroups and initial selections.

External mutants are reconciled only at an explicit `sync()` or `refresh()` — the fastest, most predictable contract. There is no MutationObserver option: light DOM is a styling and interoperability choice, not a public mutation API. `sync()` re-reads the catalogue and drops transient results; `refresh()` re-reads source state and updates projections while preserving transient results. In particular, programmatic `option.selected = …` is a live-property change that needs `sync()` (or a native `change` event when the application genuinely commits it), and `multiple` is fixed at init time.

### Result store

The current list of candidates shown by the picker. For local searches it can be derived from the native catalogue. For remote searches it is transient.

Do **not** use the native select as a cache for every remote page/query. A result is materialized as a native `<option>` when it is selected.

### Selection

For select-backed controls the native selected option(s) are authoritative. For input-backed controls the original input value is authoritative.

**Option identity is the `HTMLOptionElement`**, never the `value` string. A duplicate
`value` on distinct options means distinct identities: they can all be selected at once
and serialize as repeated FormData entries. The internal selection model
(`selectionOrder`) stores option references, so a `Set`/`Map` keyed on the element
distinguishes the three `value="2"` options where a value-keyed model collapsed them.
Chips carry the exact option behind them (a `WeakMap`), and the `data-value` attribute
is inspection-only. The `value` string is used purely to *resolve* a bare-value API call
to the first matching selectable option.

### Selection order

A native multiple select has selected values but does not naturally model “chosen in this order”. Keep that separately only when `selectionOrder: "selected"` is requested.

This avoids the common workaround of detaching and appending `<option>` elements merely to encode display order.

### Ownership, authority and validity

Every mutation path answers two questions: **who owns the state** and **which
intent may still commit**.

| State | Owner | Lifetime |
|---|---|---|
| Value (`selected`, input value, `FormData`) | the native source | durable |
| Catalogue (`<option>`/`<optgroup>`, datalist) | the native source | durable |
| Result store (remote candidates) | the engine | transient |
| Selection order (`selectionOrder`) | the engine | durable by option identity |
| Query, active row, open picker, pending creation | the engine | transient |

The engine never keeps a shadow value. `select()`/`remove()`/`clear()` and
creation write native state and then dispatch native events; `input+datalist`
and `<select multiple>` keep their own value models.

Asynchronous work is **preparation**, not a suspended mutation: `create()`
may await business data, confirmation or authorization, but the local native
mutation is decided and applied synchronously once preparation finishes. Fully
local creation and separator tokenization commit synchronously; no Promise is
manufactured and no input lock appears. When an actual Promise prepares a
creation, one creation runs at a time, repeated intents are ignored rather than
queued, and the interaction input is temporarily `readonly` so free typing
cannot interleave with the batch. Removal and clearing are synchronous local
mutations with no asynchronous guard. Programmatic writes remain possible and
count as a newer intent.

After every asynchronous preparation step the operation revalidates the
authority it captured: lifecycle, typed intent, selection authority, reset and
picker intent. The implementation names those authorities with three validity
epochs:

- `#editEpoch` — the user's typed intent (input value);
- `#commitEpoch` — selection/value authority (native value events, programmatic
  selection, effective form reset);
- `#searchEpoch` / `#closeEpoch` — picker search and close intent.

Epochs answer "is this still the same intent?", not "how many commits happened":
never compare unrelated epochs with arithmetic. A stale preparation never wins
over a newer intent and emits no commit notification.

### Internal asynchronous state inventory

The reduction is deliberately not a generic concurrency ledger. Each remaining
field protects one narrow authority or interaction transition:

| State | Protected authority | Lifetime / write paths | Reduction result |
|---|---|---|---|
| `#creationActive` | creation single-flight | entered by `#serializeCreation`, released before a synchronous result or when the asynchronous operation (preparation plus synchronous commit) settles | retained: per-creation serialization is still required |
| `#tokenBatchActive` | one sequential token batch and recursion suppression | entered by `#processTokens`, released when the batch finishes | retained: a batch spans several per-token notifications, so it is not the same lifetime as `#creationActive` |
| `#creating` | async `create()` callback in flight | set only for a Promise-returning `create()` and cleared on settle | rendering/busy projection plus the readonly input projection, not mutation authority |
| `#resultSession` | transient result ownership: rows, remote request, pagination cursor and load error | replaced by a new remote query, application `setResults()`, `clearResults()` or `sync()`; pagination mutates the same session | consolidated: replacing the session makes the old response, cursor and error obsolete by construction |
| `#editEpoch` | typed-input intent | incremented by user edits and reset invalidation | retained for stale creation/token detection; equality/inequality checks only |
| `#commitEpoch` | native value authority | produced by each mutation commit and reset invalidation | retained; exact-epoch ownership checks only, never arithmetic across epochs |
| `#searchEpoch`, `#closeEpoch` | picker query/open intent | written by search/show/hide and close interactions | retained because picker visibility and value commits are different authorities |
| `#pendingResets` | overlapping native form-reset timing windows | incremented from each reset notification until that reset is cancelled or its native state is re-read | retained because the browser applies reset state asynchronously and a cancelled reset must not release another reset |
| `#suppressFocusOpen` | synchronous focus redirection after chip removal | set and cleared inside one `focus()` call | split from blur creation; blur state is now operation-scoped |
| `#suppressInputEvent`, `#sourceChangeEvents` | projection/native echo suppression | synchronous commit/projection paths only | retained as reentrant-write guards, not asynchronous authority |

Derived state (`visibleItems`, chips, `busy`) is recomputed from these
authorities. The former guard continuations, interaction lock counter,
`#creationInputLocked`, `#ownsInput`, `#boundLabels` and mutable separator
cache are gone. Teardown attribute snapshots live in the single `#original`
restoration record because they share its owner and lifetime. Removal and
clearing commit synchronously; creation locks the input only while an actual
asynchronous `create()` preparation is in flight.
Resolved options are a frozen construction-time snapshot, so no runtime cache
has to compensate for configuration mutation.

A **form reset is a selection-authority change**. An effective reset invalidates
pending search and creation even when the restored selection is identical; a
reset cancelled by `preventDefault()` invalidates nothing.
A **rebuild** abandons transient state and preserves durable state (see the
lifecycle table below); `dispose()` restores the native source and settles
`whenReady()`.

The active row is interaction state: it lives on generated rows and in ARIA,
never on source options. `data-filtered` is the only option-level mirror.

## 3. DOM shape

### Input combobox

Raw HTML:

```html
<input id="city" name="city" list="cities">
<datalist id="cities">
  <option value="Brussels">
</datalist>
```

Enhanced:

- the original input remains visible and named;
- `list` is temporarily removed;
- the input's `list` liaison is temporarily removed so the browser picker cannot flash, while the datalist remains discoverable in the DOM;
- the original input becomes the combobox focus/input element;
- `dispose()` restores list/autocomplete/datalist placement.

### Select combobox

Raw HTML:

```html
<label for="doctor">Doctor</label>
<input data-filter-for="doctor" hidden>
<select id="doctor" name="doctor">...</select>
```

Enhanced:

- select remains in the DOM as native value/validation source but is visually hidden;
- explicit sibling filter input is reused when supplied, otherwise generated;
- filter input has no `name`;
- a visual control wrapper is generated;
- listbox popover is inserted immediately after the visual control (or after
  the input itself for input+datalist), then promoted to the document top layer
  by the Popover API without leaving that DOM context;
- explicit labels are referenced directly by the filter input. A wrapping
  label's author-owned text is instead projected into a hidden generated copy:
  once the generated control and picker live inside that label, referencing the
  label itself would put the input value and picker contents in the accessible
  name. The copy is recomputed by `refresh()`;
- selected values update the native select.

For multiple select, chips are projections of selected native options.

### Custom element wrapper

`<combo-box>` is a lifecycle boundary, not a shadow tree.

- It is an autonomous custom element that simply contains the native source.
- The source — first direct child `<select>`, else first direct child `<input list>` — stays the only value/validation owner.
- The element is **not** form-associated and adds no hidden serialized state; no Shadow DOM, so labels, forms and reset keep working through the normal tree.
- Registration is explicit and centralized: engine modules never touch `customElements` on load — `src/define.js` (`defineCombobox()`), an app-level subclass of the exported `ComboBoxElement`, or a generated classic distribution entry are the only ways it happens.
- It runs the exact same `Combobox` engine via `getOrCreateInstance` — it is not a second implementation.

The all-in-one `dist/combobox.standalone.min.js` is a build-only wrapper outside
`src/`: it inlines `combobox.css`, injects one identified `<style>` (copying the
current script nonce when present), then calls the exported `defineCombobox()`
operation. The explicit call is required because Bun 1.4 eliminates a nested bare
`src/define.js` import; it does not add a second engine or leak a build helper into the
ESM or type surfaces.

```html
<combo-box create placeholder="Search or create…">
  <select name="frameworks[]" multiple>…</select>
</combo-box>
```

The transformation is identical to the imperative path above; the wrapper only owns the upgrade/dispose lifecycle. Configuration comes from exactly two surfaces: `<combo-box>` attributes (serializable behavior) and JS (`configure()`/constructor options) — there is **no** third `data-*`-driven surface on the source. Child lookup is direct-children only; a source nested in another element is not found.

## Declarative configuration policy

Configuration comes from exactly four clearly separated layers:

```text
Native source
  └─ form semantics and values

<combo-box>
  └─ serializable declarative configuration

JavaScript options/configure()
  └─ programmatic and functional configuration

option.dataset
  └─ application metadata
```

No source-level `data-*` configuration API exists; the native source stays purely a form/options carrier.

The declarative contract splits structure from configuration: the native source declares the *what* (options, labels, form semantics), while `<combo-box>` attributes and JS options declare the *how* (behavior).

| Type of config | HTML | JS |
|---|---|---|
| native form semantics (name, multiple, required, disabled, optgroup, selected) | ✅ native attributes | rarely |
| boolean | ✅ `<combo-box foo>` (honors `="false"`) | ✅ |
| number | ✅ `max-items="5"` (integers; invalid values fall back to defaults) | ✅ |
| enum | ✅ `search="fuzzy"` | ✅ |
| short string | ✅ | ✅ |
| short list | ✅ `search-fields="label,email"` | ✅ array |
| item metadata | ✅ `<option data-email="…">` → `item.data.email` | ✅ |
| callback | ❌ | ✅ |
| async loader | ❌ | ✅ |
| renderer | ❌ | ✅ |
| score/sort/filter functions | ❌ | ✅ |
| structured objects | generally ❌ | ✅ |

The wrapper owns only lifecycle (upgrade/dispose); the native source never changes hands and no generated filter input gets a `name`. `data-*` on source items is **application metadata** (`item.data`, e.g. feeding the `search-fields` attribute), never combobox configuration. An explicit filter input is declared structurally with a liaison attribute on the input itself: `<input data-filter-for="select-id" hidden>`. No source-level `data-*` configuration API exists.

Fallback: without JS or on unsupported browsers the browser sees an unknown element wrapping a fully functional native control.

### Lifecycle and supported mutations

`<combo-box>` owns the engine lifecycle; the engine owns interaction; the native source owns value and form semantics. A rebuild replaces the engine, not the source.

| State | Rebuild on the same source |
|---|---|
| Selected native options | Preserved (the source is untouched) |
| `<option>` node identity | Preserved as long as the nodes stay in the source |
| `selectionOrder: "selected"` | Preserved and reconciled by option identity |
| Name, form owner, native values | Preserved |
| Typed query / temporary text | Abandoned |
| Transient results and remote load | Invalidated |
| Pending creation | Invalidated |
| Open picker, active row, chip focus | Abandoned |

A failed rebuild (for example an `input[list]` whose `<datalist>` no longer resolves) leaves the element inert but native: `box.combobox` is `null`, no `combobox:ready` is emitted, the error is not swallowed, and a later successful `upgrade()` recovers the element. `whenReady()` stays pending until that successful upgrade; only the public `dispose()` rejects it.

Supported mutations:

| Mutation | Policy |
|---|---|
| Change `input[list]` to a select (or the reverse) | Not supported without a new instance |
| Change `multiple` after initialization | Not supported; re-initialize |
| Add one catalogue `<option>` through the API | `addOption()`; synchronous, catalogue-only and immediately projected |
| Add, remove or move `<option>` elements directly in the DOM | Explicit `sync()` |
| Assign `option.selected` from JavaScript | Explicit `sync()` (or dispatch the native `change` that represents that business commit) |
| Change `disabled` / `required` / `readonly` | Native semantics respected; `refresh()`/`sync()` to update projections |
| Change `name`, `form`, reset the form | Native contract at the relevant moment |
| Add or replace remote results | `setResults()` without touching the catalogue |
| Replace the catalogue | `setOptions()`; selected node preservation per its contract |
| Change `<combo-box>` attributes or call `configure()` | Grouped engine rebuild |
| Replace the child source element | Explicit `upgrade()` |
| Mutate or search from a synchronous `before*` listener | Unsupported: the event is cancellation-only (except cancelled `beforefilter`, which transfers filtering to the application) |
| Queue a second creation while one is pending | Not supported: it is ignored; wait for completion and issue a new intent |
| Other arbitrary structural mutations | No automatic resynchronization guarantee |

`item.option` adoption follows the same authority split: a node already owned by the source keeps its native state exactly, while a detached or foreign node enters as catalogue data without importing its previous live selectedness. Browser-implicit selection still applies when insertion creates the first option of an empty single select.

A synchronous DOM move preserves the engine by deferring teardown to a microtask. A durable removal disposes it; a later reinsertion builds a new instance. This differs deliberately from Date-picker's "disconnect = destroy" rule.

A **form reset is a selection-authority change**. An effective reset invalidates any pending search or creation, even when the resulting native selection is identical to the current one (for example restoring an option that was already selected). A reset cancelled by `preventDefault()` invalidates nothing. No asynchronous continuation may commit or reopen the picker between the reset event and the native state re-read. A disposed instance emits no event at all: lifecycle and error events (`select`, `create`, `createerror`, `remove`, `clear`, `reorder`, `loaderror`) belong to a live engine, including when a native `input`/`change` handler disposes it.


## 4. Popover and positioning

Use a manual popover:

```html
<div popover="manual" class="cb-popover">...</div>
```

Why manual instead of auto:

- combobox opening is driven by focus/input rather than a simple invoker click;
- automatic light-dismiss can race with the pointer event that caused focus/open;
- deterministic outside-click + Escape handling is small;
- top-layer behavior remains native.

The popover is a sibling after the generated control, or after the input
itself for input+datalist. Top-layer rendering is what escapes clipping;
reparenting to `<body>` is not. Staying in the widget subtree keeps theme
islands, custom properties, directionality, inherited typography and modal
`<dialog>` interaction attached to their DOM context. Control-specific
typography is copied onto the popover at each opening only for the properties
that differ from its inherited style, so inherited typography remains live.

`@lekoala/floating` owns geometry:

- anchor = whole visual control (important for multi/chips);
- focus/ARIA owner = search input;
- picker width derives from anchor width;
- block-axis fallback can flip above;
- `autoUpdate()` follows scrolling, viewport changes and element resizes while open.

The Popover remains a native top-layer/lifecycle primitive. The floating engine
writes coordinates in the resolved space and does not open, close or dismiss
the picker.

Picker rows activate on click. The listbox cancels the default focus change
on `mousedown` so the filter keeps focus and WebKit can finish synthesizing
a click from a tap. The row `click` default is cancelled too: a popover inside
a wrapping `<label>` must not let label activation refocus the input after the
selection has closed. Enhanced label focus forwarding likewise ignores clicks
whose composed path passed through the popover; the path remains reliable even
when selection removes the clicked row before the event reaches the label.

### Coordinate space

The `coordinateSpace` option (`"viewport"` default, `"document"` opt-in,
JS-only) controls how the popup is positioned. `"viewport"` is the default
and uses `position: fixed`. `"document"` uses `position: absolute` and is an
explicit optimization for layouts where the reference is known to move with
root-page scrolling. No layout inference is performed. See the
[`@lekoala/floating` coordinate-space docs](https://github.com/lekoala/floating#coordinate-space).

The value belongs to the frozen construction-time configuration snapshot. It
is read when the picker opens, `style.position` is coupled to it
(`fixed`/`absolute`), and it stays frozen for that opening:

```text
viewport (default) -> position: fixed
document           -> position: absolute
```

Document coordinates let the browser scroll the surface with the page (no
touch-scroll lag); they assume an anchor that moves with the page, which a
stuck sticky or fixed anchor is not. `demo/position-modes.html` compares both
modes side by side with a sequential measurement.

## 5. Filtering model

Normal pipeline:

```text
query
  ↓
beforefilter (cancellable, event.query)
  ↓
shouldLoad?
  ↓
optional debounced load + AbortSignal
  ↓
local match/filter/score/sort
  ↓
render + optional opening
  ↓
filter (completed-operation notification)
```

If `beforefilter` is cancelled, the application owns filtering. It can asynchronously obtain data, call `setResults()`, then call `applyFilter()` without recursively firing `beforefilter`.

A value commit is not itself a search. It projects its final native state exactly once before native value notifications. When that projection also emits the post-selection `beforefilter`/`filter` pair, cancellation still transfers result ownership to the application (no implicit `clearResults()`, no `filter` notification, no opening side effect), but it cannot make the committed state stale: the one mutation-owned projection still happens unless the application already made it synchronously through `applyFilter()`. This post-selection projection is a newer picker intent and supersedes any remote search still in flight, including when `beforefilter` is cancelled.

Mirror Open UI-like future states today with `data-filtered` on native options. When interoperable native primitives ship, the adapter boundary can delegate more work to the platform without changing the public model.

`data-filtered` mirrors the dataset's *filtered* state, not the popup's
*visibility*: it is present while a filter query is active, removed when the
query becomes empty and on `dispose()`. Opening or closing the popup never
touches it. The **active row** is picker interaction state and is deliberately
not projected onto native options: it lives on the generated rows
(`data-active`) and in ARIA (`aria-activedescendant`, `aria-selected`). An
application-authored `data-active-option` is therefore never read or written.

## 6. Remote loading

The core should know **how to schedule/cancel a load**, not how an application's API is shaped.

```js
load: async (query, { signal, cursor, source, input, combobox }) => {
  const country = document.querySelector("#country").value;
  const response = await fetch(`/patients?q=${encodeURIComponent(query)}&country=${country}`, { signal });
  return response.json();
}
```

Accepted result contracts:

```js
[ item, item, item ]
```

or future-ready:

```js
{
  items: [ ... ],
  cursor: "next-page-token"
}
```

`loadMore()` is an API seam; the core does not implement virtual scrolling or automatically decide when to fetch another page.

Transient rows and remote metadata share one result session. A new remote query replaces the previous session; a response completes it; pagination enriches that same session; application-owned `setResults()` replaces the rows and drops the previous cursor/error/request; `clearResults()`/`sync()` returns ownership to the native catalogue. The cursor therefore cannot be replayed against a newer query or application-owned results.

A failed non-abort load renders the same empty-row family as loading with a `cb-error` modifier (`loadError` text, `render.error` seam), emits `combobox:loaderror`, and leaves the native selection untouched. The error row *replaces* the list exactly like loading and is cleared by the next load, application-owned results or a local query — deliberately no retry affordance, so pagination/retry UX stays application-owned.

## 7. Events and native integration

Two layers intentionally coexist:

### Native value events

When the form value really changes:

```text
input
change
```

on the original source element.

### Combobox lifecycle events

Namespaced events describe component operations. `before*` events are synchronous, cancellable decision points. They are not mutation hooks: starting another mutation or search from them is unsupported, except that a cancelled `beforefilter` transfers filtering to the application. Operation notifications such as `combobox:select`, `combobox:create`, `combobox:remove` and `combobox:clear` are emitted only after the operation's local commit and value projection. `filter` follows the same completed-operation rule for filtering: projection and any requested opening are final before it fires, so a listener decision to close the picker is not superseded by a late opening side effect.

Do not fire native value events when a user chooses the already-current value.

### Async confirmation caveat

DOM event cancellation is synchronous. Brand-new creation has exactly one
asynchronous preparation seam: the `create()` callback itself.

```js
create: async (label, { signal }) => {
  if (!(await confirmDialog(`Add ${label}?`))) return null;
  return true;
}
```

Contract:

- a falsy result is a voluntary refusal and mutates nothing; `true` means the
  default `{ value: label, label }` item;
- a rejected promise is an application error: `combobox:createerror`
  (`detail { label, error }`) fires, the operation blocks, and cancellation by
  a user dialog must resolve `null`/`false` rather than reject;
- synchronous `beforecreate` runs before this preparation; synchronous
  `beforeselect` still authorizes the final selection/materialization. The
  `await` only prepares data or authorization; it does not keep a mutation
  open for application reentrancy;
- removal and clearing have no async guard. They are synchronous boolean
  mutations. An application-owned asynchronous confirmation cancels the first
  attempt in `beforeremove`/`beforeclear`, then retries the same mutation once
  confirmed.

## 8. Selection order

Three independent orders:

```text
catalogue order    source DOM / API order
result order       filtering, relevance, explicit sort
selection order    order in which selected items are presented/submitted
```

Default should remain source/native-like. `selectionOrder: "selected"` enables an explicit ordered selection array.

`move(value, index)` is the model primitive. Built-in drag/drop is intentionally out of scope.

For form submission in ordered mode, use the `formdata` event to replace repeated field values in explicit selection order instead of moving source options.

## 9. Keyboard model

Picker:

- focus remains in search input;
- Arrow Down/Up changes active option and opens the picker when closed; disabled results are skipped, navigation wraps within the rendered window;
- Home/End stay on the native caret inside the editable filter input (ARIA APG editable-combobox guidance); PageDown/PageUp move by a page (listbox viewport height ÷ row height) and clamp at the selectable edges;
- Enter selects an active option or creates/commits when eligible; otherwise native form submission remains available;
- Escape closes and clears `aria-activedescendant`;
- Tab: native focus traversal by default (an open picker closes first so an open top layer never traps the Tab in engines like Firefox, without ever `preventDefault()`ing); the opt-in `tabSelect` option makes Tab commit the active option or an eligible create like Enter, but only ever blocks default focus traversal when such a commit is actually possible. Picker never blocks Tab during IME composition.
- Arrow and page keys are physical in RTL layouts (DOM-index semantics); direction-aware layout is handled by logical CSS alone.

Multiple chips:

- Arrow Left from an empty search can focus the last chip;
- Arrow Left/Right navigates focused chips;
- Home/End first/last;
- Delete/Backspace removes focused chip;
- Arrow Right from last returns to search;
- Escape returns to search;
- Alt+Arrow Left/Right reorders a focused chip one position; Alt+Home/End jumps to first/last; the moved chip keeps focus and the live status region announces the new position.

No virtual caret positions between chips. Reordering chip keyboard support landed together with ordered mode (`Alt+Arrow/Home/End`, live position announcement).

## 10. Creation pipeline

The enhanced picker, the native fallback and separator tokens run one pipeline
(`#create`). Resolution is contractual: an existing native option always wins
over materializing a new one.

```text
eligibility (Enter/Tab/create row/createOnBlur: #mayConsume)
→ single-flight entry (a creation already pending → ignore this intent)
→ capture the intent authorities
→ existing match
    · already selected → idempotent success: consume the text, no value event
    · not selected     → #selectItem (maxItems, disabled, beforeselect)
→ canCreate (create, createFilter, maxItems)
→ combobox:beforecreate (synchronous, cancellation-only)
→ create() preparation (sync or async; only an actual Promise locks the input)
→ revalidate after async preparation (alive, intent, maxItems, option appeared meanwhile)
→ synchronous local commit: beforeselect → materialize → native value → project
→ interaction cleanup
→ native input/change (the operation's final authority boundary)
→ combobox:select / combobox:create notifications
```

Entry eligibility (`#mayConsume`) accepts an already-selected match even at
`maxItems`, because consuming it is not an addition. Selecting an existing
unselected option still requires creation to be allowed; tokenization is the
one exception (a token may select any existing match without `create`).
Creation preparation therefore runs for brand-new creations only, after
`beforecreate`; a refused selection, falsy creation result or `beforecreate`
leaves the typed text editable.

One creation runs at a time. A repeated intent is ignored rather than queued:
the application or user can issue a fresh intent after the current operation
finishes. Fully local creation/tokenization is synchronous and needs no lock.
When `create()` returns an actual Promise, the interaction input is
temporarily readonly, so free typing cannot split preparation into competing
suspended mutations. The readonly projection ends as soon as preparation ends,
before validation, the synchronous commit and native value notifications.
Programmatic writes remain possible and count as newer
authority; a newer edit, selection, effective reset or disposal wins and the
stale preparation commits nothing. The selection commit owns the post-commit
picker transition (search, close or exact active-row restoration) before the
native notifications; no `hide`, `search`, `restorePosition` or query cleanup
belonging to that operation is allowed after them. Closing the picker during
asynchronous preparation is picker intent, not value cancellation: the commit
may still happen, but it must not reopen the picker. The fallback Add control
shares this primitive and only owns its own input cleanup. Tokens are strictly
sequential within one batch; they are not queued across batches. An asynchronous
batch carries its original typed intent plus the commit epoch produced by its
latest token: a selection, clear, edit or reset between two asynchronous
continuations ends the batch instead of becoming its new baseline.

## 11. Fallback policy

Fallback is not a second combobox engine.

Allowed fallback work:

- leave native controls alone;
- optionally add tiny behavior that does not need custom picker geometry (currently create input for creatable native select).

Not allowed:

- a second fixed-position menu engine;
- component-owned scroll/resize re-positioning;
- modal parent hacks;
- partial recreation of advanced enhanced behavior.

## 12. Target implementation split

Do not split merely for file count. The stabilized split keeps the pure seams
isolated and the orchestration in one place:

```text
helpers.js            pure helpers: normalize/toItem, separators/tokenizer
source.js             native catalogue: select/datalist reading, identity
                      resolution, setOptions/addOption materialization
results.js            filtering decisions: match/filter/score/sort, shouldLoad
picker.js             popover surface: construction, placement, autoUpdate
render.js             pure DOM builders for rows/chips (data in, nodes out)
messages.js           generated UI text catalog (see section 8)
combobox.js           orchestration/public API
```

`source.js` and `results.js` are module-level functions that take the Combobox
instance explicitly — they never touch `window`/`globalThis` and stay usable
from the generated bundle. They own only decisions and native-DOM catalogue
work; anything entangled with `activeIndex`, focus, chips, the observers or
lifecycle stays on the class. `picker.js` is a small controller that owns the
popover/listbox/status nodes, placement and `autoUpdate()`, and receives narrow
options plus open/close calls; it never decides selection or search. `render.js`
builders receive data and return elements, with no engine state or listeners.
`helpers.js` stays the only module that is pure/unit-testable without a DOM shim.

Keyboard interaction, chips/selection and events are intentionally still
sections inside `combobox.js`: they share the private instance state
(`activeIndex`, focus, ARIA, WeakMap chips) closely enough that extracting them
would turn private calls into a chatty internal API for little readability gain.
