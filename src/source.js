/**
 * Native catalogue/source operations for the Combobox engine.
 *
 * Module-level functions that take the Combobox instance explicitly, so
 * `combobox.js` stays the orchestrator without exposing a private-method
 * surface. They touch only the instance's public state (source, isSelect,
 * isMultiple, options, datalist) and native DOM; anything that needs the
 * picker, selection model, observers or renderers stays on the class.
 *
 * These are DOM routines, not engine rules: no state lifecycle, events or
 * refresh decisions live here — the caller owns those.
 */

import { normalize } from "./helpers.js";

/**
 * Discriminate a source to a `<select>`, throwing when the invariant is
 * violated (an unchecked cast would silently lie to the checker).
 * @param {import("./combobox.js").Combobox} combobox
 * @returns {HTMLSelectElement}
 */
export function selectSourceOf(combobox) {
  if (!(combobox.source instanceof HTMLSelectElement)) {
    throw new TypeError("Expected a select-backed combobox");
  }
  return combobox.source;
}

/**
 * Whether a native option is ineligible: its own `disabled` flag or a
 * disabled parent `<optgroup>`. Single source of truth reused by catalogue
 * reads, value resolution and selection commits.
 * @param {HTMLOptionElement} option
 * @returns {boolean}
 */
export function isOptionDisabled(option) {
  return (
    option.disabled ||
    (option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.disabled : false)
  );
}

/**
 * Canonical conversion of one native `<option>`: the element is the identity,
 * `option.label` is the native display label (never `textContent`), and
 * `data-*` is application metadata exposed via `item.data` only.
 * @param {HTMLOptionElement} option
 * @returns {import("./helpers.js").ComboboxItem}
 */
export function optionToItem(option) {
  return {
    value: option.value,
    label: option.label,
    // An empty title carries no meaning and is not materialized.
    title: option.title || undefined,
    disabled: isOptionDisabled(option),
    selected: option.selected,
    group: option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.label : "",
    option,
    data: { ...option.dataset },
  };
}

/**
 * Copy an item's serializable payload onto a native `<option>`.
 * @param {HTMLOptionElement} option
 * @param {import("./helpers.js").ComboboxItem} item
 * @returns {HTMLOptionElement}
 */
function applyItemToOption(option, item) {
  option.disabled = Boolean(item.disabled);
  if (item.title) option.title = item.title;
  if (item.data) Object.assign(option.dataset, item.data);
  return option;
}

/**
 * One `<datalist>` entry as a canonical item. Selected state is the input's
 * current value, not a native option flag.
 * @param {HTMLOptionElement} option
 * @param {string} selectedValue
 * @returns {import("./helpers.js").ComboboxItem}
 */
function datalistToItem(option, selectedValue) {
  return {
    value: option.value,
    label: option.label || option.value,
    disabled: option.disabled,
    selected: selectedValue === option.value,
    group: "",
    option,
    data: { ...option.dataset },
  };
}

/**
 * One preserved (still selected) native option carried across a catalogue
 * replacement. `groupNode` keeps the authored `<optgroup>` identity when it
 * survives the rebuild; it is not part of the public item shape.
 * @typedef {import("./helpers.js").ComboboxItem & {
 *   groupNode: HTMLOptGroupElement | null
 * }} PreservedItem
 */

/**
 * Resolve (or create) the `<optgroup>` an option belongs to and keep it
 * attached to the select. A preserved authored group node is reused as-is;
 * otherwise a group is matched by label, then created.
 * @param {HTMLSelectElement} select
 * @param {string} label
 * @param {{ groupNode?: HTMLOptGroupElement | null, disabled?: boolean }} [options]
 * @returns {HTMLOptGroupElement}
 */
function groupFor(select, label, { groupNode = null, disabled = false } = {}) {
  if (groupNode) {
    if (groupNode.parentNode !== select) select.append(groupNode);
    return groupNode;
  }
  for (const child of select.children) {
    if (child instanceof HTMLOptGroupElement && child.label === label) return child;
  }
  const group = document.createElement("optgroup");
  group.label = label;
  if (disabled) group.disabled = true;
  select.append(group);
  return group;
}

/**
 * Append one option under its group (or directly to the select).
 * @param {HTMLSelectElement} select
 * @param {HTMLOptionElement} option
 * @param {string} groupLabel
 * @param {HTMLOptGroupElement | null} [groupNode]
 * @param {boolean} [disabled]
 */
function appendGrouped(select, option, groupLabel, groupNode = null, disabled = false) {
  if (!groupLabel) {
    select.append(option);
    return;
  }
  groupFor(select, groupLabel, { groupNode, disabled }).append(option);
}
/**
 * Read the native catalogue as canonical items: the select's
 * `<option>`/`<optgroup>` set, or the `<datalist>` for an
 * input-backed combobox. Empty values are dropped unless `allowEmptyOption`
 * admits them.
 * @param {import("./combobox.js").Combobox} combobox
 * @returns {import("./helpers.js").ComboboxItem[]}
 */
export function readSourceItems(combobox) {
  const { source, isSelect, options, datalist } = combobox;
  if (isSelect) {
    return Array.from(selectSourceOf(combobox).options)
      .filter((option) => option.value || options.allowEmptyOption)
      .map((option) => optionToItem(option));
  }

  if (!datalist) return [];
  return Array.from(datalist.options).map((option) => datalistToItem(option, source.value));
}

/**
 * Resolve a bare value to any native option, selected or not. Identity is the
 * element, never the string, so duplicates stay distinct.
 * @param {import("./combobox.js").Combobox} combobox
 * @param {*} value
 * @returns {HTMLOptionElement | null}
 */
export function findOptionByValue(combobox, value) {
  if (!combobox.isSelect) return null;
  const select = selectSourceOf(combobox);
  return Array.from(select.options).find((option) => option.value === String(value)) || null;
}

/**
 * Resolve a bare value to the option a fresh selection should land on: the
 * first non-disabled match, skipping already-selected options in multiple mode
 * (each native option is selected at most once; identical values on distinct
 * options are distinct choices). Single-select returns the first non-disabled
 * match regardless of the current selection.
 * @param {import("./combobox.js").Combobox} combobox
 * @param {*} value
 * @returns {HTMLOptionElement | null}
 */
export function findSelectableOption(combobox, value) {
  if (!combobox.isSelect) return null;
  const wanted = String(value);
  return (
    Array.from(selectSourceOf(combobox).options).find(
      (option) =>
        option.value === wanted &&
        !isOptionDisabled(option) &&
        (combobox.isMultiple && option.selected) === false,
    ) || null
  );
}

/**
 * Match a create/token term to an existing native option by normalized value
 * **or** label. Both the enhanced picker and the native fallback funnel
 * through here, so typing a label never materializes a duplicate option.
 * @param {import("./combobox.js").Combobox} combobox
 * @param {string} label
 * @returns {import("./helpers.js").ComboboxItem | null}
 */
export function findCreateMatch(combobox, label) {
  const lookup = normalize(label);
  let unavailable = null;
  for (const item of readSourceItems(combobox)) {
    if (normalize(item.value) !== lookup && normalize(item.label) !== lookup) continue;
    if (!item.disabled && !(combobox.isMultiple && item.selected)) return item;
    // Keep a match even when unavailable: never create a duplicate merely
    // because the existing option is disabled or already selected.
    if (!unavailable || (unavailable.disabled && !item.disabled)) unavailable = item;
  }
  return unavailable;
}

/**
 * Map data objects to canonical items when label/value fields are set.
 * @param {import("./combobox.js").Combobox} combobox
 * @returns {import("./helpers.js").ItemFields | null}
 */
export function fieldsFor(combobox) {
  const { labelField, valueField } = combobox.options;
  return labelField || valueField ? { labelField, valueField } : null;
}

/**
 * Replace the native catalogue. For a select this rebuilds the
 * `<option>`/`<optgroup>` set, keeping the currently selected option *nodes*
 * themselves when `preserveSelected` (defaults to select-backed) and
 * re-appending a single-select empty placeholder. Keeping the nodes preserves
 * option identity (references held by `remove()`/`move()`/`selectionOrder`
 * stay valid), `data-*` metadata and the authored `defaultSelected` reset
 * baseline — a dynamic selection never becomes the form-reset default. No
 * value-based dedupe: catalogue identity is the `<option>` element, so
 * repeated payload values map to their own options.
 * For an input combobox the `<datalist>` is rebuilt from the payload.
 * @param {import("./combobox.js").Combobox} combobox
 * @param {import("./helpers.js").ComboboxItem[]} normalized
 * @param {{ preserveSelected?: boolean }} [options]
 * @returns {Set<HTMLOptionElement> | null} The selected nodes kept across the
 *   replacement (select-backed only); the caller owns the selection-order
 *   reconciliation.
 */
export function replaceCatalogue(combobox, normalized, { preserveSelected = combobox.isSelect } = {}) {
  const { isSelect, isMultiple, options, datalist } = combobox;

  if (isSelect) {
    const select = selectSourceOf(combobox);
    // Preserve the selected nodes themselves (identity, dataset, title,
    // disabled state and defaultSelected all survive). Group labels and the
    // disabled state are read before the rebuild detaches everything, so
    // preserved nodes land back under an equivalent group.
    const preserved = preserveSelected ? Array.from(select.selectedOptions) : [];
    const preservedSet = new Set(preserved);
    /** @type {PreservedItem[]} */
    const preservedItems = preserved.map((option) => {
      const group = option.parentElement instanceof HTMLOptGroupElement ? option.parentElement : null;
      return {
        value: option.value,
        label: option.label,
        selected: option.selected,
        disabled: isOptionDisabled(option),
        group: group?.label ?? "",
        groupNode: group,
        option,
        data: { ...option.dataset },
      };
    });
    // A disabled optgroup disables its options natively; record the state so
    // rebuilt groups keep it.
    const groupDisabled = new Map();
    for (const group of select.querySelectorAll("optgroup")) groupDisabled.set(group.label, group.disabled);

    const emptyOption = Array.from(select.options).find((option) => !option.value);
    // Reuse native group identity for preserved selections, but empty the
    // groups first so unselected options absent from the replacement payload
    // cannot hitch a ride with a kept group node.
    for (const group of select.querySelectorAll("optgroup")) group.replaceChildren();
    select.replaceChildren();

    // Adopt one preserved node per selected element, then fresh nodes for the
    // new catalogue. Normalized `selected` flags select fresh nodes only;
    // preserved nodes keep their live `selected` state untouched.
    /** @type {Array<PreservedItem | import("./helpers.js").ComboboxItem>} */
    const catalog = [...preservedItems, ...normalized];

    // One cache for the whole rebuild: label → group. A group lookup stays O(1)
    // instead of rescanning the select's children for every option (which made
    // large grouped catalogues quadratic).
    /** @type {Map<string, HTMLOptGroupElement>} */
    const groups = new Map();
    /**
     * @param {string} label
     * @param {HTMLOptGroupElement | null} groupNode
     * @returns {HTMLOptGroupElement}
     */
    const groupForCatalogue = (label, groupNode) => {
      if (groupNode) {
        if (groupNode.parentNode !== select) select.append(groupNode);
        if (!groups.has(label)) groups.set(label, groupNode);
        return groupNode;
      }
      let group = groups.get(label);
      if (!group) {
        group = document.createElement("optgroup");
        group.label = label;
        if (groupDisabled.get(label)) group.disabled = true;
        select.append(group);
        groups.set(label, group);
      }
      return group;
    };

    if (emptyOption && !isMultiple && !preservedSet.has(emptyOption)) select.append(emptyOption);
    for (const item of catalog) {
      const groupLabel = item.group || "";
      if (item.option instanceof HTMLOptionElement) {
        const groupNode = /** @type {PreservedItem} */ (item).groupNode ?? null;
        if (groupLabel) groupForCatalogue(groupLabel, groupNode).append(item.option);
        else select.append(item.option);
        continue;
      }
      // An empty value is a legitimate option only when allowEmptyOption
      // admits it; otherwise it would shadow the collection's real entries.
      if (!item.value && !options.allowEmptyOption) continue;
      const option = new Option(item.label, item.value, Boolean(item.selected), Boolean(item.selected));
      applyItemToOption(option, item);
      if (groupLabel) groupForCatalogue(groupLabel, null).append(option);
      else select.append(option);
    }
    // The caller reconciles the remembered order: this module only rebuilds
    // the native catalogue and reports which selected nodes survived.
    return preservedSet;
  }

  if (!datalist) return null;
  datalist.replaceChildren();
  for (const item of normalized) {
    const option = document.createElement("option");
    option.value = item.value;
    if (item.label !== item.value) option.label = item.label;
    if (item.data) Object.assign(option.dataset, item.data);
    datalist.append(option);
  }
  return null;
}

/**
 * Materialize one catalogue option on its native select. Each catalogue entry
 * is its own identity: an existing value never short-circuits a fresh option,
 * so two distinct `{ value: "2" }` entries stay distinct choices. An explicit
 * `item.option` is adopted as-is instead. A node already inside this select
 * keeps its native state exactly; a detached or foreign node is catalogue data
 * only, so its live selectedness is not imported. The browser may still apply
 * its own implicit selection when insertion creates the first option of an
 * empty single select.
 * @param {import("./combobox.js").Combobox} combobox
 * @param {import("./helpers.js").ComboboxItem} item
 * @returns {HTMLOptionElement}
 */
export function appendCatalogOption(combobox, item) {
  const source = selectSourceOf(combobox);
  const adopted = item.option instanceof HTMLOptionElement;
  const option = adopted
    ? /** @type {HTMLOptionElement} */ (item.option)
    : new Option(item.label, item.value, false, false);
  if (!adopted) applyItemToOption(option, item);
  // An adopted node already inside this select keeps its place (group
  // included) and its native state. A detached or foreign node is inserted
  // like a fresh catalogue entry: its previous live selection does not leak
  // into this source. Insertion itself remains a browser operation, so the
  // platform may still implicitly select the first option of an empty single
  // select.
  if (option.closest("select") !== source) {
    option.selected = false;
    appendGrouped(source, option, item.group || "");
  }
  return option;
}
