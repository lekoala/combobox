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
export declare function setContent(element: HTMLElement, content: Node | string | null | undefined): void;
/** Stable, font-independent icon for generated remove buttons. */
export declare function createRemoveIcon(): SVGSVGElement;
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
export declare function createOptionRow({ item, index, id, query, render, combobox }: {
    item: import("./helpers.js").ComboboxItem;
    index: number;
    id: number;
    query: string;
    render: import("./combobox.js").RenderMap;
    combobox: import("./combobox.js").Combobox;
}): HTMLElement;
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
export declare function createGroupHeader({ group, index, id, render, combobox }: {
    group: string;
    index: number;
    id: number;
    render: import("./combobox.js").RenderMap;
    combobox: import("./combobox.js").Combobox;
}): HTMLElement;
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
export declare function createCreateRow({ query, render, messages, combobox, source, input }: {
    query: string;
    render: import("./combobox.js").RenderMap;
    messages: import("./messages.js").Messages;
    combobox: import("./combobox.js").Combobox;
    source: import("./combobox.js").ComboboxSource;
    input: HTMLInputElement;
}): HTMLElement;
/**
 * Build a full-width status row (empty/loading/error).
 * @param {Object} options
 * @param {string} [options.modifier] Extra class such as `cb-loading`
 * @param {Node | string | null | undefined} options.content
 * @returns {HTMLElement}
 */
export declare function createStatusRow({ modifier, content }: {
    modifier?: string;
    content: Node | string | null | undefined;
}): HTMLElement;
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
export declare function createChip({ item, option, classes, removable, render, messages, combobox, source, input }: {
    item: import("./helpers.js").ComboboxItem;
    option: HTMLOptionElement;
    classes: string[];
    removable: boolean;
    render: import("./combobox.js").RenderMap;
    messages: import("./messages.js").Messages;
    combobox: import("./combobox.js").Combobox;
    source: import("./combobox.js").ComboboxSource;
    input: HTMLInputElement;
}): HTMLElement;
//# sourceMappingURL=render.d.ts.map