/**
 * Pure DOM construction for picker rows and chips.
 *
 * Builders receive data and return elements: they own no engine state, no
 * active/focus bookkeeping and no event listeners. The engine decides what to
 * render; this module only knows how a row/chip is shaped.
 */

/**
 * Replace an element's content. Strings are text (never HTML); a DOM Node is
 * inserted as rich content authored by a renderer.
 * @param {HTMLElement} element
 * @param {Node | string | null | undefined} content
 */
export function setContent(element, content) {
  element.replaceChildren();
  if (content instanceof Node) {
    element.append(content);
  } else if (content !== null && content !== undefined) {
    element.textContent = String(content);
  }
}

/** Stable, font-independent icon for generated remove buttons. */
export function createRemoveIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");

  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M4 4l12 12m0-12L4 16");
  svg.append(path);
  return svg;
}

/**
 * Build one option row. `data-index` is the rendered index the engine resolves
 * back to `visibleItems`; `aria-selected` mirrors the item state.
 * @param {Object} options
 * @param {import("./helpers.js").ComboboxItem} options.item
 * @param {number} options.index
 * @param {number} options.id Instance id used for the row id
 * @param {string} options.query Applied search query
 * @param {import("./combobox.js").RenderMap} options.render
 * @param {import("./combobox.js").Combobox} options.combobox
 * @returns {HTMLElement}
 */
export function createOptionRow({ item, index, id, query, render, combobox }) {
  const option = document.createElement("div");
  option.className = "cb-option";
  option.id = `combobox-option-${id}-${index}`;
  option.role = "option";
  option.tabIndex = -1;
  option.dataset.index = String(index);
  option.setAttribute("aria-selected", String(Boolean(item.selected)));
  // Preserve native <option title="…"> tooltips on the row.
  if (item.option?.title || item.title) option.title = item.option?.title ?? item.title ?? "";
  if (item.disabled) option.setAttribute("aria-disabled", "true");

  const rendered = render.option?.(item, {
    query,
    selected: item.selected,
    combobox,
  });
  const label = document.createElement("span");
  label.className = "cb-option-label";
  setContent(label, rendered ?? item.label);
  option.append(label);
  return option;
}

/**
 * Build a group wrapper with its labelled header. The caller appends the
 * following rows into it.
 * @param {Object} options
 * @param {string} options.group
 * @param {number} options.index Rendered index (used for the header id)
 * @param {number} options.id Instance id
 * @param {import("./combobox.js").RenderMap} options.render
 * @param {import("./combobox.js").Combobox} options.combobox
 * @returns {HTMLElement}
 */
export function createGroupHeader({ group, index, id, render, combobox }) {
  const wrapper = document.createElement("div");
  wrapper.className = "cb-option-group";
  wrapper.role = "group";

  const header = document.createElement("div");
  header.className = "cb-group";
  header.id = `combobox-group-${id}-${index}`;
  header.setAttribute("role", "presentation");
  setContent(header, render.group?.(group, { combobox }) ?? group);
  wrapper.setAttribute("aria-labelledby", header.id);
  wrapper.append(header);
  return wrapper;
}

/**
 * Build the create row shown when the query matches nothing.
 * @param {Object} options
 * @param {string} options.query
 * @param {import("./combobox.js").RenderMap} options.render
 * @param {import("./messages.js").Messages} options.messages
 * @param {import("./combobox.js").Combobox} options.combobox
 * @param {import("./combobox.js").ComboboxSource} options.source
 * @param {HTMLInputElement} options.input
 * @returns {HTMLElement}
 */
export function createCreateRow({ query, render, messages, combobox, source, input }) {
  const create = document.createElement("div");
  create.className = "cb-option cb-create";
  create.tabIndex = -1;
  create.role = "option";

  const rendered = render.create?.(query, { combobox });
  const label = document.createElement("span");
  label.className = "cb-option-label";
  setContent(label, rendered ?? messages.create?.(query, { combobox, source, input }) ?? query);
  create.append(label);
  return create;
}

/**
 * Build a full-width status row (empty/loading/error).
 * @param {Object} options
 * @param {string} [options.modifier] Extra class such as `cb-loading`
 * @param {Node | string | null | undefined} options.content
 * @returns {HTMLElement}
 */
export function createStatusRow({ modifier, content }) {
  const row = document.createElement("div");
  row.className = modifier ? `cb-empty ${modifier}` : "cb-empty";
  setContent(row, content);
  return row;
}

/**
 * Build one chip. The caller owns the chip → option link (`WeakMap`), so the
 * exact identity survives duplicate values.
 * @param {Object} options
 * @param {import("./helpers.js").ComboboxItem} options.item
 * @param {HTMLOptionElement} options.option
 * @param {string[]} options.classes Author classes, or the library skin
 * @param {boolean} options.removable
 * @param {import("./combobox.js").RenderMap} options.render
 * @param {import("./messages.js").Messages} options.messages
 * @param {import("./combobox.js").Combobox} options.combobox
 * @param {import("./combobox.js").ComboboxSource} options.source
 * @param {HTMLInputElement} options.input
 * @returns {HTMLElement}
 */
export function createChip({ item, option, classes, removable, render, messages, combobox, source, input }) {
  const chip = document.createElement("span");
  chip.className = "cb-chip";
  chip.classList.add(...(classes.length ? classes : ["cb-chip-skin"]));
  chip.tabIndex = -1;
  chip.dataset.value = item.value;
  // data-value is for inspection/debug only; the authoritative identity is the
  // option link the caller keeps in a WeakMap.
  if (option.title) chip.title = option.title;

  const label = document.createElement("span");
  label.className = "cb-chip-label";
  const rendered = render.item?.(item, { combobox });
  setContent(label, rendered ?? item.label);
  chip.append(label);

  if (removable) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "cb-chip-remove";
    remove.append(createRemoveIcon());
    remove.setAttribute(
      "aria-label",
      messages.remove?.(item.label, { combobox, source, input }) ?? `Remove ${item.label}`,
    );
    chip.append(remove);
  }
  return chip;
}
