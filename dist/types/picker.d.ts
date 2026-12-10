/**
 * Popover-based picker surface: constructs the top-layer popover, its listbox
 * and live status region, and owns placement plus the `autoUpdate()` geometry
 * tracking. It deliberately owns no selection, search or event semantics: the
 * engine decides when the picker opens/closes and reacts to the toggle event.
 */
export declare class Picker {
    #private;
    /**
     * @param {Object} options
     * @param {HTMLElement} options.anchor The floating reference
     * @param {HTMLInputElement} options.input The interaction input (typography and popover source)
     * @param {boolean} options.isMultiple
     * @param {number} options.id Instance id used for the listbox id
     * @param {Element} options.source Source element, used to stay inside an ancestor <dialog>
     */
    constructor({ anchor, input, isMultiple, id, source }: {
        anchor: HTMLElement;
        input: HTMLInputElement;
        isMultiple: boolean;
        id: number;
        source: Element;
    });
    /** @returns {HTMLElement} */
    get popover(): HTMLElement;
    /** @returns {HTMLElement} */
    get listbox(): HTMLElement;
    /** @returns {HTMLElement} */
    get status(): HTMLElement;
    /** @returns {boolean} */
    get isOpen(): boolean;
    /**
     * Open the popover and freeze the coordinate model for this opening. The
     * caller owns the cancellable beforeopen gate; this method assumes it passed.
     * @param {"viewport" | "document"} space
     * @param {HTMLInputElement} input
     */
    open(space: "viewport" | "document", input: HTMLInputElement): void;
    /**
     * Place the open picker in the frozen coordinate space. Never re-resolves
     * `coordinateSpace`: a change while open applies to the next opening.
     * @returns {boolean}
     */
    position(): boolean;
    /** Track anchor/popover geometry while open. */
    start(): void;
    /** Stop geometry tracking (idempotent). */
    stop(): void;
    /** Close the popover and stop tracking. */
    close(): void;
    /** Remove the popover from the document. */
    dispose(): void;
}
//# sourceMappingURL=picker.d.ts.map