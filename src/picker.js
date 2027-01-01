import { autoUpdate, reposition } from "@lekoala/floating";

/**
 * Typography properties copied from the interaction input. The popover lives in
 * the top layer and inherits from its DOM parent, so the font shorthand alone
 * is not enough (it can be empty).
 */
const TYPOGRAPHY = [
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "font-stretch",
  "font-variant",
  "font-feature-settings",
  "font-variation-settings",
  "font-kerning",
  "font-optical-sizing",
  "line-height",
  "letter-spacing",
];

/**
 * Popover-based picker surface: constructs the top-layer popover, its listbox
 * and live status region, and owns placement plus the `autoUpdate()` geometry
 * tracking. It deliberately owns no selection, search or event semantics: the
 * engine decides when the picker opens/closes and reacts to the toggle event.
 */
export class Picker {
  /** @type {HTMLElement} */
  #popover;
  /** @type {HTMLElement} */
  #listbox;
  /** @type {HTMLElement} */
  #status;
  /** @type {HTMLElement} */
  #anchor;
  /** @type {(() => void) | null} */
  #stopAutoUpdate = null;
  /** @type {"viewport" | "document"} */
  #space = "viewport";

  /**
   * @param {Object} options
   * @param {HTMLElement} options.anchor The floating reference
   * @param {HTMLInputElement} options.input The interaction input (typography and popover source)
   * @param {boolean} options.isMultiple
   * @param {number} options.id Instance id used for the listbox id
   * @param {Element} options.source Source element, used to stay inside an ancestor <dialog>
   */
  constructor({ anchor, input, isMultiple, id, source }) {
    const popover = document.createElement("div");
    popover.className = "cb-popover";
    popover.popover = "manual";

    const listbox = document.createElement("div");
    listbox.className = "cb-listbox";
    listbox.role = "listbox";
    listbox.id = `combobox-listbox-${id}`;
    if (isMultiple) listbox.setAttribute("aria-multiselectable", "true");

    const status = document.createElement("div");
    status.className = "cb-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");

    popover.append(listbox, status);
    // Popover renders in the top layer, but a modal <dialog> makes everything
    // outside it (including a body-level popover) inert. Stay a descendant of
    // an ancestor dialog so the picker stays interactive inside showModal().
    const dialog = source.closest("dialog");
    (dialog || document.body).append(popover);

    const typography = getComputedStyle(input);
    for (const property of TYPOGRAPHY) {
      popover.style.setProperty(property, typography.getPropertyValue(property));
    }

    this.#popover = popover;
    this.#listbox = listbox;
    this.#status = status;
    this.#anchor = anchor;
  }

  /** @returns {HTMLElement} */
  get popover() {
    return this.#popover;
  }

  /** @returns {HTMLElement} */
  get listbox() {
    return this.#listbox;
  }

  /** @returns {HTMLElement} */
  get status() {
    return this.#status;
  }

  /** @returns {boolean} */
  get isOpen() {
    return this.#popover.matches(":popover-open");
  }

  /**
   * Open the popover and freeze the coordinate model for this opening. The
   * caller owns the cancellable beforeopen gate; this method assumes it passed.
   * @param {"viewport" | "document"} space
   * @param {HTMLInputElement} input
   */
  open(space, input) {
    // `source` anchors the light-dismiss/return-focus origin where supported;
    // older engines ignore the options bag.
    try {
      this.#popover.showPopover({ source: input });
    } catch {
      this.#popover.showPopover();
    }
    this.#space = space === "document" ? "document" : "viewport";
    this.#popover.style.position = this.#space === "document" ? "absolute" : "fixed";
    // Or the picker would be measured under the limit of its previous opening.
    this.#popover.style.removeProperty("--available-height");
    this.position();
    this.start();
  }

  /**
   * Place the open picker in the frozen coordinate space. `coordinateSpace`
   * is fixed for the opening it starts and is never re-resolved.
   * @returns {boolean}
   */
  position() {
    const width = this.#anchor.getBoundingClientRect().width;
    this.#popover.style.inlineSize = `${width}px`;
    return reposition(this.#anchor, this.#popover, {
      placement: "bottom-start",
      distance: 4,
      flip: true,
      shift: true,
      coordinateSpace: this.#space,
    });
  }

  /** Track anchor/popover geometry while open. */
  start() {
    this.stop();
    this.#stopAutoUpdate = autoUpdate(this.#anchor, this.#popover, () => this.position());
  }

  /** Stop geometry tracking (idempotent). */
  stop() {
    this.#stopAutoUpdate?.();
    this.#stopAutoUpdate = null;
  }

  /** Close the popover and stop tracking. */
  close() {
    this.stop();
    this.#popover.hidePopover();
  }

  /** Remove the popover from the document. */
  dispose() {
    this.stop();
    this.#popover.remove();
  }
}
