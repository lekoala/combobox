# Changelog

All notable changes to `@lekoala/combobox` are documented here.

The changelog highlights user-facing changes rather than listing every build, dependency, or test commit. Versions and dates follow the GitHub releases.

## [Unreleased]

## [0.10.2] - 2027-01-02

### Fixed

- The picker popover now stays in the widget's DOM subtree instead of being reparented to `<body>` or the nearest `<dialog>`: local theme islands, custom properties, RTL direction and inherited typography apply naturally, while the Popover API still supplies top-layer rendering and modal-dialog interaction.
- Control-specific typography is refreshed at each opening rather than frozen at initialization.
- Option clicks inside a wrapping `<label>` cancel native label activation and are excluded from enhanced label focus forwarding, so selection cannot reopen the picker by refocusing its input.
- A wrapping `<label>` now names the generated filter input through a hidden copy of its author-owned text, recomputed by `refresh()`: the typed query and open picker contents no longer become part of the combobox's accessible name.

## [0.10.1] - 2027-01-01

### Fixed

- `move()` now truncates fractional target indexes before clamping them, so reorder events report real integer positions and fractional no-ops emit nothing.
- `select()` and picker row activation that replace or clear the query while a remote search is still pending now retire that search; its late response or page no longer replaces the committed state or emits `combobox:load`. In `toggleSelected` mode, an activation that keeps the query leaves a pending response or page for that same query alive.
- A reopened picker is no longer measured under the height limit of its previous opening, which could keep it squeezed below its control while there was room above.
- Updated `@lekoala/floating` to `^0.3.2`: a size change right after opening is no longer missed, and a control under a CSS `scale()` no longer flips the picker for a rounding error.

## [0.10.0] - 2026-12-26

### Removed

- **Breaking:** `addOption()` no longer accepts `{ selected: true }` and no longer mutates live selection. Use `select(item)`, or `select(addOption(item))` when the exact new option identity matters; `setOptions()` remains the catalogue hydration API for authored/preselected server state.

### Changed

- `setResults()` now starts a new transient result session: application-owned results abort the previous remote request and cannot inherit its pagination cursor or load error. Called while a load is in progress, including from a `combobox:load` or `combobox:loaderror` listener, it immediately replaces the loading row with the supplied results.
- A `load()` callback that resolves without an array or `{ items }` now yields no results instead of keeping the previous results or native catalogue. Return `[]` for an empty result, or use `shouldLoad`/`minChars` to filter the native catalogue locally.
- `filter` is now a completed-operation notification: result projection and any requested opening are final before it fires, so a listener that hides the picker is not reopened by that filtering operation.

### Fixed

- A remote error from an older search no longer masks application-owned results supplied after a cancelled `beforefilter`.
- `loadMore()` can no longer replay a cursor produced by a previous search against application-owned results or a newer query.
- Adding the first option to an initially empty single `<select>` now projects the browser's implicit native selection into the combobox input.
- `addOption()` no longer imports the live selectedness of a detached or foreign `item.option`; source-owned nodes keep their native state, and the browser's implicit first selection in an empty single select is preserved.
- Disposing an instance from `combobox:beforeopen` no longer emits a `filter` completion notification for that disposed instance; vetoing the opening on a live instance still emits it.

### Internal

- Consolidated transient rows, remote request state, pagination cursor and load error into one result-session lifetime.

## [0.9.0] - 2026-12-12

### Changed

- The public mutation contract is now explicit and smaller: `before*` events are cancellation-only decision points (except the documented cancelled-`beforefilter` filtering handoff), asynchronous creation preparation prepares data, confirmation or authorization rather than keeping a suspended local mutation, and the local native commit is synchronous once preparation settles.
- Creation is single-flight. A repeated Enter/Tab/blur/Add intent while creation is pending is ignored instead of queued. Fully local creation and separator tokenization commit synchronously; the interaction input is temporarily `readonly` only while an actual asynchronous `create()` preparation is in flight.
- Picker visibility, query cleanup, active-row restoration and creation-input cleanup belonging to a mutation are final before its native `input`/`change` notifications.
- `addOption()` is now a synchronous public catalogue mutation that projects immediately; direct DOM catalogue or selection mutations still require `sync()`/`refresh()`.
- Engine options and the instance structure are construction-owned and frozen. Reconfiguration uses `<combo-box>.configure()` (a rebuild) or a replacement imperative instance. `filteredItems`/`results` are frozen arrays and `selectionOrder` returns a copy.
- Local selection and creation now project the list once per commit instead of twice.

### Removed

- **Breaking:** `guards.add` and `combobox:guarderror` were removed. `create()` now owns asynchronous preparation, including confirmation: a falsy result refuses creation, `true` uses the default item, and rejections emit `combobox:createerror`.
- **Breaking:** `observeSource` was removed. Call `sync()` after direct catalogue/programmatic selection mutations and `refresh()` after source naming or state changes.
- **Breaking:** `guards.remove` and `guards.clear` were removed. Applications own confirmation workflows, then call the synchronous mutation.
- **Breaking:** `remove()` and `clear()` now return `boolean` synchronously instead of `Promise<boolean>`.

### Added

- `combobox.creating` reports an async `create()` callback in flight, and `combobox.busy` merges it with `combobox.loading` for rendering and navigation.

### Fixed

- A `create()` result carrying `disabled: true` is refused before materialization instead of selecting an option absent from form submission.
- A successful asynchronous creation no longer reopens a picker closed with Escape or `hide()` while preparation was pending.
- `clear()` now returns `false` without native value events when the browser's single-select snapback leaves the exact same option selected.
- Cancelling a real native reset button no longer leaves search and `clear()` blocked or misattributes the reset as a value-authority change.
- A pending async creation and a pending remote load no longer clear each other's loading state. `loading` tracks the remote request, `creating` tracks the creation, and the merged `busy` view keeps the loading row (and non-navigable list) until both settle.
- A selection started from a native `input`/`change` notification is no longer attributed to the operation that triggered the event: each commit reports the epoch its own mutation produced, so creation cleanup cannot claim a newer commit.
- A matching option added through the public API while creation is pending is selected without emitting a false `combobox:create` notification, and `addOption()` no longer erases the typed query that the pending creation is using in a single select.
- A materialized creation still emits `combobox:create` when a newer selection is started from the native notification listener.
- A newer public selection is no longer overwritten by the unprocessed remainder of a token batch that became stale, and closing the picker while a token batch is pending is not superseded by its final search.
- A nested application `change` listener is no longer suppressed together with the engine-generated change event.
- A public mutation started from a token notification now ends that token batch's authority instead of letting the stale batch create or select the remaining tokens.
- Created options are materialized only after `combobox:beforeselect` authorizes the selection, so vetoing creation exposes no transient catalogue entry even inside the gate.
- An already-selected separator token is consumed even at `maxItems`, no longer consumes the trailing incomplete draft, and an error while resuming an asynchronous token no longer blocks later batches.
- Asynchronous creation releases its `readonly` input lock before validation, commit and native notifications, and a creation callback that disposes the instance can no longer relock the restored input.
- Blur-driven creation now closes the picker and updates `aria-expanded` before native notifications, and toggle removal respects a pending form reset.
- The `en` locale reuses the immutable engine catalog, restoring `Loading…` and the canonical curly quotes after any other locale import.
- The syntax gate now parses `src/locales/` too, and the package gate rejects wildcard `exports`/`sideEffects` targets that match no shipped file.

### Documentation

- The main demo shows application-authored picker actions above and below the suggestions, including a Clear all teams button, and a CSS layout with selection badges below the search field.
- Documented the three separate states (`source.value`, `input.value`, `query`), the independent `loading`/`creating` flags, the merged `busy` view, application-owned remove/clear confirmations, and the internal asynchronous-state inventory.

### Internal

- Split the popover lifecycle into `src/picker.js` and pure row/chip DOM construction into `src/render.js`; both receive data or narrow options instead of piloting engine state.
- Consolidated native option conversion and grouped insertion in `src/source.js`, with a per-rebuild group cache that removes repeated child scans for grouped options.
- Internal engine and `<combo-box>` state is private (`#`) and exposed through read-only getters. `combobox.abortController` is no longer exposed: use `combobox.disposed` for lifecycle status and the read-only `combobox.signal` for cancellable work.
- `<combo-box>` rebuilds restore the remembered selection order through an internal, declaration-stripped seam.
- Internal-only typedefs are stripped from published declarations, the generated-artifact drift gate fingerprints files before/after regeneration without reading Git, and redundant creation/token continuation state was removed.

## [0.8.3] - 2026-11-27

### Fixed

- The picker now preserves the filter input's typography when custom font settings prevent the browser from serializing the `font` shorthand.
- The native fallback initializes without `Object.hasOwn`, restoring the Add control for creatable selects on browsers such as Safari 15.0–15.3.
- The fallback Add input and button keep their border, and the fallback placeholder keeps its muted color, on Safari 15–16.1: the default palette has static values and only derives colors with `color-mix()` where it is supported.

### Documentation

- Clarified the browser requirements for enhanced and fallback modes, documented the VoiceOver risk on iOS, and explained how document coordinates can help during mobile scrolling.
- Completed the `messages` catalog with the `add` and `remove` keys.

## [0.8.2] - 2026-11-23

### Fixed

- Tapping a picker option or a chip's remove button now works in Safari on iPad. The filter retains focus during multiple selection.
- Pickers in the main demo now use document coordinates so they stay attached to their fields when the page scrolls as the on-screen keyboard opens.

## [0.8.1] - 2026-10-29

### Changed

- Focus on fields, controls, chips and remove buttons is an inner `outline` instead of an accent border plus a soft outer halo. The new `--cb-focus-width` token (default `2px`) sets both the thickness and the inset, so the ring stays inside its control, survives `forced-colors` (which computes `box-shadow` to `none`) and no longer reads as a second selected state. The standalone fallback Add button takes an outer outline, and invalid focus uses `--cb-error-color` for the same outline.
- `demo/actual-css.html` tracks Actual CSS 0.15.1: the `.input` inset-outline focus recipe replaces the removed 0.9.0 halo, and `--border-width` now reaches the controls and the picker, so a theme that thickens borders (brutalist) no longer applies to the native `.input` alone.

## [0.8.0] - 2026-10-26

### Added

- One documented creation pipeline shared by the enhanced picker, the native fallback and separator tokens, with the resolution rule "existing option first".
- A transition catalogue in `TESTING.md` and a state-ownership section in `ARCHITECTURE.md` covering authority, validity epochs and rebuild/dispose boundaries.

### Changed

- Selecting an already-selected match is now an idempotent creation success: the typed text is consumed, no value event or `combobox:select` fires, and `maxItems` no longer turns it into a refusal. `guards.add` still runs for brand-new items only.
- Rebuilding an instance from `<combo-box>` configuration keeps native selection, option identity and explicit selection order, and abandons only transient state (query, remote results, pending creation, open picker).
- Pending `whenReady()` promises reject with `AbortError` on public `dispose()`; a rebuild never rejects them.
- The native fallback selects an existing match through the shared commit path, clearing `aria-invalid` and emitting `combobox:select` consistently with the enhanced picker.
- The engine no longer writes `data-active-option` on source options. Use `.cb-option[data-active]` or `aria-activedescendant`; `data-filtered` remains the only option-level state mirror.

### Fixed

- An effective `form.reset()` now invalidates pending search, creation, removal and clear operations even when it restores the same native selection; a cancelled reset invalidates nothing.
- A materialized creation now runs exactly one post-commit search, avoiding duplicate `beforefilter`/`filter` events and duplicate remote loads.
- A superseded asynchronous creation can no longer overwrite a newer edit, selection or reset, and a disposed instance emits no late lifecycle or error event (`select`, `create`, `remove`, `clear`, `reorder`, `guarderror`, `createerror`), including when disposed from a native `input`/`change` handler.

## [0.7.3] - 2026-10-24

### Fixed

- Preserved `selectionOrder: "selected"` by exact option identity when `<combo-box>` rebuilds after configuration or observed-attribute changes.
- Resolved a multiple select's current `name` and owner form when `FormData` is constructed, so ordered submission also works when either is assigned after initialization.
- Cancelled pending picker-opening intents on `hide()` even before the picker opens, and after external Popover closure; native closes now also clear the tracked open instance.
- Kept all input navigation and editing keys native during IME composition, preventing active-row movement, chip focus handoff and Backspace removal while composing.
- Re-resolved labels, `aria-label`, `aria-labelledby` and `aria-describedby` from the native source during `refresh()` and observed source updates.
- Followed late owner-form changes for `form.reset()`, and kept transient results intact when `observeSource` sees an accessible-name-only change.
- Passed the native fallback Add input to `remove` and `clear` guards, exposed `null` when fallback has no interaction input, consumed Backspace when it removes a chip, and preserved distinct same-label `<optgroup>` identities and disabled states across `setOptions()`.

### Documentation

- Documented which interaction state survives declarative rebuilds and warned that unrestricted user-authored `match: "pattern"` expressions can cause unbounded JavaScript regular-expression execution.

## [0.7.2] - 2026-10-23

### Fixed

- Discarded stale asynchronous creation intents after newer input or selection, disposal, or a readonly/disabled transition, in both the enhanced picker and native Add fallback. Pending guards cannot start an obsolete creation; stale results cannot clear newer text or mutate native selection.
- Rechecked native matches after asynchronous creation to avoid duplicate options when an equivalent option appears during the request. Repeated creation requests share the pending operation.
- Kept generated controls responsive to ancestor `fieldset[disabled]` changes instead of freezing inherited disabled state, and respected readonly controls across user interaction paths.
- Extended `observeSource` to ancestor fieldset state and kept input/datalist query state synchronized after programmatic value changes.
- Prevented late remote responses from reopening a closed picker or replacing newer results after a cancelled search; loading/error rows no longer expose stale selectable results.
- Disposed an existing instance before constructing its replacement, preserving authored state and cleanup ownership.
- Revalidated guarded removal and clearing against concurrent selection changes, and aligned `move()` with reconciled selection order and native fallback submission order.
- Aligned fallback selection events and limits with the enhanced picker.

## [0.7.1] - 2026-10-18

### Fixed

- Kept equal spacing around chip remove-button backgrounds inside the chip border. Added `--cb-chip-remove-size` and `--cb-chip-remove-inset` for host badge geometry, and extended the invisible click target to at least 24 × 24px without enlarging the visible background.

## [0.7.0] - 2026-10-17

### Added

- Added `chipClass`, the `chip-class` attribute and `Combobox.setDefaultChipClass()` to style chips with application classes. Author classes supply the chip skin while the library preserves layout, removal and keyboard focus styling; empty or nullish classes use the default skin.
- Added migration guides for [Tom Select](docs/MIGRATION_FROM_TOM_SELECT.md) and [Select2](docs/MIGRATION_FROM_SELECT2.md).
- Added `combobox:tokenerror` to report unexpected token-processing errors without blocking subsequent input batches.

### Changed

- `splitTokens()` now includes empty segments in `done` so separator offsets stay exact. Direct consumers that only need nonempty tokens should filter entries with `text.trim()`.

### Fixed

- Prevented `createOnBlur` from creating text or losing chip focus during internal interactions, including when the picker is closed.
- Cleared async creation loading rows on refusal, rejection, invalid results and selection vetoes, preserving input text and native selection without reopening a closed picker.
- Preserved exact unprocessed token text around empty separator segments and queued Enter commits. Custom tokenizers now retain the original batch on partial refusal and keep their declared `rest` after successful Enter, Tab or blur commits.
- Made `dispose()` idempotent so stale references cannot unregister or restore over newer instances. Pending async work and disposed rendering methods no longer mutate restored native state; untouched author-supplied option markers are preserved.
- Invalidated stale pagination cursors and responses when results are cleared or queries change. `loadMore()` now returns `false` for cancelled, failed or superseded loads.
- Respected `search(..., { show: false })` during remote loading and completion.
- Dispatched native `input` then `change` when `move()` changes the submitted value sequence, without emitting native value events for vetoes, no-ops or moves between equal values.
- Restored native default selection order on `form.reset()`, including ordered chips and submission, without rewriting the catalogue or emitting value events. Cancelled resets preserve the current state.
- Kept the fallback creation input accessibly named when its placeholder is empty.
- Improved token resolution for multiple selects: prefer enabled, unselected matching options; treat an already-selected match as idempotent; do not create duplicates when only disabled matches exist.
- Refactored built-in matching to prepare queries once per filtering pass and ignore inherited properties when resolving `searchFields`.
- Reduced unnecessary native-option marker writes when updating the active or filtered option.

## [0.6.0] - 2026-10-12

### Added

- Added `readonly` support for select-based comboboxes. The source attribute locks user interaction (opening, keyboard changes, chip removal and toggling) while leaving programmatic `select()`, `remove()` and `clear()` available.

### Fixed

- Avoided reentrant search handling when native `input` and `change` events are dispatched from an input-backed combobox.
- Improved native form-validation focus handling so a combobox does not steal focus from an earlier invalid field.
- Fixed locale-related handling and input/datalist edge cases.

## [0.5.0] - 2026-09-15

### Changed

- Refreshed the default neutral theme, including control borders, focus rings, active/selected rows, chip colors and alignment with other form controls.
- Added a lightweight, CSS-only trailing caret for select-based single and multiple comboboxes. It follows the inline-end edge, supports RTL and flips when the picker opens; input/datalist autocomplete has no caret.
- Simplified picker positioning: `coordinateSpace` now defaults to `"viewport"` (`position: fixed`), with explicit `"document"` opt-in instead of automatic layout detection.

### Documentation

- Added a side-by-side visual demo with `@lekoala/date-picker` and expanded positioning examples.

## [0.4.0] - 2026-09-14

### Added

- Added `toggleSelected` / `toggle-selected` for multiple selects: selected rows can remain visible and be deselected with Enter or click through the usual guarded removal path.
- Added `coordinateSpace` (`auto`, `document`, `viewport`) to choose popup positioning for document-flow, sticky/fixed and modal/popover contexts.
- Added richer, tested demo recipes for service options, directory search, place search and positioning modes.

### Fixed

- Unified selection and creation around cancellable `combobox:beforeselect`, avoiding native mutations when a selection is vetoed.
- Preserved native `<option>` identity, metadata and reset defaults when replacing the catalogue with `setOptions()`.
- Improved sequential async token creation: serialize batches, recheck `maxItems` and preserve refused tokens plus the remaining input text.
- Made chip removal preserve picker visibility and avoid unnecessary filtering or remote requests.
- Fixed selection-order submission so rewriting the select's values does not overwrite contributions from other controls sharing the same name.
- Improved handling of option `label`/`title`, disabled entries, focus, teardown and pending async operations.

### Changed

- Programmatic `remove()` and `clear()` now reject on a thrown guard error; voluntary refusals still resolve `false`.

## [0.3.0] - 2026-09-09

### Added

- Added a minified all-in-one standalone build (`@lekoala/combobox/standalone`) that registers the custom element and injects its CSS once, with CSP nonce forwarding.
- Published the demos through GitHub Pages and added a standalone distribution smoke test.
- Improved accessible grouped results with labelled `role="group"` containers inside the listbox.

### Fixed

- Improved Enter-to-commit behavior for eligible tokens while preserving native form submission when no commit is possible.
- Improved form reset, input/datalist preservation and the teardown/rebuild contract for `<combo-box>`.

### Documentation

- Clarified ESM versus classic-script versus standalone usage, CSS loading, browser fallback requirements and browser autofill limitations.

## [0.2.1] - 2026-09-03

### Fixed

- Aligned native-fallback item creation with the enhanced picker, including existing-option matching and the shared guard/create pipeline.

### Changed

- Extracted source and results handling into dedicated modules, with updated generated types and API documentation.

## [0.2.0] - 2026-09-03

### Changed

- Replaced CSS Anchor Positioning with `@lekoala/floating` for popup placement and automatic repositioning (flip/shift and viewport updates).
- Reduced the enhanced-mode browser requirements to the Popover API; native controls remain usable as fallback.

### Fixed

- Refined focus and clear-control styling.

## [0.1.0] - 2026-09-01

### Added

- Initial native-first combobox supporting `<input>`/`<datalist>`, single and multiple `<select>`, and the opt-in `<combo-box>` custom element.
- Search modes (`includes`, `startswith`, `fuzzy`, `pattern`), configurable search fields, remote suggestions and option creation.
- Multiple-selection chips, guarded selection/removal, token separators, selection ordering and keyboard/ARIA interactions.
- Native form values, validation, `input`/`change`, reset and progressive fallback, without a separate JavaScript form model.
- ESM and classic browser builds, styling hooks, documentation, demos and browser tests.

[Unreleased]: https://github.com/lekoala/combobox/compare/0.10.2...master
[0.10.2]: https://github.com/lekoala/combobox/compare/0.10.1...0.10.2
[0.10.1]: https://github.com/lekoala/combobox/compare/0.10.0...0.10.1
[0.10.0]: https://github.com/lekoala/combobox/compare/0.9.0...0.10.0
[0.9.0]: https://github.com/lekoala/combobox/compare/0.8.3...0.9.0
[0.8.3]: https://github.com/lekoala/combobox/compare/0.8.2...0.8.3
[0.8.2]: https://github.com/lekoala/combobox/compare/0.8.1...0.8.2
[0.8.1]: https://github.com/lekoala/combobox/compare/0.8.0...0.8.1
[0.8.0]: https://github.com/lekoala/combobox/compare/0.7.3...0.8.0
[0.7.3]: https://github.com/lekoala/combobox/compare/0.7.2...0.7.3
[0.7.2]: https://github.com/lekoala/combobox/compare/0.7.1...0.7.2
[0.7.1]: https://github.com/lekoala/combobox/compare/0.7.0...0.7.1
[0.7.0]: https://github.com/lekoala/combobox/compare/0.6.0...0.7.0
[0.6.0]: https://github.com/lekoala/combobox/compare/0.5.0...0.6.0
[0.5.0]: https://github.com/lekoala/combobox/compare/0.4.0...0.5.0
[0.4.0]: https://github.com/lekoala/combobox/compare/0.3.0...0.4.0
[0.3.0]: https://github.com/lekoala/combobox/compare/0.2.1...0.3.0
[0.2.1]: https://github.com/lekoala/combobox/compare/0.2.0...0.2.1
[0.2.0]: https://github.com/lekoala/combobox/compare/0.1.0...0.2.0
[0.1.0]: https://github.com/lekoala/combobox/releases/tag/0.1.0
