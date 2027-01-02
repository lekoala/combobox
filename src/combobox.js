import { hasOwn, moveValueInOrder, prepareTokenSplitter, reconcileSelected, toItem } from "./helpers.js";
import { DEFAULT_MESSAGES, getDefaultMessages, setDefaultMessages } from "./messages.js";
import { Picker } from "./picker.js";
import {
  createChip,
  createCreateRow,
  createGroupHeader,
  createOptionRow,
  createStatusRow,
} from "./render.js";
import { computeFilteredItems, shouldLoadRemote, visibleItemsFor } from "./results.js";
import {
  appendCatalogOption,
  fieldsFor,
  findCreateMatch,
  findOptionByValue,
  findSelectableOption,
  isOptionDisabled,
  optionToItem,
  readSourceItems,
  replaceCatalogue,
  selectSourceOf,
} from "./source.js";

/* ---------------------------------------------------------------------- */
/* Public type contracts                                                  */
/* ---------------------------------------------------------------------- */

/**
 * A selectable source: a free-form `<input list>` or a `<select>`.
 * @typedef {HTMLInputElement | HTMLSelectElement} ComboboxSource
 */

/**
 * Matching/search strategy for a combobox.
 * @typedef {"includes" | "startswith" | "fuzzy" | "pattern"} MatchStrategy
 */

/**
 * Context passed to filtering, matching, scoring and sorting hooks, plus the
 * async load/create callbacks.
 * @typedef {Object} ComboboxContext
 * @property {Combobox} combobox
 * @property {ComboboxSource} source
 * @property {HTMLInputElement} input The live search/filter input
 */

/**
 * Load context for the async `load` callback.
 * @typedef {Object} LoadContext
 * @property {AbortSignal} signal
 * @property {string | null} cursor
 * @property {Combobox} combobox
 * @property {ComboboxSource} source
 * @property {HTMLInputElement} input
 */

/**
 * Result of an async load: either a bare item list or `{ items, cursor }` for
 * paged/append-only loading.
 * @typedef {{ items: import("./helpers.js").ComboboxItem[], cursor: string | null } | import("./helpers.js").ComboboxItem[]} LoadResult
 */

/**
 * Result of one selection commit. `commitEpoch` is the epoch produced by the
 * native mutation itself, so a listener that starts a newer commit synchronously
 * can never make this operation claim that newer authority. `blockedBy` names
 * why nothing mutated.
 * @typedef {Object} SelectionCommit
 * @property {boolean} committed
 * @property {number} commitEpoch
 * @property {"vetoed" | "ineligible" | "capped" | "disposed"} [blockedBy]
 * @property {HTMLOptionElement | null} [option] The exact option committed for a select-backed mutation
 */

/**
 * One transient result session. The items, pagination cursor, error and request
 * controller belong together: replacing the session is what invalidates the
 * metadata produced by its previous owner. `items` stays null until a remote
 * response or application handoff supplies transient rows.
 * @internal
 * @typedef {Object} ResultSession
 * @property {string} query
 * @property {AbortController | null} controller
 * @property {readonly import("./helpers.js").ComboboxItem[] | null} items
 * @property {string | null} cursor
 * @property {boolean} loading
 * @property {*} error
 */

/**
 * Result of the single creation pipeline. `commitEpoch` is the authority the
 * operation itself produced (or the unchanged authority when it committed
 * nothing), so the post-creation cleanup compares epochs instead of inferring
 * `commit + 1`.
 * @typedef {Object} CreationOutcome
 * @property {HTMLOptionElement | null} option
 * @property {import("./helpers.js").ComboboxItem} item
 * @property {"idempotent" | "selected" | "created"} kind
 * @property {number} commitEpoch
 */

/**
 * async load callback.
 * @typedef {(query: string, context: LoadContext) => Promise<LoadResult>} LoadCallback
 */

/**
 * Context passed to the create callback.
 * @typedef {Object} CreateContext
 * @property {AbortSignal} signal
 * @property {Combobox} combobox
 * @property {ComboboxSource} source
 * @property {HTMLInputElement} input
 * @property {boolean} [fallback] True when running on the native fallback path
 */

/**
 * Create callback. A direct result is a local synchronous creation; a Promise
 * is asynchronous preparation followed by the same synchronous local commit.
 * A falsy result refuses creation; `true` uses `{ value: label, label }`.
 * @typedef {(label: string, context: CreateContext) => any} CreateCallback
 */

/**
 * Custom tokenizer seam: `tokens` are complete consumed values; `rest` is the
 * trailing incomplete text that must keep living in the input.
 * @typedef {(value: string, context: ComboboxContext) => { tokens: string[], rest?: string }} TokenizeCallback
 */

/**
 * Render context for the `render.*` hooks.
 * @typedef {Object} RenderContext
 * @property {Combobox} combobox
 * @property {string} [query]
 * @property {boolean} [selected]
 * @property {*} [error]
 */

/**
 * A renderer returns a DOM Node for rich content (strings render as text).
 * Item renderers (`option`, `item`, `group`) receive the item; the row
 * renderers (`create`, `noResults`, `loading`, `error`) receive the query or
 * the load error instead.
 * @typedef {(item: import("./helpers.js").ComboboxItem, context: RenderContext) => Node | string | null | undefined} ItemRenderer
 * @typedef {(query: string, context: RenderContext) => Node | string | null | undefined} TextRenderer
 * @typedef {(query: string, context: RenderContext & { error: any }) => Node | string | null | undefined} ErrorRenderer
 */

/** @type {WeakMap<ComboboxSource, Combobox>} */
const instances = new WeakMap();
let uid = 0;
let defaultChipClass = "";
/** @type {Combobox | null} */
let openCombobox = null;

// Generated UI text lives in messages.js (`render` is the DOM-representation
// seam and stays separate; behavior options are above it).
const DEFAULTS = {
  create: false,
  allowEmptyOption: false,
  placeholder: "Search…",
  chipClass: "",
  messages: DEFAULT_MESSAGES,
  match: "includes", // Open UI-aligned: includes | startswith | fuzzy | pattern | function
  searchFields: ["label"],
  minChars: 0,
  load: null,
  loadOnEmpty: false,
  shouldLoad: null,
  debounce: 200,
  createFilter: null,
  maxItems: 0, // 0 = unlimited: cap on selected values, never on rendering
  maxOptions: 0, // 0 = unlimited: cap on rendered options only
  separators: [],
  tokenize: null, // custom seam: (value, ctx) => { tokens: string[], rest?: string }
  closeOnSelect: undefined, // default: single closes, multiple stays open
  createOnBlur: false,
  autoselectFirst: false,
  tabSelect: false, // when true, Tab commits the active option like Enter
  toggleSelected: false, // when true, multiple shows selected rows and Enter/click deselects them
  labelField: undefined,
  valueField: undefined,
  selectionOrder: "source", // source | selected
  coordinateSpace: "viewport", // viewport | document: picker coordinate space, read once per opening
  sort: null,
  score: null,
  filter: null,
  render: {},
  anchor: null,
};

/**
 * Mirror the source's effective `:disabled` state onto an interaction
 * control. Only what the control does not already inherit is written: a
 * control sharing the source's `<fieldset disabled>` follows that fieldset
 * natively, so re-enabling it re-enables the control without a refresh.
 * @param {HTMLInputElement | HTMLButtonElement} control
 * @param {boolean} disabled
 */
function mirrorDisabled(control, disabled) {
  control.disabled = false;
  control.disabled = disabled && !control.matches(":disabled");
}

function supportsModernCombobox() {
  return (
    typeof HTMLElement.prototype.showPopover === "function" &&
    typeof HTMLElement.prototype.hidePopover === "function"
  );
}

/**
 * @param {EventTarget} target
 * @param {string} type
 * @param {Record<string, any>} [detail]
 * @param {{ cancelable?: boolean }} [options]
 * @returns {CustomEvent}
 */
function emit(target, type, detail = {}, { cancelable = false } = {}) {
  const event = new CustomEvent(type, {
    bubbles: true,
    cancelable,
    detail,
  });

  // Open UI's proposed beforefilter exposes event.query directly. Mirror that
  // now while retaining CustomEvent.detail for ordinary library consumers.
  if (hasOwn(detail, "query")) {
    Object.defineProperty(event, "query", {
      configurable: true,
      enumerable: true,
      value: detail.query,
    });
  }

  target.dispatchEvent(event);
  return event;
}

/**
 * @param {*} value
 * @returns {value is Promise<*>}
 */
function isThenable(value) {
  return value != null && typeof value.then === "function";
}

/**
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

/**
 * Snapshot a set of attributes on an element we do not own so `dispose()` can
 * restore the authored state exactly. The returned object has a `restore()`
 * method: attributes that were absent are removed, those that had a value are
 * written back. This makes upgrade/dispose symmetry impossible to forget.
 *
 * @param {Element} element
 * @param {string[]} names
 * @returns {AttributeSnapshot}
 */
function captureAttributes(element, names) {
  const original = new Map(names.map((name) => [name, element.getAttribute(name)]));
  return {
    restore() {
      for (const [name, value] of original) {
        if (value === null) element.removeAttribute(name);
        else element.setAttribute(name, value);
      }
    },
  };
}

// Every attribute the engine may touch on an input it does not own (the source
// input for input+datalist, or an authored filter input). Snapshot before
// mutation, restore on dispose(). `disabled`/`readonly` are driven by
// refresh() from the source state and must round-trip exactly.
const INPUT_ATTRS = [
  "list",
  "name",
  "type",
  "autocomplete",
  "spellcheck",
  "placeholder",
  "disabled",
  "readonly",
  "hidden",
  "tabindex",
  "role",
  "aria-autocomplete",
  "aria-expanded",
  "aria-controls",
  "aria-activedescendant",
  "aria-invalid",
  "aria-label",
  "aria-labelledby",
  "aria-required",
  "aria-describedby",
  "style",
];

// Attributes the engine may touch on the source select it does not own.
// `aria-invalid` is cleared by every value commit; snapshot it so dispose()
// restores the authored state exactly.
const SOURCE_ATTRS = ["aria-hidden", "tabindex", "aria-invalid"];

/**
 * Optional bookkeeping snapshot of one element's attributes so `dispose()` can
 * restore the authored state exactly.
 * @typedef {Object} AttributeSnapshot
 * @property {() => void} restore Restore the captured attributes (removes what
 *   was absent, rewrites what had a value)
 */

/**
 * Authored state the engine mutates on elements it does not own, captured so
 * `dispose()` can restore it exactly.
 * @typedef {Object} OriginalState
 * @property {Comment | null} filterInputPlaceholder Placeholder standing in for
 *   a relocated author-supplied filter input
 * @property {Array<{ label: HTMLLabelElement, id: string }>} inventedLabels
 *   `<label>` elements whose `id` the engine invented for `aria-labelledby`
 * @property {Map<string, string | null> | null} inputAccessible Authored
 *   accessible attributes on the interaction input
 * @property {WeakMap<HTMLOptionElement, { filtered: string | null }>} optionMarkers
 *   Authored `data-filtered` values snapshotted on first write
 * @property {AttributeSnapshot | null} inputSnapshot
 * @property {AttributeSnapshot | null} sourceSnapshot
 */

/**
 * UI status messages (noResults/loading/loadError text, create/position label
 * producers). See messages.js for the canonical catalog and the locale
 * registry.
 * @typedef {import("./messages.js").Messages} Messages
 */

/**
 * Optional DOM-representation hooks. `option`/`group`/`item`/`create`/
 * `noResults`/`loading`/`error` render the respective rows; a returned DOM
 * Node is inserted for rich content, anything else (strings) is text.
 * @typedef {Object} RenderMap
 * @property {ItemRenderer} [option]
 * @property {TextRenderer} [group]
 * @property {ItemRenderer} [item]
 * @property {TextRenderer} [create]
 * @property {TextRenderer} [noResults]
 * @property {TextRenderer} [loading]
 * @property {ErrorRenderer} [error]
 */

/**
 * Combobox configuration. All properties are optional; the engine deep-merges
 * with its defaults. Callbacks are the JavaScript-only surface.
 * @typedef {Object} ComboboxOptions
 * @property {MatchStrategy | ((item: import("./helpers.js").ComboboxItem, query: string, context: ComboboxContext) => boolean)} [match]
 * @property {string | string[]} [searchFields]
 * @property {number} [minChars]
 * @property {boolean} [allowEmptyOption]
 * @property {string} [placeholder]
 * @property {string} [chipClass] Space-separated author classes for chips; replaces the default skin
 * @property {Messages} [messages]
 * @property {LoadCallback} [load]
 * @property {boolean} [loadOnEmpty]
 * @property {(query: string, context: ComboboxContext) => boolean} [shouldLoad]
 * @property {number} [debounce]
 * @property {(value: string, context: ComboboxContext) => boolean} [createFilter]
 * @property {boolean | CreateCallback} [create]
 * @property {number} [maxItems]
 * @property {number} [maxOptions]
 * @property {string[]} [separators]
 * @property {TokenizeCallback} [tokenize]
 * @property {boolean} [closeOnSelect]
 * @property {boolean} [createOnBlur]
 * @property {boolean} [autoselectFirst]
 * @property {boolean} [tabSelect]
 * @property {boolean} [toggleSelected]
 * @property {string} [labelField]
 * @property {string} [valueField]
 * @property {"source" | "selected"} [selectionOrder]
 * @property {"viewport" | "document"} [coordinateSpace] Picker coordinate
 *   space: "viewport" uses position: fixed (default), "document" uses
 *   position: absolute. Read once per opening; no layout inference.
 * @property {RenderMap} [render]
 * @property {HTMLElement} [anchor] Consumer-authored positioning/control region
 * @property {(a: import("./helpers.js").ComboboxItem, b: import("./helpers.js").ComboboxItem, query: string, context: ComboboxContext) => number} [sort]
 * @property {(item: import("./helpers.js").ComboboxItem, query: string, context: ComboboxContext) => number | false | null} [score]
 * @property {(item: import("./helpers.js").ComboboxItem, query: string, context: ComboboxContext) => boolean} [filter]
 */

/**
 * Internal options after the defaults merge. Every defaulted field is present
 * and readable without optional-chaining; the nullable seams (`load`, `create`
 * and friends) stay nullable and are always guarded by `typeof === "function"`.
 * @typedef {Omit<ComboboxOptions, "searchFields" | "separators" | "messages" | "render"> & {
 *   match: MatchStrategy | ((item: import("./helpers.js").ComboboxItem, query: string, context: ComboboxContext) => boolean),
 *   searchFields: string | readonly string[],
 *   minChars: number,
 *   allowEmptyOption: boolean,
 *   placeholder: string,
 *   chipClass: string,
 *   messages: Readonly<Messages>,
 *   loadOnEmpty: boolean,
 *   debounce: number,
 *   maxItems: number,
 *   maxOptions: number,
 *   separators: readonly string[],
 *   createOnBlur: boolean,
 *   autoselectFirst: boolean,
 *   tabSelect: boolean,
 *   toggleSelected: boolean,
 *   selectionOrder: "source" | "selected",
 *   coordinateSpace: "viewport" | "document",
 *   render: Readonly<RenderMap>,
 *   load: LoadCallback | null,
 *   create: boolean | CreateCallback,
 *   createFilter: ((value: string, context: ComboboxContext) => boolean) | null,
 *   shouldLoad: ((query: string, context: ComboboxContext) => boolean) | null,
 *   tokenize: TokenizeCallback | null,
 *   sort: ((a: import("./helpers.js").ComboboxItem, b: import("./helpers.js").ComboboxItem, query: string, context: ComboboxContext) => number) | null,
 *   score: ((item: import("./helpers.js").ComboboxItem, query: string, context: ComboboxContext) => number | false | null) | null,
 *   filter: ((item: import("./helpers.js").ComboboxItem, query: string, context: ComboboxContext) => boolean) | null,
 *   anchor: HTMLElement | null,
 * }} ResolvedOptions
 */

/**
 * State produced by the two initialisation branches (select vs input+datalist).
 * Both return every property so the constructor receives a uniform view; the
 * null-able entries are genuinely branch- or mode-conditional.
 * @typedef {Object} ViewState
 * @property {HTMLElement | null} control Wrapper control (select-only; null for
 *   an input whose source input is itself the control)
 * @property {HTMLInputElement} input
 * @property {HTMLElement | null} chips Only meaningful for a select
 * @property {HTMLDataListElement | null} datalist Only meaningful for an input
 * @property {AttributeSnapshot | null} inputSnapshot
 * @property {AttributeSnapshot | null} sourceSnapshot
 */

/**
 * Native-first combobox / filterable-select skeleton.
 *
 * The source element is always the form-value owner:
 * - <input list>: the original input owns arbitrary text.
 * - <select>: the original select owns one constrained value.
 * - <select multiple>: selected <option>s own multiple values.
 *
 * The modern select filter input is a separate, unnamed interaction control.
 * It may be generated, or supplied explicitly through a liaison attribute on
 * the input itself: <input data-filter-for="select-id" hidden>.
 */
export class Combobox {
  static supported = supportsModernCombobox();

  // Focus restoration after chip removal must not reopen the picker.
  #suppressFocusOpen = false;

  // Set only for the synchronous span of #dispatchNativeValueEvents(). In
  // input+datalist mode the source *is* the interaction input, so the engine's
  // own synthetic `input` would otherwise be re-read as a user keystroke and
  // reopen the picker / re-trigger a remote load after a selection.
  #suppressInputEvent = false;

  // Engine-generated change events are tracked by identity after projecting
  // the commit once. External/native change events still refresh the projection.
  #sourceChangeEvents = new Set();

  #tokenBatchActive = false;

  // One creation operation runs at a time. Concurrent creation intents are
  // ignored rather than queued behind an unrelated async business operation.
  #creationActive = false;

  // Validity has three separate levels; never merge them:
  // - #alive(): the instance still owns its source (lifecycle);
  // - epochs: this intent is still the newest one (edit, commit, search, close);
  // - #isLocked(), the selected-option snapshot and maxItems: the action is
  //   still allowed at commit time.
  // Serialization (one token batch, one creation in flight) is a fourth,
  // independent responsibility.
  //
  // User edits and value commits invalidate older asynchronous intentions.
  // `#editEpoch` tracks typing only; `#commitEpoch` tracks every change of
  // authority over the selection (engine commit, programmatic change,
  // effective form reset). See #creationIntent().
  #editEpoch = 0;
  #commitEpoch = 0;

  // Counted synchronously when each form reset starts and released once that
  // reset has either been cancelled or re-read the native state. While any
  // reset is pending, no asynchronous operation may commit or reopen the picker.
  #pendingResets = 0;

  // Bumped by every close intent (including one while still debouncing) and
  // every externally observed popover close. A pending search whose `show`
  // intent predates either must not reopen the picker.
  #closeEpoch = 0;

  // Identifies the newest search intent. A remote response or local apply from
  // an older epoch must never overwrite newer results.
  #searchEpoch = 0;

  /** @type {WeakSet<HTMLLabelElement>} */
  #boundLabelClicks = new WeakSet();

  /** @type {HTMLSpanElement | null} */
  #wrappedLabelCopy = null;

  #splitTokens = prepareTokenSplitter([]);

  /** @type {OriginalState} */
  #original;

  /** @type {WeakMap<HTMLElement, HTMLOptionElement>} */
  #chipOptions = new WeakMap();

  /** @type {Picker | null} */
  #picker = null;

  /** @type {AbortController} */
  #abortController = new AbortController();

  #activeIndex = -1;

  /** @type {readonly import("./helpers.js").ComboboxItem[]} */
  #filteredItems = Object.freeze([]);

  // Transient results and the metadata produced with them share one lifetime:
  // replacing this object abandons the cursor, error and in-flight request that
  // belonged to the previous result owner. `null` means the native catalogue is
  // authoritative.
  /** @type {ResultSession | null} */
  #resultSession = null;

  /** @type {HTMLOptionElement[]} */
  #selectionOrder = [];

  // Set only for an actual async preparation. Refresh must not clear the
  // readonly input projection while that preparation is in flight.
  #creating = false;

  #query = "";

  #composing = false;

  /**
   * Read the current default UI messages. Returns a shallow copy; mutating
   * the result does not affect the engine.
   * @returns {Messages}
   */
  static getDefaultMessages() {
    return getDefaultMessages();
  }

  /**
   * Merge application or locale-provided UI text into the default messages.
   * Called by the shipped `locales/*` modules on import. Only comboboxes
   * created *after* this call see the new text: instances resolve their
   * messages as a snapshot at construction time. Per-instance `messages`
   * options always take precedence over these defaults. Missing keys keep
   * their current translation, and producer keys (`create`, `position`) stay
   * functions.
   * @param {Partial<Messages>} messages
   * @returns {void}
   */
  static setDefaultMessages(messages) {
    setDefaultMessages(messages);
  }

  /**
   * Set author classes for chips in future instances. Existing instances keep
   * their construction-time snapshot; per-instance chipClass takes precedence.
   * Pass an empty string to restore the library skin for future instances.
   * @param {string} value
   * @returns {void}
   */
  static setDefaultChipClass(value) {
    defaultChipClass = String(value ?? "");
  }

  /**
   * Discover and enhance combobox sources. This is a discovery/creation API
   * only: an element that already has an instance is returned as-is and never
   * reconfigured with new options (idempotence is unambiguous).
   *
   * Valid shapes:
   *   init("selector") / init("selector", options)
   *   init(root, "selector") / init(root, "selector", options)
   *   init([element, ...], options) / init(nodeList, options)
   *
   * Discovery is always explicit: a string root is a CSS selector, an
   * Element/Document root is a scope for the selector, and any other iterable
   * is a list of source elements. An element root without a selector and a bare
   * init() discover nothing (there is no implicit `data-*` marker). Unsupported
   * elements inside collections are ignored without invalidating the call.
   * Returns the array of Combobox instances.
   *
   * @param {string | ParentNode | Iterable<EventTarget> | null | undefined} rootOrSelector
   * @param {string | ComboboxOptions | null | undefined} selectorOrOptions
   * @param {ComboboxOptions} maybeOptions
   * @returns {Combobox[]}
   */
  static init(rootOrSelector = document, selectorOrOptions = null, maybeOptions = {}) {
    /** @type {ComboboxSource[]} */
    const targets = [];
    /** @type {ComboboxOptions} */
    let options = {};

    /**
     * A root either is a Node (scope for a selector) or a collection of sources.
     * @param {unknown} value
     * @returns {value is Node}
     */
    const isNode = (value) => value instanceof Node;
    /**
     * Accept only plain option objects (not selectors, elements or arrays).
     * @param {unknown} value
     * @returns {ComboboxOptions}
     */
    const picks = (value) =>
      value !== null && typeof value === "object" && !isNode(value) && !Array.isArray(value)
        ? /** @type {ComboboxOptions} */ (value)
        : {};

    if (typeof rootOrSelector === "string") {
      targets.push(.../** @type {Iterable<ComboboxSource>} */ (document.querySelectorAll(rootOrSelector)));
      options = picks(selectorOrOptions);
    } else if (isNode(rootOrSelector)) {
      const root = /** @type {ParentNode} */ (rootOrSelector);
      if (typeof selectorOrOptions === "string") {
        targets.push(.../** @type {Iterable<ComboboxSource>} */ (root.querySelectorAll(selectorOrOptions)));
        options = maybeOptions;
      } else {
        // An element root needs an explicit selector; options alone do not pick
        // targets. This keeps `data-*` discovery out of the API.
        options = picks(selectorOrOptions);
      }
    } else {
      targets.push(.../** @type {Iterable<ComboboxSource>} */ (Array.from(rootOrSelector ?? [])));
      options = picks(selectorOrOptions);
    }

    /** @type {Combobox[]} */
    const instances = [];
    for (const element of targets) {
      if (!(element instanceof HTMLInputElement || element instanceof HTMLSelectElement)) continue;
      const instance = Combobox.getOrCreateInstance(element, options);
      if (instance && !instances.includes(instance)) instances.push(instance);
    }
    return instances;
  }

  /**
   * @param {ComboboxSource} element
   * @returns {Combobox | null}
   */
  static getInstance(element) {
    return instances.get(element) ?? null;
  }

  /**
   * @param {ComboboxSource} element
   * @param {ComboboxOptions} options
   * @returns {Combobox}
   */
  static getOrCreateInstance(element, options = {}) {
    return Combobox.getInstance(element) ?? new Combobox(element, options);
  }

  /**
   * @param {ComboboxSource} element
   * @param {ComboboxOptions} options
   */
  constructor(element, options = {}) {
    if (!(element instanceof HTMLInputElement || element instanceof HTMLSelectElement)) {
      throw new TypeError("Combobox expects an input or select element");
    }
    // A direct second construction replaces the current owner: dispose it
    // first so every snapshot below captures the authored native state.
    instances.get(element)?.dispose();

    /** @type {ComboboxSource} */
    this.source = element;
    this.isSelect = element instanceof HTMLSelectElement;
    this.isMultiple = this.isSelect && element.multiple;
    // For a <select>, option identity is the HTMLOptionElement itself; a
    // duplicate `value` does not collapse identities. The remembered order
    // holds option references (in source order initially); `value` is payload
    // only.
    this.#selectionOrder = this.isSelect ? Array.from(this.#selectSource().selectedOptions) : [];
    this.id = ++uid;
    this.mode =
      /** @type {ComboboxOptions & { mode?: "fallback" }} */ (options).mode === "fallback" ||
      !Combobox.supported
        ? "fallback"
        : "enhanced";

    /** @type {ResolvedOptions} */
    const resolvedOptions = /** @type {ResolvedOptions} */ ({
      ...DEFAULTS,
      chipClass: defaultChipClass,
      ...options,
      messages: {
        ...getDefaultMessages(),
        ...(options.messages || {}),
      },
      render: {
        ...DEFAULTS.render,
        ...(options.render || {}),
      },
    });
    resolvedOptions.chipClass = String(resolvedOptions.chipClass ?? "");
    // resolvedOptions.coordinateSpace is guaranteed viewport | document past
    // this line; nothing downstream reinterprets garbage (including "auto").
    if (!["document", "viewport"].includes(resolvedOptions.coordinateSpace)) {
      resolvedOptions.coordinateSpace = "viewport";
    }
    // Configuration is a construction-time snapshot. Reconfiguration is an
    // explicit rebuild (`<combo-box>.configure()`) or a new engine, never a
    // write behind the current session's back.
    resolvedOptions.messages = Object.freeze({ ...resolvedOptions.messages });
    resolvedOptions.render = Object.freeze({ ...resolvedOptions.render });
    resolvedOptions.separators = Object.freeze([...resolvedOptions.separators]);
    resolvedOptions.searchFields = Array.isArray(resolvedOptions.searchFields)
      ? Object.freeze([...resolvedOptions.searchFields])
      : resolvedOptions.searchFields;
    /** @type {Readonly<ResolvedOptions>} */
    this.options = Object.freeze(resolvedOptions);
    this.#splitTokens = prepareTokenSplitter(this.options.separators);

    this.#original = {
      // explicit filter input
      /** @type {Comment | null} */
      filterInputPlaceholder: null,
      // <label> elements whose id the engine invented for aria-labelledby
      /** @type {Array<{ label: HTMLLabelElement, id: string }>} */
      inventedLabels: [],
      // Authored accessible attributes on the interaction input. refresh()
      // restores this baseline before resolving the source's current name.
      /** @type {Map<string, string | null> | null} */
      inputAccessible: null,
      // native options whose `data-filtered` marker the engine overwrites; the
      // authored value is snapshotted lazily on first write so datalist
      // options and post-init additions are covered too
      /** @type {WeakMap<HTMLOptionElement, { filtered: string | null }>} */
      optionMarkers: new WeakMap(),
      /** @type {AttributeSnapshot | null} */
      inputSnapshot: null,
      /** @type {AttributeSnapshot | null} */
      sourceSnapshot: null,
    };
    /** @type {HTMLElement | null} */
    this.fallbackControl = null;

    /** @type {HTMLElement | null} */
    this.control = null;
    /** @type {HTMLElement | null} */
    this.anchor = null;
    /** @type {HTMLInputElement | null} */
    this.input = null;
    /** @type {HTMLElement | null} */
    this.chips = null;
    /** @type {HTMLDataListElement | null} */
    this.datalist = null;

    if (this.mode === "fallback") {
      this.#initFallback();
    } else {
      // Registration is transactional: an element whose init throws (e.g. a
      // broken datalist) must not stay associated with a half-built instance.
      try {
        const view =
          element instanceof HTMLSelectElement ? this.#enhanceSelect(element) : this.#enhanceInput(element);
        this.control = view.control;
        this.input = view.input;
        this.chips = view.chips;
        this.datalist = view.datalist;
        this.#original.inputSnapshot = view.inputSnapshot;
        this.#original.sourceSnapshot = view.sourceSnapshot;

        const requestedAnchor = this.options.anchor;
        this.anchor = requestedAnchor instanceof HTMLElement ? requestedAnchor : view.control || view.input;

        this.#picker = new Picker({
          anchor: this.anchor,
          isMultiple: this.isMultiple,
          id: this.id,
          mountAfter: view.control || view.input,
        });
        this.#inputEl().setAttribute("role", "combobox");
        this.#inputEl().setAttribute("aria-autocomplete", "list");
        this.#inputEl().setAttribute("aria-expanded", "false");
        this.#inputEl().setAttribute("aria-controls", this.#picker.listbox.id);

        // Public rendering methods require ownership, including this first
        // refresh. Failed setup still rolls registration back in dispose().
        instances.set(element, this);
        this.#bind();
        this.refresh();
      } catch (error) {
        this.dispose();
        throw error;
      }
    }

    instances.set(element, this);
    Object.freeze(this);
  }

  /**
   * Discriminate the source to a `<select>`. A select-backed combobox is the
   * only context that calls the select-only operations, so this throws when
   * the invariant is violated rather than casting (an unchecked cast would
   * silently lie to the checker).
   * @returns {HTMLSelectElement}
   */
  #selectSource() {
    return selectSourceOf(this);
  }

  /**
   * The interaction input. Only enhanced instances call this, and enhanced
   * construction always creates the input — an absent input is an invariant
   * violation, not a normal runtime condition.
   * @returns {HTMLInputElement}
   */
  #inputEl() {
    return /** @type {HTMLInputElement} */ (this.input);
  }

  /**
   * The popover picker root. Enhanced instances always have one.
   * @returns {HTMLElement}
   */
  #popoverEl() {
    return /** @type {HTMLElement} */ (this.popover);
  }

  /**
   * The listbox container. Enhanced instances always have one.
   * @returns {HTMLElement}
   */
  #listEl() {
    return /** @type {HTMLElement} */ (this.listbox);
  }

  /**
   * The live status region. Enhanced instances always have one.
   * @returns {HTMLElement}
   */
  #statusEl() {
    return /** @type {HTMLElement} */ (this.status);
  }

  /**
   * The chips container. Only select-backed enhanced instances have chips.
   * @returns {HTMLElement | null}
   */
  #chipsEl() {
    return this.chips;
  }

  /* ---------------------------------------------------------------------- */
  /* Progressive fallback                                                  */
  /* ---------------------------------------------------------------------- */

  #initFallback() {
    // Native input+datalist and native selects already work. The only cheap
    // enhancement worth retaining is creation: keep the native multiple
    // select visible and add an unnamed text input + Add button.
    if (!this.isSelect || !this.options.create) return;

    const control = document.createElement("div");
    control.className = "cb-fallback-create";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "cb-fallback-input";
    input.placeholder = this.options.placeholder ?? "";
    input.autocomplete = "off";
    input.setAttribute(
      "aria-label",
      this.options.placeholder?.trim() ||
        this.options.messages.add?.trim() ||
        /** @type {string} */ (DEFAULT_MESSAGES.add),
    );
    // Deliberately no name: the select remains the only successful control.

    const button = document.createElement("button");
    button.type = "button";
    button.className = "cb-fallback-add";
    button.textContent = this.options.messages.add ?? "Add";

    const add = async () => {
      // A disabled select is locked for user interaction, whatever the Add
      // control currently reflects.
      const label = input.value.trim();
      if (!label || this.#isLocked()) return;
      // The pipeline owns cleanup/refocus before its notification. On refusal
      // the text stays editable.
      await this.#create(label, { input, fallback: true });
    };

    input.addEventListener(
      "input",
      () => {
        this.#editEpoch++;
      },
      {
        signal: this.#abortController.signal,
      },
    );
    button.addEventListener("click", add, { signal: this.#abortController.signal });
    input.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          add();
        }
      },
      { signal: this.#abortController.signal },
    );

    control.append(input, button);
    this.source.after(control);
    this.fallbackControl = control;
    this.input = input;
    this.#syncFallbackDisabled();
  }

  /** Mirror the native disabled state onto the fallback Add control (init, refresh/sync). */
  #syncFallbackDisabled() {
    if (!this.fallbackControl) return;
    const disabled = this.source.matches(":disabled");
    for (const control of this.fallbackControl.querySelectorAll("input, button")) {
      mirrorDisabled(/** @type {HTMLInputElement | HTMLButtonElement} */ (control), disabled);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Source adapters                                                        */
  /* ---------------------------------------------------------------------- */

  /**
   * Prepare the input+datalist view. The input is its own control (there is no
   * wrapper), so `control` is null and `input` is the source itself.
   * @param {HTMLInputElement} source
   * @returns {ViewState}
   */
  #enhanceInput(source) {
    const listId = source.getAttribute("list");
    if (!listId) throw new TypeError("Input combobox expects an input with a datalist");

    const datalist = document.getElementById(listId);
    if (!(datalist instanceof HTMLDataListElement)) {
      throw new TypeError(`No datalist found for #${listId}`);
    }

    const inputSnapshot = captureAttributes(source, INPUT_ATTRS);

    // Match select-backed filter inputs: authored native placeholder text wins,
    // otherwise the shared option supplies the interaction hint. The snapshot
    // above restores the source exactly on dispose().
    if (!source.placeholder) source.placeholder = this.options.placeholder ?? "";

    // In enhanced mode the datalist is a data source only. Removing the input's
    // liaison disables the UA picker while keeping the catalogue discoverable
    // by id for application code. dispose() restores the liaison exactly.
    source.removeAttribute("list");
    // Default only: an authored token wins. Chrome ignores "off" on fields its
    // heuristics classify as address or payment, so a page that must suppress
    // its autofill needs a token from another section (usually "new-password").
    if (!source.hasAttribute("autocomplete")) source.autocomplete = "off";

    source.classList.add("cb-text-control");
    return {
      control: null,
      input: source,
      chips: null,
      datalist,
      inputSnapshot,
      sourceSnapshot: null,
    };
  }

  /**
   * Prepare the select view: a wrapper control holding chips and the filter
   * input, plus a snapshot of the untouched source attributes.
   * @param {HTMLSelectElement} source
   * @returns {ViewState}
   */
  #enhanceSelect(source) {
    source.classList.add("cb-source-hidden");
    const sourceSnapshot = captureAttributes(source, SOURCE_ATTRS);
    source.tabIndex = -1;
    source.setAttribute("aria-hidden", "true");

    const control = document.createElement("div");
    control.className = `cb-control ${this.isMultiple ? "cb-control-multiple" : "cb-control-single"}`;
    const chips = document.createElement("span");
    chips.className = "cb-chips";
    control.append(chips);

    const { input, inputSnapshot } = this.#resolveFilterInput();
    input.classList.add("cb-input");
    input.type = "text";
    // Default only, as in #enhanceInput: an authored filter input may carry the
    // token it needs to keep the browser's autofill away.
    if (!input.hasAttribute("autocomplete")) input.autocomplete = "off";
    input.spellcheck = false;
    input.removeAttribute("name");

    if (!input.placeholder) input.placeholder = this.options.placeholder ?? "";

    this.#copyAccessibleName(input);
    control.append(input);
    source.after(control);

    return {
      control,
      input,
      chips,
      datalist: null,
      inputSnapshot,
      sourceSnapshot,
    };
  }

  /**
   * Resolve the interaction filter input, preferring an author-supplied one
   * declared via `<input data-filter-for="select-id">`. Returns the input together with
   * the snapshot needed by dispose() to restore the authored state.
   * @returns {{ input: HTMLInputElement, inputSnapshot: AttributeSnapshot | null }}
   */
  #resolveFilterInput() {
    let input = null;
    // An author-supplied filter input is declared with a liaison attribute on
    // the input itself: <input data-filter-for="select-id">. Configuration stays
    // on <combo-box> attributes or JS — the source select never carries data-*.
    if (this.source.id) {
      input = document.querySelector(`input[data-filter-for="${CSS.escape(this.source.id)}"]`);
    }

    if (input instanceof HTMLInputElement) {
      const inputSnapshot = captureAttributes(input, INPUT_ATTRS);
      const filterInputPlaceholder = document.createComment(`combobox-filter-input-${this.id}`);
      this.#original.filterInputPlaceholder = filterInputPlaceholder;
      input.before(filterInputPlaceholder);
      input.hidden = false;
      return { input, inputSnapshot };
    }

    // An owned control is disposed with the wrapper: there is nothing to restore.
    return { input: document.createElement("input"), inputSnapshot: null };
  }

  /**
   * Copy the source select's accessible name/description/required state onto
   * the interaction input. Must run before the input is attached to the
   * control so aria-labelledby/aria-describedby reference live labels.
   * @param {HTMLInputElement} input
   */
  #copyAccessibleName(input) {
    const attributes = ["aria-labelledby", "aria-label", "aria-required", "aria-describedby"];
    if (!this.#original.inputAccessible) {
      this.#original.inputAccessible = new Map(
        attributes.map((attribute) => [attribute, input.getAttribute(attribute)]),
      );
    } else {
      for (const { label, id } of this.#original.inventedLabels) {
        if (label.id === id) label.removeAttribute("id");
      }
      this.#original.inventedLabels = [];
      for (const [attribute, value] of this.#original.inputAccessible) {
        if (value === null) input.removeAttribute(attribute);
        else input.setAttribute(attribute, value);
      }
    }

    // The source's own aria-labelledby (e.g. a grid naming its filter select
    // after the column header) is the authoritative accessible name — an
    // association that no <label> traversal can rediscover. Only when it is
    // absent do we fall back to derived labels, then aria-label.
    const labelledBy = this.source.getAttribute("aria-labelledby");
    if (labelledBy) {
      input.setAttribute("aria-labelledby", labelledBy);
    } else {
      this.#copyLabeledNames(input);
    }

    const ariaLabel = this.source.getAttribute("aria-label");
    if (!input.hasAttribute("aria-labelledby") && ariaLabel) {
      input.setAttribute("aria-label", ariaLabel);
    }
    if (this.source.required) input.setAttribute("aria-required", "true");
    const describedBy = this.source.getAttribute("aria-describedby");
    if (describedBy) {
      input.setAttribute("aria-describedby", describedBy);
    }
  }

  /**
   * Text owned by a wrapping label, excluding the labeled control and the
   * generated widget. This is a refresh-time projection: structural label
   * changes are adopted through refresh(), like the rest of the label contract.
   * @param {HTMLLabelElement} label
   * @returns {string}
   */
  #wrappingLabelText(label) {
    /** @type {string[]} */
    const parts = [];
    /** @param {Element} parent */
    const visit = (parent) => {
      for (const child of parent.childNodes) {
        if (child === this.source || child === this.control || child === this.popover) continue;
        if (child.nodeType === Node.TEXT_NODE) {
          parts.push(child.nodeValue ?? "");
          continue;
        }
        if (!(child instanceof Element)) continue;
        if (child.matches("button, input, meter, progress, script, select, style, template, textarea"))
          continue;
        if (child instanceof HTMLElement && (child.hidden || child.getAttribute("aria-hidden") === "true"))
          continue;
        visit(child);
      }
    };
    visit(label);
    return parts.join(" ").replace(/\s+/g, " ").trim();
  }

  /**
   * Derive the accessible name from <label> associations. Explicit labels are
   * referenced directly. A wrapping label cannot be referenced as a whole once
   * the generated control lives inside it: its input value and picker text
   * would become part of the name. Its author-owned text is therefore copied
   * into a hidden generated span which joins the aria-labelledby chain.
   * Invented ids are recorded so dispose() can strip them again.
   * @param {HTMLInputElement} input
   */
  #copyLabeledNames(input) {
    /** @type {HTMLLabelElement[]} */
    const explicitLabels = [];
    if (this.source.id) {
      explicitLabels.push(
        .../** @type {NodeListOf<HTMLLabelElement>} */ (
          document.querySelectorAll(`label[for="${CSS.escape(this.source.id)}"]`)
        ),
      );
    }
    const wrapped = this.source.closest("label");

    const seen = new Set();
    const boundLabels = /** @type {HTMLLabelElement[]} */ (
      [...explicitLabels, ...(wrapped ? [wrapped] : [])].filter((label) => {
        if (seen.has(label)) return false;
        seen.add(label);
        return true;
      })
    );

    const labelIds = explicitLabels.map((label, index) => {
      if (!label.id) {
        label.id = `combobox-label-${this.id}-${index}`;
        this.#original.inventedLabels.push({ label, id: label.id });
      }
      return label.id;
    });

    if (wrapped) {
      const text = this.#wrappingLabelText(wrapped);
      if (text) {
        if (!this.#wrappedLabelCopy) {
          this.#wrappedLabelCopy = document.createElement("span");
          this.#wrappedLabelCopy.hidden = true;
          this.#wrappedLabelCopy.id = `combobox-wrapped-label-${this.id}`;
        }
        this.#wrappedLabelCopy.textContent = text;
        if (!this.#wrappedLabelCopy.isConnected && input.parentNode === this.control) {
          input.after(this.#wrappedLabelCopy);
        }
        labelIds.push(this.#wrappedLabelCopy.id);
      }
    }
    if (labelIds.length) input.setAttribute("aria-labelledby", labelIds.join(" "));

    for (const label of boundLabels) {
      if (this.#boundLabelClicks.has(label)) continue;
      this.#boundLabelClicks.add(label);
      label.addEventListener(
        "click",
        (event) => {
          if (this.popover && event.composedPath().includes(this.popover)) return;
          event.preventDefault();
          this.#inputEl().focus();
        },
        { signal: this.#abortController.signal },
      );
    }
  }

  #sourceItems() {
    return readSourceItems(this);
  }

  #items() {
    const session = this.#resultSession;
    if (!session) return this.#sourceItems();
    if (!session.items) return [];

    if (!this.isSelect) return session.items;

    const byValue = new Map();
    for (const option of this.#selectSource().options) {
      if (!byValue.has(option.value)) byValue.set(option.value, option);
    }
    return session.items.map((item) => {
      // Option identity is the element, never the value string, so transient
      // items resolve their selected state through their exact option. A plain
      // value falls back to the first matching source option.
      const option = item.option || byValue.get(item.value) || null;
      return { ...item, selected: option?.selected ?? false, option };
    });
  }

  /** Map data objects to canonical items when label/value fields are set. */
  #fields() {
    return fieldsFor(this);
  }

  // maxOptions is a rendering cap only: the result store (filteredItems) may
  // be large, but at most maxOptions options are ever rendered/navigated.
  get visibleItems() {
    return visibleItemsFor(this);
  }

  /**
   * True while an operation owns the result area (remote load or async
   * creation). Rendering and navigation use this merged view; `loading` and
   * `creating` stay independent so one operation never clears the other.
   * @public
   * @returns {boolean}
   */
  get busy() {
    return this.loading || this.#creating;
  }

  /**
   * The rendered active row index, or -1 when none is active.
   * @public
   * @returns {number}
   */
  get activeIndex() {
    return this.#activeIndex;
  }

  /**
   * The current result store after the match/filter/score/sort pipeline. The
   * array is a read-only view: mutate it through the public API.
   * @public
   * @returns {readonly import("./helpers.js").ComboboxItem[]}
   */
  get filteredItems() {
    return this.#filteredItems;
  }

  /**
   * Transient remote/custom results, or `null` when the source catalogue is
   * authoritative. Read-only view.
   * @public
   * @returns {readonly import("./helpers.js").ComboboxItem[] | null}
   */
  get results() {
    return this.#resultSession?.items ?? null;
  }

  /**
   * The remembered selection order (option identities, never values).
   * Read-only view; use `move()` to reorder.
   * @public
   * @returns {readonly HTMLOptionElement[]}
   */
  get selectionOrder() {
    return [...this.#selectionOrder];
  }

  /**
   * The cursor returned by the last paged remote load, or null.
   * @public
   * @returns {string | null}
   */
  get nextCursor() {
    return this.#resultSession?.cursor ?? null;
  }

  /**
   * True while a remote `load()` is in flight.
   * @public
   * @returns {boolean}
   */
  get loading() {
    return this.#resultSession?.loading ?? false;
  }

  /**
   * True while an async `create()` callback is in flight.
   * @public
   * @returns {boolean}
   */
  get creating() {
    return this.#creating;
  }

  /**
   * The last remote load error, or null once the error row is cleared.
   * @public
   * @returns {*}
   */
  get loadError() {
    return this.#resultSession?.error ?? null;
  }

  /**
   * The search applied to the result store (distinct from the visible input
   * text). Read-only; use `search()`/`setQuery()`.
   * @public
   * @returns {string}
   */
  get query() {
    return this.#query;
  }

  /**
   * Whether an IME composition owns the interaction input.
   * @public
   * @returns {boolean}
   */
  get composing() {
    return this.#composing;
  }

  /**
   * True once `dispose()` ran (or a replacement construction took over).
   * @public
   * @returns {boolean}
   */
  get disposed() {
    return this.#abortController.signal.aborted;
  }

  /**
   * Read-only abort signal tied to this instance's lifetime. It aborts on
   * `dispose()` and is the replacement for passing `abortController.signal`
   * to cancellable work. The controller itself is not exposed.
   * @public
   * @returns {AbortSignal}
   */
  get signal() {
    return this.#abortController.signal;
  }

  /**
   * Replace the remembered selection order. Internal seam for the
   * `<combo-box>` wrapper rebuild path; not part of the public API.
   * @internal
   * @param {HTMLOptionElement[]} order
   */
  setSelectionOrder(order) {
    this.#selectionOrder = order;
  }

  /**
   * The top-layer picker root (enhanced mode only).
   * @public
   * @returns {HTMLElement | null}
   */
  get popover() {
    return this.#picker?.popover ?? null;
  }

  /**
   * The picker listbox (enhanced mode only).
   * @public
   * @returns {HTMLElement | null}
   */
  get listbox() {
    return this.#picker?.listbox ?? null;
  }

  /**
   * The picker live status region (enhanced mode only).
   * @public
   * @returns {HTMLElement | null}
   */
  get status() {
    return this.#picker?.status ?? null;
  }

  /** Set transient picker results without turning the select into a remote cache. */
  /**
   * @param {Array<any>} items
   * @returns {this}
   */
  setResults(items) {
    // An application-provided result store supersedes every remote artifact:
    // the old request is aborted and its cursor/error cannot outlive the
    // results they were produced for.
    const wasLoading = this.loading;
    this.#searchEpoch++;
    this.#resultSession?.controller?.abort();
    this.#resultSession = {
      query: this.#query,
      controller: null,
      items: Object.freeze(
        Array.from(items || [], (item) => toItem(item, this.#fields())).filter((item) => item !== null),
      ),
      cursor: null,
      loading: false,
      error: null,
    };
    // The superseded search no longer projects its own completion, so the
    // handoff that retired it must also replace its loading row.
    if (wasLoading && this.#alive()) this.#applyFilter(this.#query);
    return this;
  }

  clearResults() {
    this.#searchEpoch++;
    this.#resultSession?.controller?.abort();
    this.#resultSession = null;
    return this;
  }

  /**
   * A newer search intent withdraws remote ownership from the current result
   * store without deleting rows the application may still be projecting.
   * Metadata produced by the old remote owner cannot be reused for the new
   * query, while a cancelled filtering handoff may keep the rows themselves.
   */
  #deactivateRemoteMetadata() {
    const session = this.#resultSession;
    if (!session) return;
    session.controller?.abort();
    // Keep rows already handed to the picker as mere transient data, under a
    // new owner. Their remote cursor/error/request do not transfer with them.
    this.#resultSession = session.items
      ? {
          query: this.#query,
          controller: null,
          items: session.items,
          cursor: null,
          loading: false,
          error: null,
        }
      : null;
  }

  /**
   * @param {*} value
   * @returns {HTMLOptionElement | null}
   */
  #findOption(value) {
    return findOptionByValue(this, value);
  }

  /**
   * Resolve a plain value to the option a fresh selection should land on: the
   * first non-disabled match, skipping already-selected options in multiple
   * mode (each native option is selected at most once; identical values on
   * distinct options are distinct choices). Single-select returns the first
   * non-disabled match regardless of the current selection.
   * @param {*} value
   * @returns {HTMLOptionElement | null}
   */
  #findSelectableOption(value) {
    return findSelectableOption(this, value);
  }

  /** Match a create/token term to an existing native option by value or label. */
  /**
   * @param {string} label
   * @returns {import("./helpers.js").ComboboxItem | null}
   */
  #findCreateMatch(label) {
    return findCreateMatch(this, label);
  }

  /** Replace the native catalogue explicitly. Prefer setResults() for remote search. */
  /**
   * @param {Array<any>} items
   * @param {{ preserveSelected?: boolean }} [options]
   * @returns {this}
   */
  setOptions(items, { preserveSelected = this.isSelect } = {}) {
    const normalized = Array.from(items || [], (item) => toItem(item, this.#fields())).filter(
      (item) => item !== null,
    );

    const preserved = replaceCatalogue(this, normalized, { preserveSelected });
    if (preserved) this.#reconcileSelectionOrder(preserved);

    this.clearResults();
    if (this.mode === "enhanced") this.refresh();
    return this;
  }

  /** Explicit sync point for external DOM mutations. */
  sync() {
    // External source mutations invalidate transient results unless the caller
    // explicitly sets them again. This keeps catalogue and result-store roles clear.
    this.clearResults();
    this.refresh();
    return this;
  }

  /* ---------------------------------------------------------------------- */
  /* Picker / interaction                                                   */
  /* ---------------------------------------------------------------------- */

  /**
   * The floating reference: consumer anchor, else whole visual control, else
   * input. This choice is significant for positioning, not just syntax sugar.
   * @returns {HTMLElement}
   */
  #anchorEl() {
    return this.anchor || this.control || this.#inputEl();
  }

  #bind() {
    const signal = this.#abortController.signal;

    // Persistent listeners go through #handleEvent so no per-render closure is
    // ever added. #renderList/#renderChips stay listener-free.
    const input = this.#inputEl();
    for (const type of ["focus", "input", "compositionstart", "compositionend", "keydown", "blur"]) {
      input.addEventListener(type, this, { signal });
    }

    // Cancel the focus change on mousedown. Cancelling touch pointerdown
    // suppresses the click that activates a row in WebKit.
    this.#listEl().addEventListener("mousedown", (event) => event.preventDefault(), { signal });
    this.#listEl().addEventListener("pointermove", this, { signal });
    this.#listEl().addEventListener("click", this, { signal });

    if (this.chips) {
      this.chips.addEventListener("keydown", this, { signal });
      this.chips.addEventListener("click", this, { signal });
      // Removing via × must not move focus first: during mousedown the blur
      // handler would otherwise observe document.body (focus in transit) and
      // close an open picker before the click even removes anything. Keep
      // focus in the input; the click still fires and the removal focuses
      // the input back without reopening (see #focusInputWithoutReopen).
      // Chip bodies keep their focus behavior for keyboard navigation.
      this.chips.addEventListener(
        "mousedown",
        (event) => {
          if (/** @type {HTMLElement} */ (event.target).closest(".cb-chip-remove")) {
            event.preventDefault();
          }
        },
        { signal },
      );
    }

    this.control?.addEventListener("click", this, { signal });

    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!this.isOpen()) return;
        const path = event.composedPath();
        if (path.includes(this.#anchorEl()) || path.includes(this.#popoverEl())) return;
        this.hide();
      },
      { capture: true, signal },
    );

    this.#popoverEl().addEventListener(
      "toggle",
      (event) => {
        const open = event.newState === "open";
        this.#inputEl().setAttribute("aria-expanded", String(open));
        emit(this.source, open ? "combobox:open" : "combobox:close", { combobox: this });
        if (!open) {
          this.#closeEpoch++;
          if (openCombobox === this) openCombobox = null;
          // Placement already ran as part of show(); only teardown is needed.
          this.#picker?.stop();
          this.#setActive(-1);
          if (this.isSelect && !this.isMultiple) this.#syncSingleLabel();
        }
      },
      { signal },
    );

    if (this.isSelect) {
      this.source.addEventListener(
        "change",
        (event) => {
          if (!this.#sourceChangeEvents.has(event)) this.refresh();
        },
        { signal },
      );
      this.source.addEventListener("focus", () => this.#inputEl().focus(), { signal });
      if (this.isMultiple && this.options.selectionOrder === "selected") {
        document.addEventListener(
          "formdata",
          (event) => {
            if (event.target !== this.source.form) return;
            // A disabled select contributes nothing natively (`:disabled`
            // covers the fieldset-disabled case too): leave every sibling
            // control untouched instead of re-inserting our values.
            if (this.source.matches(":disabled")) return;
            const name = this.source.name;
            if (!name) return;
            const ordered = [];
            for (const option of this.#selectedOptionsInOrder()) {
              if (!isOptionDisabled(option)) ordered.push(option.value);
            }
            // The select's native contribution (catalogue order, submittable
            // options only): remove one occurrence per entry, keeping every
            // other control's values even under a shared `name`.
            const pending = [];
            for (const option of this.#selectSource().selectedOptions) {
              if (!isOptionDisabled(option)) pending.push(option.value);
            }
            const rest = [];
            for (const value of event.formData.getAll(name)) {
              const at = pending.indexOf(/** @type {string} */ (value));
              if (at >= 0) pending.splice(at, 1);
              else rest.push(/** @type {string} */ (value));
            }
            event.formData.delete(name);
            for (const value of ordered) event.formData.append(name, value);
            for (const value of rest) event.formData.append(name, value);
          },
          { capture: true, signal },
        );
      }
      this.source.addEventListener(
        "invalid",
        (event) => {
          event.preventDefault();
          this.#inputEl().setAttribute("aria-invalid", "true");
          // Validation fires `invalid` on every invalid control, so focusing
          // unconditionally would hand focus to the last field. Native focuses
          // the first invalid control, so only claim focus when no earlier
          // control in the form is currently invalid.
          const form = this.source.form;
          if (form) {
            for (const control of form.elements) {
              if (control === this.source) break;
              // A <fieldset> is listed before its children and matches
              // :invalid as soon as a descendant is invalid, yet it is not
              // itself a validation candidate. Skip non-candidates so the
              // first real invalid control still claims focus.
              if (!(/** @type {HTMLElement & { willValidate: boolean }} */ (control).willValidate)) continue;
              if (/** @type {Element} */ (control).matches(":invalid")) return;
            }
          }
          this.#inputEl().focus();
        },
        { signal },
      );
    }

    document.addEventListener(
      "reset",
      (event) => {
        if (event.target !== this.source.form) return;

        // 1. Synchronous gate: no asynchronous intent may commit while the
        // reset is still being evaluated, even if the resulting selection is
        // identical (the reset restores A while a creation of B is pending).
        // Overlapping resets each own one count: a cancelled reset must never
        // release the gate of another reset still awaiting its native result.
        this.#pendingResets++;
        let resetSettled = false;
        const settleReset = () => {
          if (resetSettled) return;
          resetSettled = true;
          this.#pendingResets--;
        };

        // 2. Unblock this reset as early as possible when cancellation is
        // already visible (the form.reset() path). During native button
        // activation a microtask may still run before later cancellation
        // listeners, so this is not decisive.
        queueMicrotask(() => {
          if (!this.#alive()) return;
          if (event.defaultPrevented) settleReset();
        });

        // 3. A real task, not a microtask: when the reset event returns to the
        // button's native activation code the JS stack is empty, so a microtask
        // can run before the cancellation listeners have finished. Only a task
        // knows the final defaultPrevented state and can re-read the effective
        // native selection. A cancelled reset invalidates nothing.
        setTimeout(() => {
          if (!this.#alive()) return;
          if (event.defaultPrevented) {
            settleReset();
            return;
          }
          this.#commitEpoch++;
          // Also bumps #searchEpoch and aborts any in-flight load.
          this.clearResults();
          if (this.isSelect) {
            this.#selectionOrder = Array.from(this.#selectSource().selectedOptions);
            this.#inputEl().value = "";
          }
          this.#query = this.isSelect ? "" : this.source.value;
          this.refresh();
          settleReset();
        });
      },
      { capture: true, signal },
    );
  }

  /** Single entry point for all listeners bound with `this` as the handler. */
  /**
   * @param {Event} event
   */
  handleEvent(event) {
    if (event.currentTarget === this.#inputEl()) return this.#onInputEvent(event);
    if (event.currentTarget === this.control) return this.#onControlEvent(event);
    if (event.currentTarget === this.#listEl()) return this.#onListboxEvent(event);
    if (event.currentTarget === this.chips) return this.#onChipsEvent(event);
  }

  /**
   * @param {Event} event
   */
  #onInputEvent(event) {
    switch (event.type) {
      case "focus": {
        // A removal moves focus only because the removed chip disappears.
        // That handoff never counts as a search intent: remove() already
        // refreshed, so run nothing (not even a hidden search that could
        // fire beforefilter/filter or a remote load).
        if (this.#suppressFocusOpen) return;
        // A readonly/disabled source is interaction-locked: focus must not
        // open the picker (the reflected input is still focusable).
        if (this.#isLocked()) return;

        if (this.isSelect && !this.isMultiple && this.#selectSource().selectedOptions.length)
          this.#inputEl().select();
        const query = this.isSelect && !this.isMultiple ? "" : this.#inputEl().value;
        this.search(query, { show: true, reason: "focus" });
        return;
      }
      case "input": {
        // In input+datalist mode the source is the interaction input, so the
        // engine's own value-event dispatch reenters this handler. That
        // synthetic event is not a search intent.
        if (this.#suppressInputEvent) return;
        this.#editEpoch++;
        // Separator tokens are consumed as they complete (typing or paste).
        // IME composition feeds search but never tokenizes/creates.
        const inputEvent = /** @type {InputEvent} */ (event);
        if (this.isMultiple && !inputEvent.isComposing && this.#separatorsActive()) {
          void this.#handleTokenInput();
          return;
        }
        this.search(this.#inputEl().value, { show: true, reason: "input" });
        return;
      }
      case "compositionstart":
        this.#composing = true;
        return;
      case "compositionend":
        this.#composing = false;
        return;
      case "keydown":
        return this.#onInputKeyDown(/** @type {KeyboardEvent} */ (event));
      case "blur":
        return this.#onInputBlur();
    }
  }

  /**
   * @param {Event} event
   */
  #onControlEvent(event) {
    const target = /** @type {HTMLElement} */ (event.target);
    if (target.closest("button")) return;
    this.#inputEl().focus();
  }

  /**
   * @param {Event} event
   */
  #onListboxEvent(event) {
    const target = /** @type {HTMLElement} */ (event.target);
    if (event.type === "pointermove") {
      const option = target.closest(".cb-option[data-index]");
      if (option) this.#setActive(Number(/** @type {HTMLElement} */ (option).dataset.index));
      return;
    }
    if (event.type === "click") {
      const option = target.closest(".cb-option");
      if (!option) return;
      // A row has no default click behavior of its own; cancelling it prevents
      // a wrapping <label> ancestor from activating the input after selection.
      event.preventDefault();
      if (this.#isLocked()) return;
      if (option.classList.contains("cb-create")) {
        const query = this.#inputEl().value.trim();
        if (query && this.#mayConsume(query)) {
          void this.#create(query, { input: this.#inputEl() });
        }
        return;
      }
      const item = this.visibleItems[Number(/** @type {HTMLElement} */ (option).dataset.index)];
      if (item) this.#activateItem(item);
    }
  }

  /**
   * Commit one row activation (click, keyboard, toggle). A toggleSelected row
   * is deselected through the synchronous remove path; any other row selects.
   * @param {import("./helpers.js").ComboboxItem} item
   */
  #activateItem(item) {
    if (this.#toggleSelected(item)) return;
    const keepQuery = this.isMultiple && this.options.toggleSelected;
    this.#selectItem(item, {
      keepQuery,
      // A state change at constant query still needs that query's pending
      // remote response; only an activation that replaces/clears the query
      // makes the response stale by itself.
      retirePendingLoad: !keepQuery,
    });
  }

  /**
   * Claim a pending token batch for an activation gesture. One batch runs at a
   * time behind the interaction lock; true means the key was consumed.
   * @param {KeyboardEvent} event
   * @returns {boolean}
   */
  #claimTokenCommit(event) {
    if (!this.isMultiple || !this.#separatorsActive()) return false;
    const tokenCommit = this.#resolveTokenCommit();
    if (!tokenCommit) return false;
    event.preventDefault();
    void this.#commitEnterTokens(tokenCommit);
    return true;
  }

  /**
   * Commit the deliberate activation on the active row, else on the typed
   * creation term. Returns true when a commit or creation was started.
   * @returns {boolean}
   */
  #activateCurrent() {
    const active = this.visibleItems[this.#activeIndex];
    if (active) {
      this.#activateItem(active);
      return true;
    }
    const label = this.#inputEl().value;
    if (!this.#mayConsume(label)) return false;
    void this.#create(label.trim(), { input: this.#inputEl() });
    return true;
  }

  /**
   * Focus the interaction input after a chip removal without treating the
   * handoff as a search intent (see the focus handler). Synchronous: focus
   * dispatches during the call, so the flag never outlives it.
   */
  #focusInputWithoutReopen() {
    this.#suppressFocusOpen = true;
    try {
      this.#inputEl().focus();
    } finally {
      this.#suppressFocusOpen = false;
    }
  }

  /**
   * @param {Event} event
   */
  #onChipsEvent(event) {
    const target = /** @type {HTMLElement} */ (event.target);
    if (event.type === "click") {
      const remove = target.closest(".cb-chip-remove");
      if (!remove) return;
      if (this.#isLocked()) return;
      const chip = /** @type {HTMLElement} */ (remove.closest(".cb-chip"));
      if (!chip) return;
      // The chip's exact option is authoritative (duplicate values share a
      // data-value but never an option). data-value is only a fallback.
      const option = this.#chipOptions.get(chip);
      if (this.remove(option ?? chip.dataset.value ?? "")) this.#focusInputWithoutReopen();
      return;
    }
    if (event.type === "keydown") {
      const chip = /** @type {HTMLElement} */ (target.closest(".cb-chip"));
      if (!chip) return;
      const option = this.#chipOptions.get(chip);
      const item = option
        ? this.getSelectedItems().find((entry) => entry.option === option) || optionToItem(option)
        : { value: chip.dataset.value ?? "", label: chip.dataset.value ?? "" };
      this.#onChipKeyDown(/** @type {KeyboardEvent} */ (event), item);
    }
  }

  #onInputBlur() {
    queueMicrotask(async () => {
      if (!this.#alive()) return;
      let creationFinalized = false;
      const active = document.activeElement;
      // Blur caused by internal interaction (picker click, adornment,
      // chip removal, clear) never closes and never blur-creates.
      const stillInside =
        active === this.#inputEl() ||
        (this.#popoverEl()?.contains(active) ?? false) ||
        (this.anchor && active && this.anchor.contains(active)) ||
        (this.control && active && this.control.contains(active));
      if (stillInside) return;

      if (this.isOpen() || this.options.createOnBlur) {
        if (
          this.isSelect &&
          this.isMultiple &&
          this.options.createOnBlur &&
          !this.#composing &&
          !this.#isLocked()
        ) {
          const value = this.#inputEl().value;
          const edit = this.#editEpoch;
          if (this.#separatorsActive()) {
            // A token batch already in flight owns the input while it runs;
            // blur then has no second suspended mutation to queue.
            const result = await this.#tryProcessTokens(this.#inputEl().value, {
              final: true,
              leaving: true,
            });
            if (this.#alive() && edit === this.#editEpoch && this.#inputEl().value === value && result) {
              this.#inputEl().value = result.rest;
            }
          } else if (value.trim() && this.#mayConsume(value.trim())) {
            // The input clears only once the creation actually landed:
            // a refused create, a cancelled beforecreate or a vetoed
            // beforeselect leaves the typed text editable.
            const creationAuthority = this.#captureAuthority();
            const outcome = await this.#create(value.trim(), { input: this.#inputEl(), leaving: true });
            if (outcome) {
              // A native value listener may already have committed a newer
              // mutation. That mutation owns the final projection and picker.
              if (outcome.commitEpoch !== this.#commitEpoch) return;
              creationFinalized = outcome.kind === "created" || outcome.kind === "selected";
            } else if (!creationAuthority()) {
              return;
            }
          }
          if (!this.#alive() || edit !== this.#editEpoch) return;
          if (!creationFinalized) this.refresh();
        }
        if (this.isSelect && !this.isMultiple) this.#syncSingleLabel();
        if (!creationFinalized) this.hide();
      }
    });
  }

  /**
   * @param {KeyboardEvent} event
   */
  #onInputKeyDown(event) {
    // While an IME owns the input, every key remains native: navigation must
    // not move active state/focus, and editing keys must not remove chips.
    if (event.isComposing || this.#composing) return;

    // A locked source keeps only non-mutating keys: Escape/Tab close a picker
    // opened programmatically, ArrowLeft reaches the chips. Navigation would
    // only write active-option state nobody can commit.
    if (this.#isLocked()) {
      if ((event.key === "Escape" || event.key === "Tab") && this.isOpen()) {
        if (event.key === "Escape") event.preventDefault();
        this.hide();
        return;
      }
      if (event.key !== "ArrowLeft") return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!this.isOpen()) this.search(this.#inputEl().value, { show: true, reason: "keyboard" });
      this.#moveActive(1);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!this.isOpen()) this.search(this.#inputEl().value, { show: true, reason: "keyboard" });
      this.#moveActive(-1);
      return;
    }

    if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      if (!this.isOpen()) this.search(this.#inputEl().value, { show: true, reason: "keyboard" });
      const down = event.key === "PageDown";
      const base = this.#activeIndex < 0 ? (down ? -1 : 0) : this.#activeIndex;
      const distance = base + (down ? this.#pageSize() : -this.#pageSize());
      this.#setActive(this.#nearestSelectable(distance, down ? 1 : -1));
      return;
    }

    if (event.key === "Enter" && this.isOpen()) {
      // IME composition owns the key: returning first never steals Enter from a
      // composing input, and never preventDefault()s it.
      if (this.#claimTokenCommit(event)) return;
      if (this.#activateCurrent()) event.preventDefault();
      return;
    }

    // tabSelect deals with an open picker, not with the open state itself.
    // preventDefault() only fires when a commit is actually possible; otherwise
    // Tab keeps its native focus-traversal behavior. IME composition is never a
    // commit (this.#composing mirrors the blur handler) and always falls through
    // to native Tab. An open top-layer popover traps sequential focus in some
    // engines (Firefox keeps focus inside an open manual popover), so whenever
    // Tab does not commit it still closes the picker before letting traversal
    // proceed — without ever preventDefault()ing.
    if (event.key === "Tab" && this.isOpen()) {
      if (this.options.tabSelect) {
        if (this.#claimTokenCommit(event)) return;
        if (this.#activateCurrent()) {
          event.preventDefault();
          return;
        }
      }
      this.hide();
      return;
    }

    if (event.key === "Escape" && this.isOpen()) {
      event.preventDefault();
      this.hide();
      return;
    }

    if (event.key === "ArrowLeft" && this.isMultiple && !this.#inputEl().value) {
      const chips = Array.from(this.chips?.querySelectorAll(".cb-chip") || []);
      if (chips.length) {
        event.preventDefault();
        /** @type {HTMLElement} */ (chips[chips.length - 1]).focus();
        return;
      }
    }

    if (
      event.key === "Backspace" &&
      this.isMultiple &&
      !this.#inputEl().value &&
      this.#selectSource().selectedOptions.length
    ) {
      const selected = this.#selectedOptionsInOrder();
      const last = selected[selected.length - 1];
      if (last && !isOptionDisabled(last)) {
        event.preventDefault();
        this.remove(last);
      }
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Filtering / loading                                                    */
  /* ---------------------------------------------------------------------- */

  /**
   * Run the normal filtering pipeline: beforefilter -> optional load -> filter.
   * @param {string} [query]
   * @param {{ show?: boolean, reason?: string }} [options]
   */
  async search(query = "", { show = false, reason = "api" } = {}) {
    if (this.mode !== "enhanced" || !this.#alive()) return;

    const searchEpoch = ++this.#searchEpoch;
    this.#query = String(query ?? "");
    const closeEpoch = this.#closeEpoch;
    const canShow = () => show && closeEpoch === this.#closeEpoch && !this.#pendingResets;
    // A new search intent supersedes any pending remote one, even when
    // beforefilter is cancelled below: a stale response must never overwrite
    // results the application supplies from its handler.
    this.#deactivateRemoteMetadata();

    const before = emit(
      this.#inputEl(),
      "beforefilter",
      {
        query: this.#query,
        combobox: this,
        source: this.source,
        reason,
      },
      { cancelable: true },
    );

    // Open UI semantics: cancel beforefilter and script fully owns filtering.
    // Without cancellation the event is not a mutation/reentrancy seam.
    if (before.defaultPrevented || !this.#alive() || this.#pendingResets) return;

    if (this.#shouldLoad(this.#query)) {
      await this.#load(this.#query, { debounce: reason === "input", show: canShow });
      if (!this.#alive() || searchEpoch !== this.#searchEpoch || this.#pendingResets) return;
    } else {
      // A local query should not keep stale remote results around.
      if (typeof this.options.load === "function") this.clearResults();
    }

    this.#applyFilter(this.#query);
    this.#notifyFilter({ show: canShow() });
  }

  /**
   * Update the visible interaction text and run the normal search pipeline.
   * Unlike search(), this keeps the DOM input and `query` in sync. Programmatic
   * assignment follows the platform and does not dispatch native input/change
   * events.
   * @param {*} value
   * @param {{ show?: boolean, reason?: string }} [options]
   * @returns {Promise<void>}
   */
  setQuery(value, { show = true, reason = "api" } = {}) {
    const query = String(value ?? "");
    if (this.mode === "fallback") {
      this.#query = query;
      if (!this.isSelect) this.source.value = query;
      return Promise.resolve();
    }

    this.#inputEl().value = query;
    return this.search(query, { show, reason });
  }

  /**
   * Clear the visible interaction text and run the normal search pipeline.
   * The picker is not opened when it was closed unless `{ show: true }` is
   * requested explicitly.
   * @param {{ show?: boolean, reason?: string }} [options]
   * @returns {Promise<void>}
   */
  clearQuery({ show = false, reason = "api" } = {}) {
    return this.setQuery("", { show, reason });
  }

  /**
   * Apply the local filter directly, without re-firing beforefilter or load.
   * This is the escape hatch intended for a canceled beforefilter handler:
   *   event.preventDefault();
   *   combobox.setResults(results).applyFilter(event.query, { show: true });
   * @param {string} [query]
   * @param {{ show?: boolean }} [options]
   * @returns {this | undefined}
   */
  applyFilter(query = "", { show = false } = {}) {
    if (this.mode !== "enhanced" || !this.#alive()) return this;
    this.#query = String(query ?? "");
    this.#applyFilter(this.#query);
    this.#notifyFilter({ show, manual: true });
    return this;
  }

  /**
   * @param {string} query
   * @returns {boolean}
   */
  #shouldLoad(query) {
    return shouldLoadRemote(this, query);
  }

  /**
   * @param {string} query
   * @param {{ cursor?: string | null, append?: boolean, debounce?: boolean, show?: () => boolean }} [options]
   *   `show` is re-evaluated when the loading row paints, so a close during
   *   the debounce cancels the opening intent.
   * @returns {Promise<boolean>} True only when a response was applied
   */
  async #load(query, { cursor = null, append = false, debounce = false, show = () => false } = {}) {
    if (!this.#alive()) return false;

    let session = this.#resultSession;
    if (!append || !session || session.query !== query) {
      // A new remote search owns a new session. Replacing the object is what
      // retires the previous cursor, error and response continuity.
      session?.controller?.abort();
      session = {
        query,
        controller: null,
        items: null,
        cursor: null,
        loading: false,
        error: null,
      };
      this.#resultSession = session;
    }

    // Pagination enriches the same session, but only one page request owns it
    // at a time. Aborting the previous controller makes the older continuation
    // inert even when both requests resolve in the same task queue.
    session.controller?.abort();
    const controller = new AbortController();
    session.controller = controller;
    const signal = controller.signal;
    session.loading = false;
    session.error = null;
    const current = () => this.#resultSession === session && session.controller === controller;

    if (debounce && Number(this.options.debounce) > 0) {
      try {
        await wait(Number(this.options.debounce), signal);
      } catch {
        return false;
      }
    }

    const before = emit(
      this.source,
      "combobox:beforeload",
      {
        query,
        cursor,
        combobox: this,
        signal,
      },
      { cancelable: true },
    );
    if (before.defaultPrevented || signal.aborted || !current() || !this.#alive() || this.#pendingResets) {
      // A vetoed first load has no transient owner at all: filtering falls
      // back to the native catalogue. A vetoed page keeps the rows already
      // belonging to its pagination session.
      if (before.defaultPrevented && !session.items && current()) this.#resultSession = null;
      return false;
    }

    session.loading = true;
    this.#renderList();
    if (show()) this.show();

    try {
      const result = await this.options.load(query, {
        signal,
        cursor,
        combobox: this,
        source: this.source,
        input: this.#inputEl(),
      });
      if (signal.aborted || !current() || !this.#alive() || this.#pendingResets) return false;

      const items = Array.isArray(result) ? result : result?.items;
      if (items) {
        const merged = append && session.items ? [...session.items, ...items] : items;
        session.items = Object.freeze(
          Array.from(merged, (item) => toItem(item, this.#fields())).filter((item) => item !== null),
        );
      }
      // Keep the cursor contract open for future paged loading without
      // implementing virtual/infinite scrolling in the core. It lives on the
      // session whose response produced it.
      session.cursor = Array.isArray(result) ? null : (result?.cursor ?? null);

      emit(this.source, "combobox:load", {
        query,
        combobox: this,
        result,
      });
      return true;
    } catch (error) {
      const caught = /** @type {any} */ (error);
      if (
        signal.aborted ||
        !current() ||
        !this.#alive() ||
        this.#pendingResets ||
        caught?.name === "AbortError"
      )
        return false;
      // The error row mirrors loading: it replaces the list for this query and
      // is cleared by the next successful load or local search. Long-lived
      // selection lives on the native source and is untouched by a failed load.
      session.error = caught;
      emit(this.source, "combobox:loaderror", {
        query,
        combobox: this,
        error: caught,
      });
      return false;
    } finally {
      if (this.#resultSession === session && session.controller === controller) session.loading = false;
    }
  }

  /**
   * Write the `data-filtered` presence marker mirroring the picker's proposed
   * filter state on a native option. The authored value is snapshotted on the
   * first write per option — lazily, so datalist options and options added
   * after init (setOptions, sync, app mutations) are restored exactly
   * by dispose() too. The active row is deliberately *not* projected onto
   * native options: it is interaction state owned by the picker and exposed
   * through ARIA (`aria-activedescendant`, `aria-selected`).
   * @param {HTMLOptionElement} option
   * @param {boolean} filtered
   */
  #writeFilteredMarker(option, filtered) {
    if (!this.#original.optionMarkers.has(option)) {
      this.#original.optionMarkers.set(option, {
        filtered: option.getAttribute("data-filtered"),
      });
    }
    if (option.hasAttribute("data-filtered") !== filtered) option.toggleAttribute("data-filtered", filtered);
  }

  /**
   * @param {string} query
   */
  #applyFilter(query) {
    const items = this.#items();
    const visible = Object.freeze(computeFilteredItems(this, items, query));
    this.#filteredItems = visible;

    // Mirror the proposed :filtered state on the actual source option so the
    // migration path to the platform primitive is explicit.
    const visibleOptions = new Set(visible.map((item) => item.option));
    for (const item of items) {
      if (!item.option) continue;
      this.#writeFilteredMarker(item.option, !visibleOptions.has(item.option));
    }

    this.#renderList();
    this.#setActive(
      this.options.autoselectFirst ? this.visibleItems.findIndex((item) => !item.disabled) : -1,
    );
  }

  /**
   * Complete a filtering operation, then notify it. Opening belongs to the
   * operation itself: a `filter` listener may still hide the picker, but no
   * notification-time work may reopen it afterwards.
   * @param {{ show?: boolean, manual?: boolean }} [options]
   */
  #notifyFilter({ show = false, manual = false } = {}) {
    if (show) this.show();
    // Opening emits a synchronous lifecycle decision point. A disposed instance
    // must not emit a completion notification, while a vetoed opening on a live
    // instance still leaves filtering complete and notifiable.
    if (!this.#alive()) return;
    emit(this.#inputEl(), "filter", {
      query: this.#query,
      combobox: this,
      items: this.#filteredItems,
      source: this.source,
      ...(manual ? { manual: true } : {}),
    });
  }

  /**
   * @param {string | null | undefined} label
   * @param {HTMLInputElement} input The interaction input (enhanced picker or
   *   fallback Add control) handed to `createFilter`.
   * @returns {boolean}
   */
  #canCreate(label, input) {
    const value = String(label ?? "").trim();
    if (!this.isSelect || !this.options.create || !value) return false;
    if (this.#isAtMaxItems()) return false;
    if (typeof this.options.createFilter === "function") {
      return this.options.createFilter(value, { combobox: this, source: this.source, input }) !== false;
    }
    return true;
  }

  /**
   * The `maxItems` cap in one place. It gates new additions only: it never
   * corrects pre-existing native state and never turns an already-selected
   * match (an idempotent success) into a refusal — callers bypass it there.
   * @returns {boolean}
   */
  #isAtMaxItems() {
    return (
      this.options.maxItems > 0 &&
      this.isSelect &&
      this.isMultiple &&
      this.#selectSource().selectedOptions.length >= this.options.maxItems
    );
  }

  /**
   * Entry eligibility for the enhanced interaction points (Enter, Tab, create
   * row, createOnBlur). An already-selected native match is always consumable
   * — even at `maxItems` — because it is an idempotent success, not an
   * addition. Everything else still requires creation to be allowed.
   * @param {string | null | undefined} label
   * @returns {boolean}
   */
  #mayConsume(label) {
    const value = String(label ?? "").trim();
    if (!value) return false;
    const existing = this.#findCreateMatch(value);
    if (existing && !existing.disabled && existing.option?.selected) return true;
    return this.#canCreate(value, this.#inputEl());
  }

  /**
   * Complete the local post-selection filter exactly once. The value commit
   * itself already owns the projection, so a cancelled beforefilter cannot
   * leave the list stale: cancellation keeps the application-owned result
   * store intact and suppresses only the notification/opening side effects.
   * @param {{ show?: boolean }} [options]
   * @returns {void}
   */
  #projectLocalSelectFilter({ show = true } = {}) {
    // This post-selection projection is the newest picker intent. Like a
    // normal search, it supersedes a remote response still in flight even
    // when the application cancels the filtering handoff below.
    ++this.#searchEpoch;
    this.#deactivateRemoteMetadata();
    const closeEpoch = this.#closeEpoch;
    const projected = this.#filteredItems;
    const before = emit(
      this.#inputEl(),
      "beforefilter",
      {
        query: this.#query,
        combobox: this,
        source: this.source,
        reason: "select",
      },
      { cancelable: true },
    );
    if (!this.#alive()) return;
    // Cancellation keeps the application-owned result store intact and the
    // commit still projects once from it. The default pipeline clears stale
    // remote results before projecting the local selection state.
    if (!before.defaultPrevented && typeof this.options.load === "function") this.clearResults();
    // A cancelled handoff may already have applied application-owned results
    // synchronously. The commit still owns exactly one fallback projection;
    // it must not repaint over that explicit projection.
    if (this.#filteredItems === projected) this.#applyFilter(this.#query);
    if (before.defaultPrevented || this.#pendingResets) return;
    this.#notifyFilter({ show: show && closeEpoch === this.#closeEpoch });
  }

  /* ---------------------------------------------------------------------- */
  /* Rendering                                                              */
  /* ---------------------------------------------------------------------- */

  #renderList() {
    this.#listEl().replaceChildren();
    this.#statusEl().textContent = "";

    if (this.busy) {
      // A loading/error row replaces the option list, so no row may stay active:
      // the previous aria-activedescendant would point at removed DOM.
      this.#setActive(-1);
      const rendered = this.options.render.loading?.(this.#query, { combobox: this });
      this.#listEl().append(
        createStatusRow({ modifier: "cb-loading", content: rendered ?? this.options.messages.loading }),
      );
      this.#statusEl().textContent = this.options.messages.loading ?? "";
      return;
    }

    if (this.loadError) {
      this.#setActive(-1);
      const rendered = this.options.render.error?.(this.#query, { error: this.loadError, combobox: this });
      this.#listEl().append(
        createStatusRow({ modifier: "cb-error", content: rendered ?? this.options.messages.loadError }),
      );
      this.#statusEl().textContent = this.options.messages.loadError ?? "";
      return;
    }

    let currentGroup = null;
    let currentGroupName = null;
    for (const [index, item] of this.visibleItems.entries()) {
      if (item.group) {
        if (!currentGroup || item.group !== currentGroupName) {
          currentGroup = createGroupHeader({
            group: item.group,
            index,
            id: this.id,
            render: this.options.render,
            combobox: this,
          });
          this.#listEl().append(currentGroup);
          currentGroupName = item.group;
        }
      } else {
        currentGroup = null;
        currentGroupName = null;
      }

      const option = createOptionRow({
        item,
        index,
        id: this.id,
        query: this.#query,
        render: this.options.render,
        combobox: this,
      });
      (currentGroup || this.#listEl()).append(option);
    }

    if (!this.#filteredItems.length) {
      if (this.#canCreate(this.#inputEl().value, this.#inputEl())) {
        this.#listEl().append(
          createCreateRow({
            query: this.#inputEl().value.trim(),
            render: this.options.render,
            messages: this.options.messages,
            combobox: this,
            source: this.source,
            input: this.#inputEl(),
          }),
        );
      } else {
        const rendered = this.options.render.noResults?.(this.#query, { combobox: this });
        this.#listEl().append(createStatusRow({ content: rendered ?? this.options.messages.noResults }));
        this.#statusEl().textContent = this.options.messages.noResults ?? "";
      }
    }
  }

  #renderChips() {
    const chips = this.#chipsEl();
    if (!chips) return;
    chips.replaceChildren();
    const classes = this.options.chipClass.split(/\s+/).filter(Boolean);

    for (const option of this.#selectedOptionsInOrder()) {
      // An empty value is not a real selection unless allowEmptyOption is on;
      // the old-demo placeholder pattern (<option value="" selected disabled
      // hidden>) is never a chip.
      const placeholder = option.disabled && option.hidden;
      if (!option.value && (!this.options.allowEmptyOption || placeholder)) continue;

      const item = optionToItem(option);
      const chip = createChip({
        item,
        option,
        classes,
        removable: !isOptionDisabled(option) && !this.#isLocked(),
        render: this.options.render,
        messages: this.options.messages,
        combobox: this,
        source: this.source,
        input: this.#inputEl(),
      });
      // data-value is inspection-only; the option link is authoritative.
      this.#chipOptions.set(chip, option);
      chips.append(chip);
    }
  }

  #selectedOptionsInOrder() {
    const selected = Array.from(this.#selectSource().selectedOptions);
    // The native fallback has no ordering model (no chips, no formdata
    // rewrite): it reports exactly what the select submits.
    if (this.options.selectionOrder !== "selected" || this.mode !== "enhanced") return selected;

    // Reconcile the remembered order against the actual selection. Options no
    // longer selected are dropped; options selected by external DOM mutations
    // and absent from the remembered order are appended in native order. Set
    // membership is object identity, so duplicate values stay distinct.
    return reconcileSelected(selected, this.#selectionOrder);
  }

  /**
   * @param {HTMLOptionElement} option
   */
  #rememberSelection(option) {
    if (!this.#selectionOrder.includes(option)) this.#selectionOrder.push(option);
  }

  /**
   * Reconcile the remembered order after a catalogue replacement: only
   * preserved (still selected) nodes keep their remembered position, then any
   * selected node unknown to the order joins in native catalogue order.
   * @param {Set<HTMLOptionElement>} preserved
   */
  #reconcileSelectionOrder(preserved) {
    // Both passes are Set-backed: reconciling a large selection must not turn
    // a catalogue replacement into an `includes()` scan per selected option.
    const kept = new Set();
    const order = [];
    for (const option of this.#selectionOrder) {
      if (!preserved.has(option)) continue;
      order.push(option);
      kept.add(option);
    }
    for (const option of this.#selectSource().selectedOptions) {
      if (kept.has(option)) continue;
      order.push(option);
      kept.add(option);
    }
    this.#selectionOrder = order;
  }

  /**
   * @param {HTMLOptionElement} option
   */
  #forgetSelection(option) {
    const index = this.#selectionOrder.indexOf(option);
    if (index >= 0) this.#selectionOrder.splice(index, 1);
  }

  /**
   * Keyboard interaction on a focused chip.
   * @param {KeyboardEvent} event
   * @param {import("./helpers.js").ComboboxItem} item
   */
  #onChipKeyDown(event, item) {
    const chips = /** @type {HTMLElement[]} */ (
      Array.from(this.#chipsEl()?.querySelectorAll(".cb-chip") || [])
    );
    const current =
      event.target instanceof HTMLElement
        ? /** @type {HTMLElement | null} */ (event.target.closest(".cb-chip"))
        : null;
    const index = current ? chips.indexOf(current) : -1;

    // Ordered-mode keyboard reorder: Alt+Arrow/Home/End reorders a focused chip
    // without changing navigation keys. The gesture is consumed only when a real
    // move is possible; otherwise it falls through untouched (mirroring the
    // tabSelect "preventDefault only when a commit is possible" rule).
    if (event.altKey && index >= 0 && this.options.selectionOrder === "selected" && !this.#isLocked()) {
      const target =
        event.key === "ArrowLeft"
          ? index - 1
          : event.key === "ArrowRight"
            ? index + 1
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? chips.length - 1
                : index;
      if (target !== index && target >= 0 && target < chips.length) {
        event.preventDefault();
        this.#reorderChip(item, target);
        return;
      }
    }

    if (
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      event.preventDefault();
      let next = index;
      if (event.key === "ArrowLeft") next = Math.max(0, index - 1);
      if (event.key === "ArrowRight") next = index + 1;
      if (event.key === "Home") next = 0;
      if (event.key === "End") next = chips.length - 1;
      if (next >= chips.length) this.#inputEl().focus();
      else chips[next]?.focus();
      return;
    }

    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      if (this.#isLocked()) return;
      if (!this.remove(item.option ?? item.value)) return;
      queueMicrotask(() => {
        const remaining = /** @type {HTMLElement[]} */ (
          Array.from(this.#chipsEl()?.querySelectorAll(".cb-chip") || [])
        );
        remaining[Math.min(index, remaining.length - 1)]?.focus();
        if (!remaining.length) this.#focusInputWithoutReopen();
      });
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      this.#inputEl().focus();
    }
  }

  /** Move a focused chip to an absolute position, keep it focused and announce. */
  /**
   * @param {import("./helpers.js").ComboboxItem} item
   * @param {number} target
   */
  #reorderChip(item, target) {
    const identity = item.option ?? item.value;
    if (!this.move(identity, target)) return;
    const chips = /** @type {HTMLElement[]} */ (
      Array.from(this.#chipsEl()?.querySelectorAll(".cb-chip") || [])
    );
    const chip = item.option
      ? chips.find((candidate) => this.#chipOptions.get(candidate) === item.option)
      : chips.find((candidate) => candidate.dataset.value === item.value);
    chip?.focus();
    this.#statusEl().textContent =
      this.options.messages.position?.(
        item.label,
        chips.indexOf(/** @type {HTMLElement} */ (chip)) + 1,
        chips.length,
        { combobox: this, source: this.source, input: this.#inputEl() },
      ) ?? "";
  }

  /* ---------------------------------------------------------------------- */
  /* Selection / creation                                                   */
  /* ---------------------------------------------------------------------- */

  /**
   * @param {number} delta
   */
  #moveActive(delta) {
    const visible = this.visibleItems;
    if (!visible.length) return;

    let next = this.#activeIndex < 0 ? (delta > 0 ? -1 : 0) : this.#activeIndex;
    for (let checked = 0; checked < visible.length; checked++) {
      next = (next + delta + visible.length) % visible.length;
      if (!visible[next].disabled) {
        this.#setActive(next);
        return;
      }
    }
  }

  /** Nearest selectable row at/after (`direction > 0`) or at/before an index, or -1. */
  /**
   * @param {number} from
   * @param {number} direction
   * @returns {number}
   */
  #nearestSelectable(from, direction) {
    const visible = this.visibleItems;
    const len = visible.length;
    if (!len) return -1;
    from = Math.max(0, Math.min(from, len - 1));
    for (let i = from; i >= 0 && i < len; i += direction) {
      if (!visible[i]?.disabled) return i;
    }
    if (direction > 0) {
      for (let i = from - 1; i >= 0; i--) if (!visible[i]?.disabled) return i;
    } else {
      for (let i = from + 1; i < len; i++) if (!visible[i]?.disabled) return i;
    }
    return -1;
  }

  /** Rendered page height in selectable rows, used by PageUp/PageDown. */
  #pageSize() {
    const first = this.#listEl().querySelector(".cb-option");
    if (!first) return 1;
    const row = /** @type {HTMLElement} */ (first).offsetHeight || 48;
    const view = this.#popoverEl().clientHeight || 0;
    return Math.max(1, Math.floor(view / row));
  }

  /**
   * @param {number} index
   */
  #setActive(index) {
    const visible = this.visibleItems;
    if (index >= visible.length) index = -1;
    this.#activeIndex = index;

    const previous = this.#listEl().querySelector(".cb-option[data-active]");
    const next = index >= 0 ? this.#listEl().querySelector(`.cb-option[data-index="${index}"]`) : null;
    if (previous !== next) {
      previous?.removeAttribute("data-active");
      next?.setAttribute("data-active", "");
      next?.scrollIntoView({ block: "nearest" });
    }
    if (next) this.#inputEl().setAttribute("aria-activedescendant", next.id);
    else this.#inputEl().removeAttribute("aria-activedescendant");
  }

  /**
   * Keep the manipulated row active across a toggleSelected-mode re-render:
   * the exact `<option>` identity first (a sort on `selected` or fresh
   * results may have moved it), then the same/nearest selectable index, then
   * nothing when the list is empty. Scroll is restored after setActive's
   * scrollIntoView. No-op when the picker closed meanwhile or the instance
   * was disposed/rebuilt. A null option (transient result without a native
   * option yet) has no stable identity and falls straight to the spatial
   * fallback.
   * @param {{ option: HTMLOptionElement | null, index: number, scrollTop: number }} snapshot
   */
  #restorePosition({ option, index, scrollTop }) {
    if (instances.get(this.source) !== this || !this.isOpen()) return;
    if (option) {
      const at = this.visibleItems.findIndex((item) => item.option === option);
      if (at >= 0) {
        this.#setActive(at);
        this.#listEl().scrollTop = scrollTop;
        return;
      }
    }
    if (index >= 0 && this.visibleItems.length) {
      const last = this.visibleItems.length - 1;
      this.#setActive(this.#nearestSelectable(Math.max(0, Math.min(index, last)), 1));
    }
    this.#listEl().scrollTop = scrollTop;
  }

  /**
   * Snapshot the navigation state a toggleSelected restore needs for one
   * manipulated row: its exact `<option>` identity when it has one, its
   * current index as a fallback, and the list scroll.
   * @param {import("./helpers.js").ComboboxItem} item
   * @returns {{ option: HTMLOptionElement | null, index: number, scrollTop: number }}
   */
  #positionSnapshot(item) {
    const option = item?.option instanceof HTMLOptionElement ? item.option : null;
    const at = option ? this.visibleItems.findIndex((entry) => entry.option === option) : -1;
    return { option, index: at >= 0 ? at : this.#activeIndex, scrollTop: this.#listEl().scrollTop };
  }

  /**
   * GitHub-topics style toggle for multiple selects: when `toggleSelected` is
   * on, an already-selected row stays visible and Enter/click deselects it
   * through the normal synchronous `remove()` path (`beforeremove`,
   * native `input`/`change`, picker stays open). The manipulated row keeps
   * the active state instead of falling back to the first row. Single
   * selects, disabled rows and programmatic `select()` never toggle.
   * @param {import("./helpers.js").ComboboxItem} item
   * @returns {boolean} True when the toggle path claimed the interaction.
   */
  #toggleSelected(item) {
    if (!this.isMultiple || !this.options.toggleSelected) return false;
    const option = item.option instanceof HTMLOptionElement ? item.option : this.#findOption(item.value);
    if (!option?.selected || isOptionDisabled(option) || this.#isLocked()) return false;
    const snapshot = this.#positionSnapshot(item);
    this.#removeOption(option, { finalize: () => this.#restorePosition(snapshot) });
    return true;
  }

  /**
   * @param {import("./helpers.js").ComboboxItem} item
   * @param {{ materialize?: boolean, keepQuery?: boolean, finalize?: () => void, leaving?: boolean, closeEpoch?: number, retirePendingLoad?: boolean }} [options] `keepQuery`
   *   is an intent argument for toggleSelected row activation (Enter/click/Tab
   *   on a visible row): the filter text is kept and the new state is
   *   reflected with refresh() instead of a new search. Never an instance
   *   flag. Programmatic select(), tokens and creation always clear.
   * @returns {SelectionCommit | false} The commit result, or false when the
   *   item was already selected / ineligible.
   */
  #selectItem(
    item,
    {
      materialize = true,
      keepQuery = false,
      finalize = undefined,
      leaving = false,
      closeEpoch = undefined,
      retirePendingLoad = false,
    } = {},
  ) {
    if (item.disabled) return false;

    let option = null;
    if (this.isSelect) {
      // Option identity is authoritative: an exact item.option always wins over
      // a value lookup, so the third `value="2"` row a user picks never
      // collapses into the first one. A plain value resolves to the first
      // selectable match (unselected in multiple mode); materialization only
      // creates a native option when the value is genuinely absent.
      option =
        item.option instanceof HTMLOptionElement ? item.option : this.#findSelectableOption(item.value);
      if (option && isOptionDisabled(option)) return false;
      // A provided node only counts as resolved when it already lives in this
      // select; a detached or foreign node goes through the materialize path
      // so addOption() inserts it for real.
      if (option && option.closest("select") !== this.#selectSource()) option = null;
      if (!option && !materialize) return false;

      const unchanged = option
        ? this.isMultiple
          ? option.selected
          : this.#selectSource().selectedOptions[0] === option
        : false;
      if (unchanged) {
        if (!this.isMultiple) this.hide();
        return false;
      }
      if (this.#isAtMaxItems()) return false;
      if (option) item = { ...item, option, selected: true };
    } else if (this.source.value === item.value) {
      this.hide();
      return false;
    }

    return this.#commitItemSelection(option, item, {
      keepQuery,
      finalize,
      leaving,
      closeEpoch,
      retirePendingLoad,
    });
  }

  /**
   * Whether this instance still owns its source: registered and not disposed.
   * Revalidated after every `await` before any native commit, so a pending
   * create/load preparation that resolves after `dispose()` mutates nothing.
   * @returns {boolean}
   */
  #alive() {
    return instances.get(this.source) === this && !this.#abortController.signal.aborted;
  }

  /**
   * `readonly` has no native `<select>` meaning, but the engine reflects it
   * onto the interaction input and observes it on the source. It is honored as
   * a lock on user interaction (picker opening, chip removal, toggle): the
   * programmatic API (`select`/`remove`/`clear`) stays available, exactly as it
   * is for `disabled`.
   * @returns {boolean}
   */
  #isReadonly() {
    if (!this.isSelect) return /** @type {HTMLInputElement} */ (this.source).readOnly;
    return this.source.hasAttribute("readonly");
  }

  /**
   * User interaction lock: `readonly`, or natively disabled (`:disabled`
   * covers an ancestor `<fieldset disabled>`, unlike the `disabled` IDL).
   * The programmatic API is never locked.
   * @returns {boolean}
   */
  #isLocked() {
    return this.#isReadonly() || this.source.matches(":disabled");
  }

  /**
   * Snapshot the selection authority (the `#commitEpoch`) for one intent. The
   * returned predicate stays true only while the instance is alive, no form
   * reset is pending and nobody changed the selection meanwhile. The
   * operation-specific intent (typed text, token tolerance, its own commit)
   * stays at the call site: this helper mutualizes an invariant, it is not a
   * generic async-operation manager.
   * @returns {() => boolean}
   */
  #captureAuthority() {
    const commit = this.#commitEpoch;
    return () => this.#alive() && !this.#pendingResets && this.#commitEpoch === commit;
  }

  /**
   * Shared validation/commit step for selection and creation: synchronous
   * `combobox:beforeselect` gate, then native mutation, value events and UI.
   * Materialization happens only after `beforeselect` allowed the operation,
   * so cancellation has zero catalogue or value side effects. Creation routes
   * through here as well, so a `beforeselect` veto blocks the selection of a
   * freshly created option before it exists in the native catalogue.
   * @param {import("./helpers.js").ComboboxItem} item
   * @param {HTMLOptionElement | null} option Exact option to select, or null
   *   to materialize one after the gate (select-backed only)
   * @param {{ keepQuery?: boolean, finalize?: () => void, leaving?: boolean, closeEpoch?: number, retirePendingLoad?: boolean }} [options]
   * @returns {SelectionCommit}
   */
  #commitItemSelection(
    option,
    item,
    {
      keepQuery = false,
      finalize = undefined,
      leaving = false,
      closeEpoch = undefined,
      retirePendingLoad = false,
    } = {},
  ) {
    if (this.isSelect && option) item = { ...item, option, selected: true };
    // Commit preconditions are evaluated before the synchronous gate. A
    // disabled item cannot become a submittable value, including when it would
    // be materialized below. The gate is cancellation-only; mutating the
    // component from it is unsupported rather than something the engine
    // reconciles afterwards.
    if (item.disabled) return { committed: false, blockedBy: "ineligible", commitEpoch: this.#commitEpoch };
    if (
      this.isSelect &&
      option &&
      (option.closest("select") !== this.#selectSource() || isOptionDisabled(option))
    ) {
      return { committed: false, blockedBy: "ineligible", commitEpoch: this.#commitEpoch };
    }
    if (this.#isAtMaxItems()) {
      return { committed: false, blockedBy: "capped", commitEpoch: this.#commitEpoch };
    }
    const before = emit(
      this.source,
      "combobox:beforeselect",
      {
        combobox: this,
        item,
      },
      { cancelable: true },
    );
    if (before.defaultPrevented) {
      return { committed: false, blockedBy: "vetoed", commitEpoch: this.#commitEpoch };
    }
    // Disposal is a lifecycle transition, not a cancellable mutation.
    if (!this.#alive()) {
      return { committed: false, blockedBy: "disposed", commitEpoch: this.#commitEpoch };
    }

    // Every mutating branch below replaces this with the epoch returned by
    // #commit()/#dispatchNativeValueEvents(). Never re-read #commitEpoch after
    // the native events: a listener may already have started a newer commit.
    let commitEpoch = this.#commitEpoch;
    if (this.isSelect) {
      // A transient result becomes native state only after beforeselect has
      // allowed the operation. Cancellation therefore has zero catalogue or
      // value side effects, as a synchronous `before*` contract promises.
      if (!option) {
        // addOption() throws on an empty value without allowEmptyOption;
        // select() stays a boolean API and refuses instead.
        if (!item.value && !this.options.allowEmptyOption) {
          return { committed: false, blockedBy: "vetoed", commitEpoch };
        }
        option = this.#addOptionNode(item);
      }
      const selectOption = /** @type {HTMLOptionElement} */ (option);
      item = { ...item, option: selectOption, selected: true };
      if (this.mode === "fallback") {
        // The native fallback has no picker input to clear or refresh: the
        // gate above still ran, then only native state and value events.
        selectOption.selected = true;
        this.#rememberSelection(selectOption);
        commitEpoch = this.#commit(finalize);
      } else if (this.isMultiple) {
        // A toggleSelected row activation is a state change at constant
        // query: keep the filter text and reflect the new state with
        // refresh() instead of starting a new search (no beforefilter/filter
        // events, no load). Query change → search; state change → refresh.
        const snapshot = keepQuery ? this.#positionSnapshot(item) : null;
        const localSelectFilter = !leaving && !this.#closeOnSelect() && !snapshot && !this.#shouldLoad("");
        selectOption.selected = true;
        this.#rememberSelection(selectOption);
        if (!keepQuery) this.#inputEl().value = "";
        commitEpoch = this.#commit(
          () => {
            if (leaving) {
              if (snapshot) this.#restorePosition(snapshot);
            } else if (this.#closeOnSelect()) this.hide();
            else if (snapshot) {
              this.#restorePosition(snapshot);
            } else {
              const showAfterCommit = closeEpoch === undefined || closeEpoch === this.#closeEpoch;
              if (localSelectFilter) this.#projectLocalSelectFilter({ show: showAfterCommit });
              else this.search("", { show: showAfterCommit, reason: "select" });
            }
            finalize?.();
          },
          { deferFilter: localSelectFilter, retirePendingLoad },
        );
      } else {
        // Select the exact option rather than assigning source.value, so a
        // duplicate value keeps its own label and selectedIndex.
        selectOption.selected = true;
        this.#selectionOrder = [selectOption];
        this.#inputEl().value = item.label;
        commitEpoch = this.#commit(
          () => {
            if (this.#closeOnSelect()) this.hide();
            finalize?.();
          },
          { retirePendingLoad },
        );
      }
    } else {
      this.source.value = item.value;
      commitEpoch = this.#commit(
        () => {
          this.hide();
          finalize?.();
        },
        { retirePendingLoad },
      );
    }

    // Native input/change handlers run before combobox:select and may dispose
    // the instance or start a newer commit. The native commit already happened,
    // so the operation still reports success with its *own* epoch, but a dead
    // engine must not emit or touch its observer.
    if (!this.#alive()) return { committed: true, commitEpoch, option };
    emit(this.source, "combobox:select", { combobox: this, item });
    // A combobox:select handler may dispose synchronously too.
    if (!this.#alive()) return { committed: true, commitEpoch, option };
    return { committed: true, commitEpoch, option };
  }

  /**
   * The single creation pipeline shared by the enhanced picker, the native
   * fallback and tokenization. Resolution is contractual: an existing native
   * match always wins over materializing a new option.
   *
   *   eligibility (callers use `#mayConsume` for Enter/Tab/create row/blur)
   *   → ignore the intent when another creation is in flight
   *   → revalidate the intent
   *   → existing match (already selected: idempotent success; otherwise select)
   *   → canCreate → combobox:beforecreate → sync/async create
   *   → revalidate (alive, intent, maxItems, match appeared meanwhile)
   *   → combobox:beforeselect → materialize → native commit → events/UI cleanup
   *
   * An existing match that is already selected consumes the text without any
   * value event, and `maxItems` never turns that idempotent success into a
   * refusal. Tokenization is the one exception to the `create` gate: a token
   * may select any existing native match even when creation is disabled.
   * @param {string} label
   * @param {{ input?: HTMLInputElement, token?: boolean, fallback?: boolean, leaving?: boolean }} [options]
   * @returns {CreationOutcome | Promise<CreationOutcome | null> | null} A
   *   direct outcome for a fully local creation, otherwise its Promise.
   */
  #create(label, { input = this.#inputEl(), token = false, fallback = false, leaving = false } = {}) {
    const term = String(label ?? "").trim();
    if (!term) return null;

    // Captured before starting the single-flight creation operation. The
    // close epoch is not value authority: closing the picker never cancels
    // creation, but it must prevent a late asynchronous commit from reopening it.
    const isCurrent = this.#creationIntent(input);
    const closeEpoch = this.#closeEpoch;
    // Mutation-specific cleanup is committed with the mutation itself, before
    // its native notifications. The fallback has no picker projection to clear
    // its Add control; enhanced creation clears the consumed draft after the
    // single-select label projection (the historical creation contract).
    const finalize =
      fallback && !token
        ? () => {
            input.value = "";
            input.focus();
          }
        : !fallback && !token && this.isMultiple && leaving
          ? () => {
              input.value = "";
              this.hide();
            }
          : undefined;
    const createdFinalize =
      !fallback && !token
        ? () => {
            // Blur creation owns both the draft cleanup and the picker close in
            // `finalize`, so they are final before native notifications for
            // existing matches as well as brand-new options.
            if (this.isMultiple && leaving) return;
            input.value = "";
          }
        : undefined;

    const operation = () => {
      if (!isCurrent()) return null;

      const existing = this.#findCreateMatch(term);
      if (existing) {
        if (existing.disabled) return null;
        if (existing.option?.selected) {
          // Idempotent success: consume the text, mutate nothing, emit nothing.
          return {
            kind: "idempotent",
            option: existing.option,
            item: existing,
            commitEpoch: this.#commitEpoch,
          };
        }
        // Outside tokenization, creation stays the gate for selecting an
        // existing option (a disabled `create` and a `createFilter` refusal
        // both block it). A token may select any available native match.
        if (!token && !this.#canCreate(term, input)) return null;
        // #selectItem owns the full UI for a fresh selection and reports the
        // authority its commit produced.
        const selection = this.#selectItem(existing, {
          keepQuery: token,
          finalize,
          leaving,
          closeEpoch,
        });
        if (selection === false || !selection.committed) return null;
        return {
          kind: "selected",
          option: existing.option ?? null,
          item: existing,
          commitEpoch: selection.commitEpoch,
        };
      }

      if (!this.#canCreate(term, input)) return null;
      return this.#runCreation(term, input, {
        token,
        fallback,
        finalize,
        createdFinalize,
        leaving,
        intent: isCurrent,
        closeEpoch,
      });
    };

    const result = /** @type {CreationOutcome | Promise<CreationOutcome | null> | null} */ (
      this.#serializeCreation(operation)
    );
    const finish = (/** @type {CreationOutcome | null} */ outcome) => {
      if (!outcome) return null;
      if (outcome.kind === "idempotent") {
        // A token batch owns the original input until it computes its remainder:
        // an already-selected token is consumed without touching that draft.
        if (token) return outcome;
        // No native mutation and no creation notification: consume the draft and
        // reflect that state directly. This must not start a remote load.
        input.value = "";
        if (!leaving) {
          if (this.isMultiple) this.refresh();
          else this.hide();
        }
        return outcome;
      }
      if (outcome.kind === "created" && this.#alive()) {
        emit(this.source, "combobox:create", { combobox: this, item: outcome.item });
      }
      return outcome;
    };
    return isThenable(result) ? result.then(finish) : finish(result);
  }

  /**
   * Capture the edit and the selection authority that requested a creation.
   * `#commitEpoch` covers every authority change (native value events,
   * programmatic selection, effective form reset), so a reset invalidates a
   * pending creation even when it restores the same selected options.
   * Asynchronous preparation may lock the interaction input; a programmatic
   * value change is still a newer intent and invalidates the pending operation.
   * @param {HTMLInputElement} input
   * @returns {() => boolean}
   */
  #creationIntent(input) {
    const edit = this.#editEpoch;
    const value = input.value;
    const selected = this.isSelect ? Array.from(this.#selectSource().selectedOptions) : [];
    const stillCurrent = this.#captureAuthority();
    return () => {
      if (this.#isLocked() || !stillCurrent()) return false;
      if (this.#editEpoch !== edit || input.value !== value) return false;
      const current = this.isSelect ? Array.from(this.#selectSource().selectedOptions) : [];
      return (
        current.length === selected.length && current.every((option, index) => option === selected[index])
      );
    };
  }

  /**
   * Temporarily make an interaction input readonly. This prevents concurrent
   * typing while remote creation preparation is in flight; programmatic writes
   * remain possible and are treated as intent invalidation. One creation runs
   * at a time, so no nested lock count is needed.
   * @param {HTMLInputElement} input
   * @returns {() => void}
   */
  #lockInteractionInput(input) {
    input.readOnly = true;
    return () => {
      // dispose() already restored the authored input state; an async
      // continuation must not write to an element the engine no longer owns.
      if (this.#alive()) input.readOnly = this.#isReadonly();
    };
  }

  /**
   * Run at most one creation operation per instance. A repeated
   * Enter/Tab/blur/Add while a creation is pending is ignored instead of
   * queueing a suspended mutation behind unrelated async business work.
   * A fully local operation finishes synchronously and never locks the input;
   * only an actual Promise locks it while remote preparation is pending.
   * Intentional catalogue duplicates are untouched.
   * @template T
   * @param {() => T | Promise<T>} operation
   * @returns {T | Promise<T | null> | null} Null when the operation was not started.
   */
  #serializeCreation(operation) {
    if (this.#creationActive || !this.#alive()) return null;
    this.#creationActive = true;
    /** @type {T | Promise<T>} */
    let result;
    try {
      result = operation();
    } catch (error) {
      this.#creationActive = false;
      throw error;
    }
    if (!isThenable(result)) {
      this.#creationActive = false;
      return result;
    }
    return result.then(
      (value) => {
        this.#creationActive = false;
        return value;
      },
      (error) => {
        this.#creationActive = false;
        throw error;
      },
    );
  }

  /**
   * Create preparation, run once the caller resolved the match and allowed
   * creation. Preparation is synchronous until an actual Promise appears: a
   * local create result never suspends the mutation, while a Promise is remote
   * preparation followed by the same synchronous commit. Materialization goes
   * through `addOption` so group/disabled/`allowEmptyOption` rules are
   * identical on every path.
   * @param {string} label
   * @param {HTMLInputElement} input
   * @param {{ fallback?: boolean, token?: boolean, finalize?: () => void, createdFinalize?: () => void, leaving?: boolean, intent: () => boolean, closeEpoch?: number }} options
   * @returns {CreationOutcome | Promise<CreationOutcome | null> | null}
   */
  #runCreation(
    label,
    input,
    {
      fallback = false,
      token = false,
      finalize = undefined,
      createdFinalize = undefined,
      leaving = false,
      intent,
      closeEpoch = undefined,
    },
  ) {
    /** @type {(() => void) | null} */
    let unlockInput = null;
    const lockInput = () => {
      // A callback may dispose the instance before returning its Promise. A
      // dead engine must not relock the input that dispose() just restored.
      if (unlockInput || !this.#alive()) return;
      unlockInput = this.#lockInteractionInput(input);
    };
    const releaseInput = () => {
      const unlock = unlockInput;
      unlockInput = null;
      unlock?.();
    };
    const finishCreated = (/** @type {any} */ result) => {
      // Preparation ends before validation and the synchronous native commit:
      // native input/change listeners never observe the preparation lock.
      releaseInput();
      return this.#finishCreatedResult(label, result, intent, {
        token,
        finalize,
        createdFinalize,
        leaving,
        closeEpoch,
      });
    };
    const fail = (/** @type {any} */ error) => {
      releaseInput();
      return this.#creationError(label, error);
    };

    if (!intent()) return null;
    const before = emit(
      this.source,
      "combobox:beforecreate",
      {
        combobox: this,
        label,
      },
      { cancelable: true },
    );
    if (before.defaultPrevented || !this.#alive()) return null;

    /** @type {any} */
    let result;
    if (typeof this.options.create !== "function") {
      result = { value: label, label };
    } else {
      try {
        result = this.options.create(label, {
          signal: this.#abortController.signal,
          combobox: this,
          source: this.source,
          input,
          ...(fallback ? { fallback: true } : {}),
        });
      } catch (error) {
        return fail(error);
      }
    }
    if (!isThenable(result)) return finishCreated(result);

    lockInput();

    // Only remote preparation paints a loading row. A synchronous callback
    // result is already final and must not produce an invisible flicker.
    this.#creating = true;
    if (!fallback) this.#renderList();
    const settle = () => {
      // Clear the busy projection before validation/commit so the commit owns
      // the final repaint. Only an operation that never commits repaints here.
      this.#creating = false;
    };
    const finishAsync = (/** @type {() => CreationOutcome | null} */ complete) => {
      settle();
      const outcome = complete();
      // A refusal, rejection or selection veto never reaches the mutation
      // commit, so clear the loading row without opening or refocusing anything.
      if (!outcome && !fallback && this.#alive()) this.#applyFilter(this.#query);
      return outcome;
    };
    return result.then(
      (created) => finishAsync(() => finishCreated(created)),
      (error) => finishAsync(() => fail(error)),
    );
  }

  /** @param {string} label @param {any} error @returns {null} */
  #creationError(label, error) {
    // A destroyed instance emits nothing: the operation is already void.
    if (error?.name !== "AbortError" && this.#alive())
      emit(this.source, "combobox:createerror", { combobox: this, label, error });
    return null;
  }

  /**
   * Normalize the create callback result and commit it when preparation is done.
   * @param {string} label
   * @param {any} result
   * @param {() => boolean} isCurrent
   * @param {{ token?: boolean, finalize?: () => void, createdFinalize?: () => void, leaving?: boolean, closeEpoch?: number }} options
   * @returns {CreationOutcome | null}
   */
  #finishCreatedResult(
    label,
    result,
    isCurrent,
    {
      token = false,
      finalize = undefined,
      createdFinalize = undefined,
      leaving = false,
      closeEpoch = undefined,
    },
  ) {
    if (!result) return null;
    /** @type {import("./helpers.js").ComboboxItem} */
    let created;
    try {
      created = /** @type {import("./helpers.js").ComboboxItem} */ (
        toItem(result === true ? { value: label, label } : result, this.#fields())
      );
    } catch (error) {
      return this.#creationError(label, error);
    }

    // Revalidate after remote preparation: a concurrent batch may have filled
    // maxItems, and the instance may have been disposed meanwhile. In a fully
    // local operation this is the same synchronous intent check.
    if (!this.#alive()) return null;
    if (!isCurrent()) return null;
    // The term may have appeared natively during the awaits (external
    // addOption/sync): select that option instead of materializing a twin.
    const appeared = this.#findCreateMatch(label);
    if (appeared?.option) {
      const { option } = appeared;
      if (isOptionDisabled(option)) return null;
      let commitEpoch = this.#commitEpoch;
      if (!option.selected) {
        const selection = this.#commitItemSelection(option, appeared, {
          keepQuery: token,
          finalize,
          closeEpoch,
        });
        if (!selection.committed) return null;
        commitEpoch = selection.commitEpoch;
      }
      return { kind: "selected", option, item: { ...appeared, option, selected: true }, commitEpoch };
    }
    if (this.#isAtMaxItems()) return null;

    // Validate without mutating. The shared selection commit materializes the
    // option only after `combobox:beforeselect` authorizes the operation, so a
    // vetoed creation has zero catalogue or value side effects by construction.
    try {
      created = this.#validateOptionItem(created);
    } catch (error) {
      emit(this.source, "combobox:createerror", { combobox: this, label, error });
      return null;
    }
    const selection = this.#commitItemSelection(null, created, {
      keepQuery: token,
      leaving,
      closeEpoch,
      finalize: () => {
        finalize?.();
        createdFinalize?.();
      },
    });
    if (!selection.committed) return null;
    // A native change handler may have disposed the instance. The native
    // commit stands, but no creation event belongs to a dead engine.
    if (!this.#alive() || !selection.option) return null;
    const item = /** @type {import("./helpers.js").ComboboxItem & { option: HTMLOptionElement }} */ ({
      ...created,
      option: selection.option,
      selected: true,
    });
    return { kind: "created", option: selection.option, item, commitEpoch: selection.commitEpoch };
  }

  /**
   * @returns {boolean}
   */
  #closeOnSelect() {
    return this.options.closeOnSelect ?? !this.isMultiple;
  }

  /**
   * @returns {boolean}
   */
  #separatorsActive() {
    return this.isMultiple && Array.isArray(this.options.separators) && this.options.separators.length > 0;
  }

  /**
   * Resolve the input value into token entries. Honors the optional `tokenize`
   * seam: `tokenize(value, ctx) => { tokens: string[], rest?: string }`.
   * `tokens` are complete tokens to consume; `rest` is the trailing
   * incomplete text that must keep living in the input (defaults to `""`).
   * @param {string} value
   * @param {boolean} [final]
   * @returns {{ entries: Array<{ text: string, sep: string }>, rest: string }}
   */
  #resolveTokens(value, final = false) {
    const custom = this.options.tokenize;
    if (typeof custom === "function") {
      const result = custom(value, { combobox: this, source: this.source, input: this.#inputEl() });
      const tokens = result && Array.isArray(result.tokens) ? result.tokens : [];
      const entries = tokens.map((text) => ({ text: String(text), sep: "" }));
      return { entries, rest: String(result?.rest ?? "") };
    }

    const { done, rest } = this.#splitTokens(value);
    const entries = final && rest.trim() ? [...done, { text: rest.trim(), sep: "" }] : done;
    return { entries, rest: final ? "" : rest };
  }

  /** Resolve a token batch only when Enter/Tab can synchronously claim it. */
  #resolveTokenCommit() {
    const resolved = this.#resolveTokens(this.#inputEl().value, true);
    const { entries } = resolved;
    const term = entries.map((entry) => entry.text.trim()).find(Boolean);
    if (!term) return null;
    const existing = this.#findCreateMatch(term);
    const canCommit =
      existing !== null && !existing.disabled
        ? existing.option?.selected === true || !this.#isAtMaxItems()
        : this.#canCreate(term, this.#inputEl());
    return canCommit ? resolved : null;
  }

  /**
   * Consume completed tokens sequentially. Never Promise.all a batch: each
   * token runs existing -> create -> select in order, re-evaluating maxItems
   * between tokens. Fully local tokens commit in one synchronous loop; only an
   * actual async preparation suspends the batch and locks the input. On
   * refusal/error/maxItems the unprocessed remainder stays in the input; a
   * trailing incomplete token stays too.
   * @param {string} value
   * @param {{ final?: boolean, resolved?: { entries: Array<{ text: string, sep: string }>, rest: string }, leaving?: boolean }} [options]
   * @returns {{ consumed: boolean, rest: string } | Promise<{ consumed: boolean, rest: string } | null> | null}
   */
  #processTokens(value, { final = false, resolved = undefined, leaving = false } = {}) {
    if (!this.#separatorsActive() || this.#tokenBatchActive) return null;

    const input = this.#inputEl();
    this.#tokenBatchActive = true;
    const finish = (/** @type {{ consumed: boolean, rest: string } | null} */ result) => {
      this.#tokenBatchActive = false;
      return result;
    };
    /** @type {{ entries: Array<{ text: string, sep: string }>, rest: string }} */
    let tokens;
    try {
      tokens = resolved ?? this.#resolveTokens(value, final);
    } catch (error) {
      finish(null);
      throw error;
    }
    const { entries, rest } = tokens;
    if (!entries.length) return finish({ consumed: false, rest });

    const remainder = (/** @type {number} */ consumedLength) =>
      typeof this.options.tokenize === "function" ? value : value.slice(consumedLength);
    let index = 0;
    let consumedLength = 0;
    let batchCommitEpoch = this.#commitEpoch;
    const batchEditEpoch = this.#editEpoch;
    const batchInputValue = input.value;
    // A batch may suspend between two tokens. The authority captured when the
    // next token starts cannot be the batch authority: it would adopt an
    // intervening clear, selection or input write as its new baseline. Only
    // commits produced by the batch itself advance batchCommitEpoch.
    const batchIsCurrent = () =>
      this.#alive() &&
      !this.#pendingResets &&
      this.#commitEpoch === batchCommitEpoch &&
      this.#editEpoch === batchEditEpoch &&
      input.value === batchInputValue;

    const applyEntry = (/** @type {{ text: string, sep: string }} */ entry) => {
      if (!batchIsCurrent()) return { stop: true, result: null };
      const isCurrent = this.#creationIntent(input);
      const applied = this.#applyToken(entry.text, { leaving });
      const after = (/** @type {{ outcome: CreationOutcome | null } | null} */ resolution) => {
        if (!resolution) {
          // A refused token keeps its text only while the batch still owns the
          // input. A newer public mutation invalidates the whole stale batch.
          if (!batchIsCurrent() || !isCurrent()) return { stop: true, result: null };
          return { stop: true, result: { consumed: false, rest: remainder(consumedLength) } };
        }
        // The token reports exactly the commit it produced. A newer commit
        // after its notifications ends the batch instead of being absorbed as
        // part of the original paste intent. Empty/idempotent tokens produce
        // no commit, so the unchanged batch epoch must still be authoritative.
        if (resolution.outcome) {
          if (this.#commitEpoch !== resolution.outcome.commitEpoch) return { stop: true, result: null };
          batchCommitEpoch = resolution.outcome.commitEpoch;
        } else if (!batchIsCurrent()) {
          return { stop: true, result: null };
        }
        consumedLength += entry.text.length + entry.sep.length;
        index++;
        return { stop: false, result: null };
      };
      return isThenable(applied) ? applied.then(after) : after(applied);
    };

    /** @type {() => any} */
    const run = () => {
      try {
        while (index < entries.length) {
          const step = applyEntry(entries[index]);
          if (isThenable(step)) {
            return step.then(
              (resolution) => (resolution.stop ? finish(resolution.result) : run()),
              (error) => {
                finish(null);
                throw error;
              },
            );
          }
          if (step.stop) return finish(step.result);
        }
        return finish({ consumed: true, rest });
      } catch (error) {
        finish(null);
        throw error;
      }
    };

    return run();
  }

  /**
   * Report an unexpected tokenizer/batch failure without turning the input
   * handler into an unhandled rejection. Creation failures keep their
   * dedicated `createerror` event.
   * @param {string} value
   * @param {{ final?: boolean, resolved?: { entries: Array<{ text: string, sep: string }>, rest: string }, leaving?: boolean }} [options]
   * @returns {{ consumed: boolean, rest: string } | Promise<{ consumed: boolean, rest: string } | null> | null}
   */
  #tryProcessTokens(value, options = {}) {
    const failure = (/** @type {any} */ error) => {
      if (this.#alive()) emit(this.source, "combobox:tokenerror", { combobox: this, error });
      return null;
    };
    try {
      const result = this.#processTokens(value, options);
      return isThenable(result) ? result.catch(failure) : result;
    } catch (error) {
      return failure(error);
    }
  }

  /**
   * Apply one token through the shared creation pipeline. A refused selection
   * is not consumed: the token text stays in the input. An already-selected
   * option is a no-op success and is consumed.
   * @param {string | null | undefined} text
   * @param {{ leaving?: boolean }} [options]
   * @returns {{ outcome: CreationOutcome | null } | Promise<{ outcome: CreationOutcome | null } | null> | null}
   */
  #applyToken(text, { leaving = false } = {}) {
    const term = String(text ?? "").trim();
    if (!term) return { outcome: null };
    const outcome = this.#create(term, { input: this.#inputEl(), token: true, leaving });
    const applied = (/** @type {CreationOutcome | null} */ resolution) =>
      resolution ? { outcome: resolution } : null;
    return isThenable(outcome) ? outcome.then(applied) : applied(outcome);
  }

  #handleTokenInput() {
    // Only an actual async batch locks the input. Programmatic writes still
    // invalidate through the edit epoch.
    const value = this.#inputEl().value;
    const edit = this.#editEpoch;
    const closeEpoch = this.#closeEpoch;
    const result = this.#tryProcessTokens(value);
    const complete = (/** @type {{ consumed: boolean, rest: string } | null} */ batch) => {
      if (!this.#alive() || edit !== this.#editEpoch || this.#isLocked()) return;
      // Successful token commits keep the original text while the batch runs.
      // Any different value is therefore a newer public mutation and owns the input.
      if (this.#inputEl().value !== value) return;
      if (batch) this.#inputEl().value = batch.rest;
      this.search(this.#inputEl().value, { show: closeEpoch === this.#closeEpoch, reason: "input" });
    };
    return isThenable(result) ? result.then(complete) : complete(result);
  }

  /** @param {{ entries: Array<{ text: string, sep: string }>, rest: string }} resolved */
  #commitEnterTokens(resolved) {
    const value = this.#inputEl().value;
    const edit = this.#editEpoch;
    const closeEpoch = this.#closeEpoch;
    const result = this.#tryProcessTokens(value, { final: true, resolved });
    const complete = (/** @type {{ consumed: boolean, rest: string } | null} */ batch) => {
      if (!this.#alive() || edit !== this.#editEpoch || this.#isLocked()) return;
      if (this.#inputEl().value !== value) return;
      if (batch) {
        this.#inputEl().value = batch.rest;
        this.search(batch.rest, { show: closeEpoch === this.#closeEpoch, reason: "create" });
      }
    };
    return isThenable(result) ? result.then(complete) : complete(result);
  }

  /**
   * Bump the commit authority and dispatch the native value events. The
   * returned epoch is the one *this* call produced: a listener may start a
   * newer commit synchronously, and the caller must not claim it.
   * @returns {number}
   */
  #dispatchNativeValueEvents() {
    const commitEpoch = ++this.#commitEpoch;
    // The events must stay trustworthy for native form listeners, so suppress
    // only our own reentrant handling of them (see #suppressInputEvent). A
    // nested dispatch restores the previous flag instead of clearing it, so the
    // outer synthetic event stays suppressed for its whole span.
    const previousSuppress = this.#suppressInputEvent;
    const inputEvent = new Event("input", { bubbles: true });
    const changeEvent = new Event("change", { bubbles: true });
    this.#suppressInputEvent = true;
    this.#sourceChangeEvents.add(changeEvent);
    try {
      this.source.dispatchEvent(inputEvent);
      this.source.dispatchEvent(changeEvent);
    } finally {
      this.#suppressInputEvent = previousSuppress;
      this.#sourceChangeEvents.delete(changeEvent);
    }
    return commitEpoch;
  }

  /**
   * @returns {number} The commit epoch produced by this native mutation.
   */
  /**
   * @param {() => void} [finalize] Operation-specific picker/query work. It
   *   runs after the value projection and before the native notifications, so
   *   nothing belonging to the mutation is still pending when listeners run.
   * @param {{ deferFilter?: boolean, retirePendingLoad?: boolean }} [options]
   *   `deferFilter` is true when the finalizer owns the single result-list
   *   projection for this commit. `retirePendingLoad` marks a direct selection
   *   as newer than a remote response still in flight.
   * @returns {number} The commit epoch produced by this native mutation.
   */
  #commit(finalize = undefined, { deferFilter = false, retirePendingLoad = false } = {}) {
    this.source.removeAttribute("aria-invalid");
    this.#inputEl()?.removeAttribute("aria-invalid");
    // A direct selection is newer than a remote response still in flight,
    // including one waiting for its debounce. Creation deliberately stays
    // independent of that load; removal and clearing do not opt in here.
    const session = this.#resultSession;
    const pendingRemote = session?.controller && (session.loading || (!session.items && !session.error));
    if (retirePendingLoad && pendingRemote) {
      ++this.#searchEpoch;
      this.#deactivateRemoteMetadata();
    }
    // The generated UI is a projection of the native commit, not an independent
    // value copy. Bring it up to date before any value notification observers
    // run; interaction-specific opening/closing remains the caller's job.
    this.#projectValue({ deferFilter });
    finalize?.();
    return this.#dispatchNativeValueEvents();
  }

  /* ---------------------------------------------------------------------- */
  /* Public state                                                           */
  /* ---------------------------------------------------------------------- */

  /**
   * Add a catalogue option to the select. This operation owns the catalogue
   * only; use `select()` for an authorized live-selection mutation.
   * @param {*} rawItem
   * @returns {HTMLOptionElement}
   */
  addOption(rawItem) {
    if (!this.isSelect) throw new TypeError("addOption() is only available for select-backed comboboxes");
    const selectionBefore = Array.from(this.#selectSource().selectedOptions);
    const option = this.#addOptionNode(rawItem);
    const selectionAfter = Array.from(this.#selectSource().selectedOptions);
    // The browser remains an authority too: appending the first option to an
    // empty single select implicitly selects it. Project that native transition
    // even though the API call itself only changed the catalogue.
    const selectionChanged =
      selectionBefore.length !== selectionAfter.length ||
      selectionBefore.some((selected, index) => selected !== selectionAfter[index]);
    // A catalogue-only addition must not overwrite the transient typed query.
    // A browser-selected option is native value state and uses the full projection.
    if (selectionChanged) this.refresh();
    else if (this.mode === "enhanced") this.#applyFilter(this.#query);
    return option;
  }

  /**
   * @param {*} rawItem
   * @returns {HTMLOptionElement}
   */
  #addOptionNode(rawItem) {
    if (!this.isSelect) throw new TypeError("addOption() is only available for select-backed comboboxes");
    const item = this.#validateOptionItem(rawItem);
    return appendCatalogOption(this, item);
  }

  /**
   * Validate a canonical catalogue item without mutating the select.
   * @param {*} rawItem
   * @returns {import("./helpers.js").ComboboxItem}
   */
  #validateOptionItem(rawItem) {
    const item = toItem(rawItem, this.#fields());
    if (!item) throw new TypeError("Option requires a value");
    // `""` is a legitimate value only when allowEmptyOption admits it; the
    // empty-placeholder convention stays the single-select default otherwise.
    if (item.value === "" && !this.options.allowEmptyOption) throw new TypeError("Option requires a value");
    return item;
  }

  /**
   * Select an item. Bare values resolve to existing catalogue entries (never
   * materialising new options); objects/options may materialise.
   * @param {string | number | import("./helpers.js").ComboboxItem | HTMLOptionElement} itemOrValue
   * @returns {boolean}
   */
  select(itemOrValue) {
    const isObject = typeof itemOrValue === "object" && itemOrValue !== null;

    // One selection pipeline for both modes: #selectItem -> #commitItemSelection
    // carries the maxItems cap, the disabled checks and the synchronous
    // beforeselect/select events; the fallback branch inside the commit keeps
    // the native-only tail (no picker input to clear or refresh).
    if (isObject) {
      const item = toItem(itemOrValue, this.#fields());
      if (!item) return false;
      // An exact <option> passed to select() keeps its identity, so a
      // duplicate value is never resolved back to the first occurrence.
      if (itemOrValue instanceof HTMLOptionElement) item.option = itemOrValue;
      const selection = this.#selectItem(item, { materialize: true, retirePendingLoad: true });
      return selection !== false && selection.committed;
    }

    // A bare string means "select an existing catalogue value": no implicit
    // creation, and each call resolves to the next selectable occurrence (see
    // #findSelectableOption), so select("2") x3 picks three distinct options.
    const value = String(itemOrValue);
    const foundRaw =
      this.#items().find((candidate) => candidate.value === value) ||
      this.#sourceItems().find((candidate) => candidate.value === value);
    const found = foundRaw ? /** @type {import("./helpers.js").ComboboxItem} */ (foundRaw) : null;
    if (!found) return false;
    const selection = this.#selectItem(
      { value: found.value, label: found.label },
      {
        materialize: false,
        retirePendingLoad: true,
      },
    );
    return selection !== false && selection.committed;
  }

  /**
   * Remove a selection synchronously. Applications that need confirmation own
   * that asynchronous workflow, then call this mutation once confirmed.
   * @param {string | HTMLOptionElement} valueOrOption
   * @returns {boolean}
   */
  remove(valueOrOption) {
    if (!this.isSelect || this.#pendingResets || !this.#alive()) return false;
    // An exact option is authoritative (the chip a user clicked); a bare value
    // resolves to the first selected occurrence in the current order.
    const option =
      valueOrOption instanceof HTMLOptionElement
        ? valueOrOption
        : this.#selectedOptionsInOrder().find((entry) => entry.value === String(valueOrOption));
    if (!option) return false;
    return this.#removeOption(option);
  }

  /**
   * Shared removal commit. Interaction-specific repair (for example restoring
   * the active row after toggleSelected) is finalized before the native value
   * notifications, never after them.
   * @param {HTMLOptionElement} option
   * @param {{ finalize?: () => void }} [options]
   * @returns {boolean}
   */
  #removeOption(option, { finalize = undefined } = {}) {
    if (this.#pendingResets || !this.#alive() || !this.#isRemovable(option)) return false;
    const item = optionToItem(option);
    const before = emit(this.source, "combobox:beforeremove", { combobox: this, item }, { cancelable: true });
    // The gate is cancellation-only; it is not a supported mutation point.
    if (before.defaultPrevented || !this.#alive() || !this.#isRemovable(option)) return false;
    option.selected = false;
    this.#forgetSelection(option);
    this.#commit(finalize);
    // A native change handler may dispose the instance. The native removal
    // already happened and the call reports success, but a dead engine emits
    // nothing.
    if (!this.#alive()) return true;
    emit(this.source, "combobox:remove", { combobox: this, item });
    return true;
  }

  /**
   * The option must belong to this select and be removable: an option in a
   * disabled optgroup is ineligible exactly like a natively disabled one, and a
   * node from another select is never ours to mutate.
   * @param {HTMLOptionElement} option
   * @returns {boolean}
   */
  #isRemovable(option) {
    return option.selected && option.closest("select") === this.#selectSource() && !isOptionDisabled(option);
  }

  /**
   * Clear the current value synchronously. Applications that need confirmation
   * own that asynchronous workflow, then call this mutation once confirmed.
   * @returns {boolean}
   */
  clear() {
    if (this.#pendingResets || !this.#alive()) return false;
    if (!this.isSelect) {
      if (!this.source.value) return false;
      const before = emit(this.source, "combobox:beforeclear", { combobox: this }, { cancelable: true });
      if (before.defaultPrevented || !this.#alive() || !this.source.value) return false;
      this.source.value = "";
      // The source is the interaction input: the central projection also
      // makes the emptied text the query before notifications.
      this.#commit();
      if (!this.#alive()) return true;
      emit(this.source, "combobox:clear", { combobox: this });
      return true;
    }

    const clearable = () =>
      Array.from(this.#selectSource().selectedOptions).filter((option) => !isOptionDisabled(option));
    if (!clearable().length) return false;
    const before = emit(this.source, "combobox:beforeclear", { combobox: this }, { cancelable: true });
    if (before.defaultPrevented || !this.#alive()) return false;
    const selected = clearable();
    if (!selected.length) return false;
    const beforeSelection = Array.from(this.#selectSource().selectedOptions);
    for (const option of selected) option.selected = false;
    const afterSelection = Array.from(this.#selectSource().selectedOptions);
    // A single select snaps back to its first option. When that is the option
    // already selected, clearing is a native no-op rather than a value mutation.
    if (
      beforeSelection.length === afterSelection.length &&
      beforeSelection.every((option, index) => option === afterSelection[index])
    )
      return false;
    this.#selectionOrder = this.#selectionOrder.filter((option) => option.selected);
    this.#commit();
    if (!this.#alive()) return true;
    emit(this.source, "combobox:clear", { combobox: this });
    return true;
  }

  /**
   * @returns {string[]}
   */
  getSelectedValues() {
    if (!this.isSelect) return [this.source.value].filter(Boolean);
    return this.#selectedOptionsInOrder().map((option) => option.value);
  }

  /**
   * @returns {import("./helpers.js").ComboboxItem[]}
   */
  getSelectedItems() {
    if (!this.isSelect)
      return [{ value: this.source.value, label: this.source.value }].filter((item) => item.value);
    return this.#selectedOptionsInOrder().map((option) => optionToItem(option));
  }

  /**
   * @param {string | HTMLOptionElement} itemOrValue
   * @param {number} index
   * @returns {boolean}
   */
  move(itemOrValue, index) {
    if (
      this.mode !== "enhanced" ||
      !this.isMultiple ||
      this.options.selectionOrder !== "selected" ||
      !this.#alive() ||
      this.#pendingResets
    )
      return false;
    // Work on the reconciled model, exactly what getSelectedValues() reports.
    this.#selectionOrder = this.#selectedOptionsInOrder();
    // An exact option moves that identity (duplicate values stay distinct); a
    // bare value moves the first selected occurrence in the ordered model.
    const option =
      itemOrValue instanceof HTMLOptionElement
        ? itemOrValue
        : this.#selectionOrder.find((entry) => entry.value === String(itemOrValue));
    if (!option?.selected || option.closest("select") !== this.#selectSource()) return false;

    const moved = moveValueInOrder(this.#selectionOrder, option, index);
    if (!moved) return false;
    const { order: nextOrder, from, to } = moved;

    const before = emit(
      this.source,
      "combobox:beforereorder",
      { combobox: this, value: option.value, from, to },
      { cancelable: true },
    );
    if (before.defaultPrevented || !this.#alive() || this.#pendingResets) return false;
    const valueChanged = nextOrder.some(
      (entry, position) => entry.value !== this.#selectionOrder[position]?.value,
    );
    this.#selectionOrder = nextOrder;
    this.#renderChips();
    if (valueChanged) this.#dispatchNativeValueEvents();
    // A native change handler may dispose the instance; the reordered order is
    // already committed, but a dead engine emits nothing.
    if (!this.#alive()) return true;
    emit(this.source, "combobox:reorder", {
      combobox: this,
      value: option.value,
      from,
      to,
      values: this.getSelectedValues(),
    });
    return true;
  }

  async loadMore() {
    const session = this.#resultSession;
    if (!this.#alive() || !session?.cursor || typeof this.options.load !== "function") return false;
    const cursor = session.cursor;
    const searchEpoch = this.#searchEpoch;
    const pending = this.#load(session.query, { cursor, append: true, debounce: false });
    const controller = session.controller;
    const loaded = await pending;
    if (
      !this.#alive() ||
      this.#pendingResets ||
      searchEpoch !== this.#searchEpoch ||
      this.#resultSession !== session ||
      session.controller !== controller
    )
      return false;
    // A failed or vetoed page still ends the loading projection; successful
    // pages additionally expose their appended rows through the same pass.
    this.#applyFilter(this.#query);
    return loaded;
  }

  refresh() {
    if (!this.#alive()) return this;
    if (this.mode !== "enhanced") {
      this.#syncFallbackDisabled();
      return this;
    }

    if (this.isSelect) {
      this.#copyAccessibleName(this.#inputEl());
      mirrorDisabled(this.#inputEl(), this.source.matches(":disabled"));
      this.#inputEl().readOnly = this.source.hasAttribute("readonly") || this.#creating;
      const remembered = new Set(this.#selectionOrder);
      for (const option of this.#selectSource().selectedOptions) {
        if (!remembered.has(option)) {
          this.#selectionOrder.push(option);
          remembered.add(option);
        }
      }
      if (this.source.required) this.#inputEl().setAttribute("aria-required", "true");
      else this.#inputEl().removeAttribute("aria-required");
    }

    this.#projectValue();
    return this;
  }

  /**
   * Project the authoritative native value into the generated UI. This is the
   * single value-projection path used by explicit refreshes and native commits;
   * it never mutates the source or emits an event.
   */
  #projectValue({ deferFilter = false } = {}) {
    if (this.mode !== "enhanced") return;
    if (this.isSelect) {
      if (this.isMultiple) this.#renderChips();
      else this.#syncSingleLabel();
    }

    // The applied filter and `query` never diverge (a single select always
    // reflects the full catalogue once its value changed).
    this.#query = this.isSelect && !this.isMultiple ? "" : this.#inputEl().value;
    if (!deferFilter) this.#applyFilter(this.#query);
  }

  #syncSingleLabel() {
    const selected = this.#selectSource().selectedOptions[0];
    this.#inputEl().value = selected?.value ? selected.label : "";
  }

  show() {
    if (this.mode !== "enhanced" || !this.#alive() || this.#pendingResets || this.isOpen()) return false;
    if (openCombobox && openCombobox !== this) {
      openCombobox.hide();
      if (openCombobox?.isOpen()) return false;
    }
    const before = emit(this.source, "combobox:beforeopen", { combobox: this }, { cancelable: true });
    if (before.defaultPrevented || !this.#alive() || this.#pendingResets) return false;

    // The picker freezes the coordinate model for this opening: style.position
    // and the coordinate space must agree and must not drift mid-opening. A
    /** @type {Picker} */ (this.#picker).open(
      this.options.coordinateSpace === "document" ? "document" : "viewport",
      this.#inputEl(),
    );
    // `toggle` events are task-queued, while callers may commit a value in the
    // same task. The aria state follows the authoritative open/close call.
    this.#inputEl().setAttribute("aria-expanded", "true");
    openCombobox = this;
    return true;
  }

  hide() {
    if (this.mode !== "enhanced" || !this.#alive()) return false;
    if (!this.isOpen()) {
      this.#closeEpoch++;
      return false;
    }
    const before = emit(this.source, "combobox:beforeclose", { combobox: this }, { cancelable: true });
    if (before.defaultPrevented) return false;
    this.#closeEpoch++;
    this.#picker?.close();
    this.#inputEl().setAttribute("aria-expanded", "false");
    if (openCombobox === this) openCombobox = null;
    return true;
  }

  isOpen() {
    return this.mode === "enhanced" && (this.#picker?.isOpen ?? false);
  }

  dispose() {
    if (this.#abortController.signal.aborted) return;
    if (instances.get(this.source) === this) instances.delete(this.source);
    this.#resultSession?.controller?.abort();
    this.#abortController.abort();

    if (this.mode === "fallback") {
      this.fallbackControl?.remove();
      return;
    }

    if (openCombobox === this) openCombobox = null;
    this.#picker?.dispose();

    // Cleanup only touches real source options. An init that failed before the
    // datalist resolved (input without a valid `list`) never produced mirror
    // state, and #sourceItems would crash on the null datalist.
    if (this.isSelect || this.datalist instanceof HTMLDataListElement) {
      const scope = this.isSelect
        ? Array.from(this.#selectSource().options)
        : Array.from(/** @type {HTMLDataListElement} */ (this.datalist).options);
      for (const option of scope) {
        const marker = this.#original.optionMarkers.get(option);
        if (!marker) continue;
        if (marker.filtered === null) option.removeAttribute("data-filtered");
        else option.setAttribute("data-filtered", marker.filtered);
      }
    }

    // <label> ids invented by #copyAccessibleName are stripped again unless the
    // application has since reused them.
    for (const { label, id } of this.#original.inventedLabels) {
      if (label.id === id) label.removeAttribute("id");
    }

    // Restore every attribute the engine touched on elements it does not own.
    if (this.isSelect) {
      this.control?.remove();
      this.source.classList.remove("cb-source-hidden");
      this.#original.sourceSnapshot?.restore();

      // A placeholder that was consumed by a previous dispose() has no parent.
      // Restoring must also work when the whole wrapper subtree is detached.
      if (this.#inputEl() && this.#original.filterInputPlaceholder?.parentNode) {
        this.#original.filterInputPlaceholder.replaceWith(this.#inputEl());
      }
      this.#inputEl()?.classList.remove("cb-input");
      this.#original.inputSnapshot?.restore();
    } else {
      this.source.classList.remove("cb-text-control");
      this.#original.inputSnapshot?.restore();
    }
  }
}

// TODO / platform migration notes:
// - When Open UI's native `search`, `beforefilter`, `:filtered`, and
//   `:active-option` primitives ship broadly, the matching state above can be
//   progressively delegated to the browser without changing the public API.
// - When filterable-select settles on a declarative input/select relationship,
//   #resolveFilterInput() is the adapter boundary to map to it.
// - If native customizable select multiple becomes interoperable, chips can
//   remain script-owned while the picker/listbox implementation shrinks.

export default Combobox;
