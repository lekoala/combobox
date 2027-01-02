/*** @lekoala/combobox v0.10.1 - https://github.com/lekoala/combobox ***/
(() => {
  // src/helpers.js
  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }
  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function stripDiacritics(value) {
    return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  function normalize(value) {
    return stripDiacritics(value).toLocaleLowerCase();
  }
  function prepareFieldMatcher(query, mode) {
    const strategy = String(mode).toLowerCase();
    if (strategy === "pattern") {
      try {
        const source = String(query ?? "");
        const pattern = new RegExp(source, "i");
        const foldedQuery = stripDiacritics(source);
        const foldedPattern = foldedQuery === source ? pattern : new RegExp(foldedQuery, "i");
        return (value) => {
          const raw = String(value ?? "");
          return pattern.test(raw) || foldedPattern.test(stripDiacritics(raw));
        };
      } catch {
        return () => false;
      }
    }
    const lookup = normalize(query);
    return (value) => {
      const normalized = normalize(value);
      switch (strategy) {
        case "startswith":
          return normalized.startsWith(lookup);
        case "fuzzy":
          return fuzzyMatch(normalized, lookup);
        default:
          return normalized.includes(lookup);
      }
    };
  }
  function toItem(raw, fields = null) {
    if (raw == null)
      return null;
    if (typeof raw === "string" || typeof raw === "number") {
      return { value: String(raw), label: String(raw) };
    }
    if (fields && (fields.labelField || fields.valueField) && !hasOwn(raw, "value") && !hasOwn(raw, "label")) {
      const value = (fields.valueField && raw[fields.valueField]) ?? raw.id ?? raw.label ?? "";
      const label = (fields.labelField && raw[fields.labelField]) ?? raw.text ?? raw.value ?? raw.id ?? "";
      return { ...raw, value: String(value ?? ""), label: String(label ?? "") };
    } else {
      const value = raw.value ?? raw.id ?? raw.label ?? "";
      const label = raw.label ?? raw.text ?? raw.value ?? raw.id ?? "";
      return { ...raw, value: String(value ?? ""), label: String(label ?? "") };
    }
  }
  function parseSeparators(raw) {
    if (Array.isArray(raw)) {
      return raw.map(String).filter((separator) => separator.length > 0);
    }
    if (raw == null)
      return [];
    return String(raw).split("|").filter((separator) => separator.length > 0);
  }
  function prepareTokenSplitter(separators) {
    const kinds = parseSeparators(separators).sort((a, b) => b.length - a.length);
    const pattern = kinds.length ? new RegExp(`(${kinds.map(escapeRegExp).join("|")})`, "g") : null;
    return (input) => {
      const text = String(input ?? "");
      if (!text || !pattern)
        return { done: [], rest: text };
      const parts = text.split(pattern);
      const done = [];
      for (let index = 1;index < parts.length; index += 2) {
        done.push({ text: parts[index - 1], sep: parts[index] });
      }
      return { done, rest: parts[parts.length - 1] };
    };
  }
  function rankByScore(items, score) {
    return items.map((item, index) => ({ item, index, score: score(item, index) })).filter((entry) => entry.score !== false && entry.score !== null).sort((a, b) => Number(b.score) - Number(a.score) || a.index - b.index).map((entry) => entry.item);
  }
  function reconcileSelected(values, order) {
    const remaining = new Set(values);
    const result = [];
    for (const value of order) {
      if (remaining.has(value)) {
        result.push(value);
        remaining.delete(value);
      }
    }
    result.push(...remaining);
    return result;
  }
  function moveValueInOrder(list, identity, index) {
    const order = [...list];
    const from = order.indexOf(identity);
    if (from < 0)
      return null;
    const target = Number(index);
    if (!Number.isFinite(target))
      return null;
    const to = Math.max(0, Math.min(Math.trunc(target), order.length - 1));
    if (from === to)
      return null;
    order.splice(to, 0, ...order.splice(from, 1));
    return { order, from, to };
  }
  function parseList(raw) {
    if (raw == null)
      return [];
    return String(raw).split(",").map((entry) => entry.trim()).filter(Boolean);
  }
  function booleanAttribute(element, name) {
    if (!element.hasAttribute(name))
      return;
    return element.getAttribute(name) !== "false";
  }
  function parseInteger(raw) {
    if (raw == null)
      return;
    const number = Number(raw);
    return Number.isInteger(number) ? number : undefined;
  }
  function fuzzyMatch(str, lookup) {
    const wanted = String(lookup ?? "");
    if (!wanted.trim())
      return true;
    if (str.includes(wanted))
      return true;
    let pos = 0;
    for (const char of wanted) {
      if (char === " ")
        continue;
      const index = str.indexOf(char, pos);
      if (index === -1)
        return false;
      pos = index + char.length;
    }
    return true;
  }

  // src/messages.js
  var DEFAULT_MESSAGES = Object.freeze({
    add: "Add",
    noResults: "No results",
    loading: "Loading…",
    loadError: "Failed to load results",
    create: (query) => `Create “${query}”`,
    remove: (label) => `Remove ${label}`,
    position: (label, position, total) => `${label} position ${position} of ${total}`
  });
  var configuredMessages = { ...DEFAULT_MESSAGES };
  function getDefaultMessages() {
    return { ...configuredMessages };
  }
  function setDefaultMessages(messages) {
    Object.assign(configuredMessages, messages);
  }

  // node_modules/@lekoala/floating/src/floating.js
  function crossAxisFor(side) {
    return side === "top" || side === "bottom" ? "x" : "y";
  }
  var OPPOSITE = { top: "bottom", bottom: "top", left: "right", right: "left" };
  var PLACEMENTS = new Set(Object.keys(OPPOSITE).flatMap((side) => [side, `${side}-start`, `${side}-end`]));
  var COORDINATE_SPACES = new Set(["viewport", "document"]);
  function parsePlacement(placement) {
    if (!PLACEMENTS.has(placement))
      throw new TypeError(`Unknown placement: ${placement}`);
    const [side, align = null] = placement.split("-");
    return { side, align, crossAxis: crossAxisFor(side) };
  }
  function computeCoords(reference, floating, side, align, rtl, distance) {
    const crossAxis = crossAxisFor(side);
    const commonX = reference.x + reference.width / 2 - floating.width / 2;
    const commonY = reference.y + reference.height / 2 - floating.height / 2;
    const commonAlign = reference[crossAxis === "x" ? "width" : "height"] / 2 - floating[crossAxis === "x" ? "width" : "height"] / 2;
    let coords;
    switch (side) {
      case "top":
        coords = { x: commonX, y: reference.y - floating.height - distance };
        break;
      case "bottom":
        coords = { x: commonX, y: reference.y + reference.height + distance };
        break;
      case "right":
        coords = { x: reference.x + reference.width + distance, y: commonY };
        break;
      case "left":
        coords = { x: reference.x - floating.width - distance, y: commonY };
        break;
      default:
        coords = { x: reference.x, y: reference.y };
    }
    if (align === "start" || align === "end") {
      const direction = (rtl && crossAxis === "x" ? -1 : 1) * (align === "end" ? 1 : -1);
      coords[crossAxis] += commonAlign * direction;
    }
    return coords;
  }
  var OVERFLOW_EPSILON = 0.001;
  function overflowOn(position, size, start, end) {
    const overflow = Math.max(start - position, 0) + Math.max(position + size - end, 0);
    return overflow < OVERFLOW_EPSILON ? 0 : overflow;
  }
  function isRTL(reference) {
    const win = reference.ownerDocument?.defaultView;
    if (win && reference instanceof win.Element) {
      return win.getComputedStyle(reference).direction === "rtl";
    }
    return "dir" in reference && reference.dir === "rtl";
  }
  var STABLE_SCROLLBAR_MAX_WIDTH = 25;
  function getViewportBoundary(doc) {
    const win = doc.defaultView;
    if (!win)
      return null;
    const docEl = doc.documentElement;
    const visualViewport = win.visualViewport;
    const x = visualViewport?.offsetLeft || 0;
    const y = visualViewport?.offsetTop || 0;
    let width = visualViewport?.width || docEl.clientWidth || win.innerWidth;
    const height = visualViewport?.height || docEl.clientHeight || win.innerHeight;
    const reserved = doc.compatMode === "BackCompat" ? width - docEl.clientWidth : docEl.clientWidth - docEl.offsetWidth;
    if (reserved > 0 && reserved <= STABLE_SCROLLBAR_MAX_WIDTH) {
      const gutter = win.getComputedStyle?.(docEl).scrollbarGutter;
      if (gutter && gutter !== "auto")
        width -= reserved;
    }
    return { x, y, width, height, right: x + width, bottom: y + height };
  }
  function getBoundary(reference, options) {
    return options.scope ? options.scope.getBoundingClientRect() : getViewportBoundary(reference.ownerDocument);
  }
  function clampToBoundary(position, size, start, end, padding) {
    const paddedMin = start + padding;
    const paddedMax = end - size - padding;
    const fitsPadded = paddedMax >= paddedMin;
    const min = fitsPadded ? paddedMin : start;
    const max = fitsPadded ? paddedMax : end - size;
    return Math.max(min, Math.min(position, max));
  }
  function arrowPercent(referenceCenter, boxStart, size) {
    if (!size)
      return 50;
    const percent = (referenceCenter - boxStart) / size * 100;
    return Math.round(Math.min(100, Math.max(0, percent)) * 1000) / 1000;
  }
  function isOutsideBoundary(rects, boundary) {
    for (let i = 0;i < rects.length; i++) {
      const rect = rects[i];
      if (rect.right >= boundary.x && rect.left <= boundary.right && rect.bottom >= boundary.y && rect.top <= boundary.bottom) {
        return false;
      }
    }
    return true;
  }
  function getAvailableHeight(referenceRect, side, boundary, distance, padding) {
    if (side === "top") {
      return Math.max(0, referenceRect.top - boundary.y - distance - padding);
    }
    if (side === "bottom") {
      return Math.max(0, boundary.bottom - referenceRect.bottom - distance - padding);
    }
    return Math.max(0, boundary.height - padding * 2);
  }
  function isVisible(element) {
    if (element.hidden)
      return false;
    if (typeof element.checkVisibility === "function")
      return element.checkVisibility();
    return element.getClientRects().length > 0;
  }
  function getLayoutSize(element) {
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    if (width && height)
      return { width, height };
    const rect = element.getBoundingClientRect();
    return { width: width || rect.width, height: height || rect.height };
  }
  function sameSize(a, b) {
    return a.width === b.width && a.height === b.height;
  }
  var trackers = new WeakMap;
  var TYPE_PRIORITY = { scroll: 0, resize: 1, "element-resize": 2 };
  function createTracker(doc) {
    const win = doc.defaultView;
    if (!win)
      throw new TypeError("floating must belong to a document with a browsing context");
    const subscriptions = new Set;
    const pending = new Map;
    const ResizeObserverCtor = win.ResizeObserver;
    let tick = false;
    let listening = false;
    const visualViewport = win.visualViewport;
    function queue(subscription, type) {
      const current = pending.get(subscription);
      if (current === undefined || TYPE_PRIORITY[type] > TYPE_PRIORITY[current]) {
        pending.set(subscription, type);
      }
    }
    function scheduleFlush() {
      if (tick)
        return;
      tick = true;
      win.requestAnimationFrame(() => {
        const notifications = [...pending];
        pending.clear();
        tick = false;
        for (const [subscription, type] of notifications) {
          if (!subscriptions.has(subscription) || !subscription.floating.isConnected)
            continue;
          try {
            subscription.callback({ type });
          } catch (error) {
            reportError(error);
          }
        }
      });
    }
    function reportError(error) {
      if (typeof win.reportError === "function")
        win.reportError(error);
      else
        win.setTimeout(() => {
          throw error;
        });
    }
    function notifyAll(type) {
      for (const subscription of subscriptions)
        queue(subscription, type);
      scheduleFlush();
    }
    function observeSizes(subscription) {
      if (!ResizeObserverCtor)
        return null;
      const { reference, floating } = subscription;
      const measure = (element) => element === reference ? element.getBoundingClientRect() : getLayoutSize(element);
      const initialSizes = new Map;
      const observer = new ResizeObserverCtor((entries) => {
        let changed = false;
        for (const { target } of entries) {
          const initial = initialSizes.get(target);
          initialSizes.delete(target);
          if (!initial || !sameSize(initial, measure(target)))
            changed = true;
        }
        if (!changed)
          return;
        queue(subscription, "element-resize");
        scheduleFlush();
      });
      for (const element of new Set([reference, floating])) {
        if (!element)
          continue;
        initialSizes.set(element, measure(element));
        observer.observe(element, { box: "border-box" });
      }
      return observer;
    }
    const onScroll = () => notifyAll("scroll");
    const onResize = () => notifyAll("resize");
    function startListening() {
      if (listening)
        return;
      doc.addEventListener("scroll", onScroll, { passive: true, capture: true });
      win.addEventListener("resize", onResize, { passive: true });
      visualViewport?.addEventListener("scroll", onScroll, { passive: true });
      visualViewport?.addEventListener("resize", onResize, { passive: true });
      listening = true;
    }
    function stopListening() {
      if (!listening)
        return;
      doc.removeEventListener("scroll", onScroll, { capture: true });
      win.removeEventListener("resize", onResize);
      visualViewport?.removeEventListener("scroll", onScroll);
      visualViewport?.removeEventListener("resize", onResize);
      listening = false;
    }
    return {
      add(reference, floating, callback) {
        const subscription = { reference, floating, callback };
        subscriptions.add(subscription);
        startListening();
        const observer = observeSizes(subscription);
        let stopped = false;
        return () => {
          if (stopped)
            return;
          stopped = true;
          subscriptions.delete(subscription);
          pending.delete(subscription);
          observer?.disconnect();
          if (subscriptions.size === 0)
            stopListening();
        };
      }
    };
  }
  function trackerFor(element) {
    const doc = element.ownerDocument;
    let tracker = trackers.get(doc);
    if (!tracker) {
      tracker = createTracker(doc);
      trackers.set(doc, tracker);
    }
    return tracker;
  }
  function autoUpdate(reference, floating, callback) {
    if (!floating?.ownerDocument) {
      throw new TypeError("autoUpdate() expects a floating HTMLElement");
    }
    if (reference && reference.ownerDocument !== floating.ownerDocument) {
      throw new TypeError("reference and floating must belong to the same document");
    }
    if (typeof callback !== "function")
      throw new TypeError("callback must be a function");
    return trackerFor(floating).add(reference, floating, callback);
  }
  function positionOnce(reference, floating, options) {
    const placement = options.placement === undefined ? "bottom-start" : options.placement;
    let { side, align, crossAxis } = parsePlacement(placement);
    const coordinateSpace = options.coordinateSpace === undefined ? "viewport" : options.coordinateSpace;
    if (!COORDINATE_SPACES.has(coordinateSpace)) {
      throw new TypeError(`Unknown coordinateSpace: ${coordinateSpace}`);
    }
    if (!isVisible(floating))
      return null;
    const distance = options.distance || 0;
    const flip = options.flip !== false;
    const shift = options.shift !== false;
    const shiftPadding = options.shiftPadding ?? 4;
    const rtl = align ? isRTL(reference) : false;
    const rects = reference.getClientRects();
    if (!rects.length)
      return null;
    const rectFor = (s) => s === "bottom" ? rects[rects.length - 1] : rects[0];
    const boundary = getBoundary(reference, options);
    if (!boundary || isOutsideBoundary(rects, boundary))
      return null;
    const floatingRect = getLayoutSize(floating);
    const limits = {
      x: { size: floatingRect.width, start: boundary.x, end: boundary.right },
      y: { size: floatingRect.height, start: boundary.y, end: boundary.bottom }
    };
    const place = (nextSide, nextAlign) => computeCoords(rectFor(nextSide), floatingRect, nextSide, nextAlign, rtl, distance);
    const overflowAt = (position, axis) => {
      const { size, start, end } = limits[axis];
      return overflowOn(position, size, start + shiftPadding, end - shiftPadding);
    };
    const shiftedOverflowAt = (position, axis) => {
      const { size, start, end } = limits[axis];
      return overflowAt(shift ? clampToBoundary(position, size, start, end, shiftPadding) : position, axis);
    };
    let coords = place(side, align);
    const overflowFor = (nextSide, at) => {
      const cross = crossAxisFor(nextSide);
      const main = cross === "x" ? "y" : "x";
      const mainOverflow = overflowAt(at[main], main);
      return { main: mainOverflow, total: mainOverflow + shiftedOverflowAt(at[cross], cross) };
    };
    if (flip) {
      let best = overflowFor(side, coords);
      const consider = (nextSide) => {
        const next = place(nextSide, align);
        const overflow = overflowFor(nextSide, next);
        if (overflow.total < best.total - OVERFLOW_EPSILON) {
          side = nextSide;
          coords = next;
          best = overflow;
        }
      };
      if (best.main > 0)
        consider(OPPOSITE[side]);
      if (crossAxis === "y" && best.main > 0) {
        consider("top");
        consider("bottom");
      }
      crossAxis = crossAxisFor(side);
    }
    if (crossAxis === "x" && shift && align) {
      const overflow = overflowAt(coords.x, "x");
      if (overflow > 0) {
        const nextAlign = align === "end" ? "start" : "end";
        const candidate = place(side, nextAlign);
        if (overflowAt(candidate.x, "x") < overflow - OVERFLOW_EPSILON) {
          align = nextAlign;
          coords = candidate;
        }
      }
    }
    if (shift) {
      const { size, start, end } = limits[crossAxis];
      coords[crossAxis] = clampToBoundary(coords[crossAxis], size, start, end, shiftPadding);
    }
    const resolvedRect = rectFor(side);
    const arrowX = arrowPercent(resolvedRect.x + resolvedRect.width / 2, coords.x, floatingRect.width);
    const arrowY = arrowPercent(resolvedRect.y + resolvedRect.height / 2, coords.y, floatingRect.height);
    const availableHeight = `${getAvailableHeight(resolvedRect, side, boundary, distance, shiftPadding)}px`;
    const { style } = floating;
    const roomChanged = style.getPropertyValue("--available-height") !== availableHeight;
    const win = coordinateSpace === "document" ? reference.ownerDocument.defaultView : null;
    const originX = win ? win.scrollX : 0;
    const originY = win ? win.scrollY : 0;
    style.left = `${coords.x + originX}px`;
    style.top = `${coords.y + originY}px`;
    style.setProperty("--arrow-x", `${arrowX}%`);
    style.setProperty("--arrow-y", `${arrowY}%`);
    style.setProperty("--available-height", availableHeight);
    const resolved = align ? `${side}-${align}` : side;
    floating.dataset.placement = resolved;
    return {
      width: floatingRect.width,
      height: floatingRect.height,
      roomChanged,
      placement: resolved
    };
  }
  function reposition(reference, floating, options = {}) {
    const measured = positionOnce(reference, floating, options);
    if (!measured)
      return false;
    if (measured.roomChanged) {
      if (!sameSize(getLayoutSize(floating), measured)) {
        positionOnce(reference, floating, {
          ...options,
          placement: measured.placement,
          flip: false
        });
      }
    }
    return true;
  }

  // src/picker.js
  var TYPOGRAPHY = [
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
    "letter-spacing"
  ];

  class Picker {
    #popover;
    #listbox;
    #status;
    #anchor;
    #stopAutoUpdate = null;
    #space = "viewport";
    constructor({ anchor, isMultiple, id, mountAfter }) {
      const popover = document.createElement("div");
      popover.className = "cb-popover";
      popover.popover = "manual";
      const listbox = document.createElement("div");
      listbox.className = "cb-listbox";
      listbox.role = "listbox";
      listbox.id = `combobox-listbox-${id}`;
      if (isMultiple)
        listbox.setAttribute("aria-multiselectable", "true");
      const status = document.createElement("div");
      status.className = "cb-status";
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      popover.append(listbox, status);
      mountAfter.after(popover);
      this.#popover = popover;
      this.#listbox = listbox;
      this.#status = status;
      this.#anchor = anchor;
    }
    get popover() {
      return this.#popover;
    }
    get listbox() {
      return this.#listbox;
    }
    get status() {
      return this.#status;
    }
    get isOpen() {
      return this.#popover.matches(":popover-open");
    }
    #syncTypography(input) {
      for (const property of TYPOGRAPHY) {
        this.#popover.style.removeProperty(property);
      }
      const controlStyle = getComputedStyle(input);
      const popoverStyle = getComputedStyle(this.#popover);
      for (const property of TYPOGRAPHY) {
        const value = controlStyle.getPropertyValue(property);
        if (value !== popoverStyle.getPropertyValue(property)) {
          this.#popover.style.setProperty(property, value);
        }
      }
    }
    open(space, input) {
      this.#syncTypography(input);
      try {
        this.#popover.showPopover({ source: input });
      } catch {
        this.#popover.showPopover();
      }
      this.#space = space === "document" ? "document" : "viewport";
      this.#popover.style.position = this.#space === "document" ? "absolute" : "fixed";
      this.#popover.style.removeProperty("--available-height");
      this.position();
      this.start();
    }
    position() {
      const width = this.#anchor.getBoundingClientRect().width;
      this.#popover.style.inlineSize = `${width}px`;
      return reposition(this.#anchor, this.#popover, {
        placement: "bottom-start",
        distance: 4,
        flip: true,
        shift: true,
        coordinateSpace: this.#space
      });
    }
    start() {
      this.stop();
      this.#stopAutoUpdate = autoUpdate(this.#anchor, this.#popover, () => this.position());
    }
    stop() {
      this.#stopAutoUpdate?.();
      this.#stopAutoUpdate = null;
    }
    close() {
      this.stop();
      this.#popover.hidePopover();
    }
    dispose() {
      this.stop();
      this.#popover.remove();
    }
  }

  // src/render.js
  function setContent(element, content) {
    element.replaceChildren();
    if (content instanceof Node) {
      element.append(content);
    } else if (content !== null && content !== undefined) {
      element.textContent = String(content);
    }
  }
  function createRemoveIcon() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M4 4l12 12m0-12L4 16");
    svg.append(path);
    return svg;
  }
  function createOptionRow({ item, index, id, query, render, combobox }) {
    const option = document.createElement("div");
    option.className = "cb-option";
    option.id = `combobox-option-${id}-${index}`;
    option.role = "option";
    option.tabIndex = -1;
    option.dataset.index = String(index);
    option.setAttribute("aria-selected", String(Boolean(item.selected)));
    if (item.option?.title || item.title)
      option.title = item.option?.title ?? item.title ?? "";
    if (item.disabled)
      option.setAttribute("aria-disabled", "true");
    const rendered = render.option?.(item, {
      query,
      selected: item.selected,
      combobox
    });
    const label = document.createElement("span");
    label.className = "cb-option-label";
    setContent(label, rendered ?? item.label);
    option.append(label);
    return option;
  }
  function createGroupHeader({ group, index, id, render, combobox }) {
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
  function createCreateRow({ query, render, messages, combobox, source, input }) {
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
  function createStatusRow({ modifier, content }) {
    const row = document.createElement("div");
    row.className = modifier ? `cb-empty ${modifier}` : "cb-empty";
    setContent(row, content);
    return row;
  }
  function createChip({ item, option, classes, removable, render, messages, combobox, source, input }) {
    const chip = document.createElement("span");
    chip.className = "cb-chip";
    chip.classList.add(...classes.length ? classes : ["cb-chip-skin"]);
    chip.tabIndex = -1;
    chip.dataset.value = item.value;
    if (option.title)
      chip.title = option.title;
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
      remove.setAttribute("aria-label", messages.remove?.(item.label, { combobox, source, input }) ?? `Remove ${item.label}`);
      chip.append(remove);
    }
    return chip;
  }

  // src/results.js
  function contextOf(combobox) {
    return {
      combobox,
      source: combobox.source,
      input: combobox.input
    };
  }
  function matchesItem(combobox, item, query, matcher) {
    if (!query)
      return true;
    if (typeof combobox.options.match === "function") {
      return combobox.options.match(item, query, contextOf(combobox));
    }
    const fields = Array.isArray(combobox.options.searchFields) ? combobox.options.searchFields : combobox.options.searchFields ? [combobox.options.searchFields] : [];
    const values = fields.map((field) => {
      if (hasOwn(item, field))
        return String(item[field] ?? "");
      return String(item.data && hasOwn(item.data, field) ? item.data[field] ?? "" : "");
    });
    return values.some((value) => matcher(value));
  }
  function shouldLoadRemote(combobox, query) {
    if (typeof combobox.options.shouldLoad === "function" && !combobox.options.shouldLoad(query, contextOf(combobox))) {
      return false;
    }
    return typeof combobox.options.load === "function" && query.length >= Number(combobox.options.minChars || 0) && (query.length > 0 || combobox.options.loadOnEmpty);
  }
  function computeFilteredItems(combobox, items, query) {
    const matcher = prepareFieldMatcher(query, combobox.options.match);
    let visible = items.filter((item) => {
      if (combobox.isMultiple && item.selected && !combobox.options.toggleSelected)
        return false;
      return matchesItem(combobox, item, query, matcher);
    });
    const context = contextOf(combobox);
    if (typeof combobox.options.filter === "function") {
      visible = visible.filter((item) => combobox.options.filter(item, query, context));
    }
    if (typeof combobox.options.score === "function") {
      visible = rankByScore(visible, (item, _index) => combobox.options.score(item, query, context));
    }
    if (typeof combobox.options.sort === "function") {
      visible.sort((a, b) => combobox.options.sort(a, b, query, context));
    }
    return visible;
  }
  function visibleItemsFor(combobox) {
    if (combobox.busy || combobox.loadError)
      return [];
    return combobox.options.maxOptions > 0 ? combobox.filteredItems.slice(0, combobox.options.maxOptions) : combobox.filteredItems;
  }

  // src/source.js
  function selectSourceOf(combobox) {
    if (!(combobox.source instanceof HTMLSelectElement)) {
      throw new TypeError("Expected a select-backed combobox");
    }
    return combobox.source;
  }
  function isOptionDisabled(option) {
    return option.disabled || (option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.disabled : false);
  }
  function optionToItem(option) {
    return {
      value: option.value,
      label: option.label,
      title: option.title || undefined,
      disabled: isOptionDisabled(option),
      selected: option.selected,
      group: option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.label : "",
      option,
      data: { ...option.dataset }
    };
  }
  function applyItemToOption(option, item) {
    option.disabled = Boolean(item.disabled);
    if (item.title)
      option.title = item.title;
    if (item.data)
      Object.assign(option.dataset, item.data);
    return option;
  }
  function datalistToItem(option, selectedValue) {
    return {
      value: option.value,
      label: option.label || option.value,
      disabled: option.disabled,
      selected: selectedValue === option.value,
      group: "",
      option,
      data: { ...option.dataset }
    };
  }
  function groupFor(select, label, { groupNode = null, disabled = false } = {}) {
    if (groupNode) {
      if (groupNode.parentNode !== select)
        select.append(groupNode);
      return groupNode;
    }
    for (const child of select.children) {
      if (child instanceof HTMLOptGroupElement && child.label === label)
        return child;
    }
    const group = document.createElement("optgroup");
    group.label = label;
    if (disabled)
      group.disabled = true;
    select.append(group);
    return group;
  }
  function appendGrouped(select, option, groupLabel, groupNode = null, disabled = false) {
    if (!groupLabel) {
      select.append(option);
      return;
    }
    groupFor(select, groupLabel, { groupNode, disabled }).append(option);
  }
  function readSourceItems(combobox) {
    const { source, isSelect, options, datalist } = combobox;
    if (isSelect) {
      return Array.from(selectSourceOf(combobox).options).filter((option) => option.value || options.allowEmptyOption).map((option) => optionToItem(option));
    }
    if (!datalist)
      return [];
    return Array.from(datalist.options).map((option) => datalistToItem(option, source.value));
  }
  function findOptionByValue(combobox, value) {
    if (!combobox.isSelect)
      return null;
    const select = selectSourceOf(combobox);
    return Array.from(select.options).find((option) => option.value === String(value)) || null;
  }
  function findSelectableOption(combobox, value) {
    if (!combobox.isSelect)
      return null;
    const wanted = String(value);
    return Array.from(selectSourceOf(combobox).options).find((option) => option.value === wanted && !isOptionDisabled(option) && (combobox.isMultiple && option.selected) === false) || null;
  }
  function findCreateMatch(combobox, label) {
    const lookup = normalize(label);
    let unavailable = null;
    for (const item of readSourceItems(combobox)) {
      if (normalize(item.value) !== lookup && normalize(item.label) !== lookup)
        continue;
      if (!item.disabled && !(combobox.isMultiple && item.selected))
        return item;
      if (!unavailable || unavailable.disabled && !item.disabled)
        unavailable = item;
    }
    return unavailable;
  }
  function fieldsFor(combobox) {
    const { labelField, valueField } = combobox.options;
    return labelField || valueField ? { labelField, valueField } : null;
  }
  function replaceCatalogue(combobox, normalized, { preserveSelected = combobox.isSelect } = {}) {
    const { isSelect, isMultiple, options, datalist } = combobox;
    if (isSelect) {
      const select = selectSourceOf(combobox);
      const preserved = preserveSelected ? Array.from(select.selectedOptions) : [];
      const preservedSet = new Set(preserved);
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
          data: { ...option.dataset }
        };
      });
      const groupDisabled = new Map;
      for (const group of select.querySelectorAll("optgroup"))
        groupDisabled.set(group.label, group.disabled);
      const emptyOption = Array.from(select.options).find((option) => !option.value);
      for (const group of select.querySelectorAll("optgroup"))
        group.replaceChildren();
      select.replaceChildren();
      const catalog = [...preservedItems, ...normalized];
      const groups = new Map;
      const groupForCatalogue = (label, groupNode) => {
        if (groupNode) {
          if (groupNode.parentNode !== select)
            select.append(groupNode);
          if (!groups.has(label))
            groups.set(label, groupNode);
          return groupNode;
        }
        let group = groups.get(label);
        if (!group) {
          group = document.createElement("optgroup");
          group.label = label;
          if (groupDisabled.get(label))
            group.disabled = true;
          select.append(group);
          groups.set(label, group);
        }
        return group;
      };
      if (emptyOption && !isMultiple && !preservedSet.has(emptyOption))
        select.append(emptyOption);
      for (const item of catalog) {
        const groupLabel = item.group || "";
        if (item.option instanceof HTMLOptionElement) {
          const groupNode = item.groupNode ?? null;
          if (groupLabel)
            groupForCatalogue(groupLabel, groupNode).append(item.option);
          else
            select.append(item.option);
          continue;
        }
        if (!item.value && !options.allowEmptyOption)
          continue;
        const option = new Option(item.label, item.value, Boolean(item.selected), Boolean(item.selected));
        applyItemToOption(option, item);
        if (groupLabel)
          groupForCatalogue(groupLabel, null).append(option);
        else
          select.append(option);
      }
      return preservedSet;
    }
    if (!datalist)
      return null;
    datalist.replaceChildren();
    for (const item of normalized) {
      const option = document.createElement("option");
      option.value = item.value;
      if (item.label !== item.value)
        option.label = item.label;
      if (item.data)
        Object.assign(option.dataset, item.data);
      datalist.append(option);
    }
    return null;
  }
  function appendCatalogOption(combobox, item) {
    const source = selectSourceOf(combobox);
    const adopted = item.option instanceof HTMLOptionElement;
    const option = adopted ? item.option : new Option(item.label, item.value, false, false);
    if (!adopted)
      applyItemToOption(option, item);
    if (option.closest("select") !== source) {
      option.selected = false;
      appendGrouped(source, option, item.group || "");
    }
    return option;
  }

  // src/combobox.js
  var instances = new WeakMap;
  var uid = 0;
  var defaultChipClass = "";
  var openCombobox = null;
  var DEFAULTS = {
    create: false,
    allowEmptyOption: false,
    placeholder: "Search…",
    chipClass: "",
    messages: DEFAULT_MESSAGES,
    match: "includes",
    searchFields: ["label"],
    minChars: 0,
    load: null,
    loadOnEmpty: false,
    shouldLoad: null,
    debounce: 200,
    createFilter: null,
    maxItems: 0,
    maxOptions: 0,
    separators: [],
    tokenize: null,
    closeOnSelect: undefined,
    createOnBlur: false,
    autoselectFirst: false,
    tabSelect: false,
    toggleSelected: false,
    labelField: undefined,
    valueField: undefined,
    selectionOrder: "source",
    coordinateSpace: "viewport",
    sort: null,
    score: null,
    filter: null,
    render: {},
    anchor: null
  };
  function mirrorDisabled(control, disabled) {
    control.disabled = false;
    control.disabled = disabled && !control.matches(":disabled");
  }
  function supportsModernCombobox() {
    return typeof HTMLElement.prototype.showPopover === "function" && typeof HTMLElement.prototype.hidePopover === "function";
  }
  function emit(target, type, detail = {}, { cancelable = false } = {}) {
    const event = new CustomEvent(type, {
      bubbles: true,
      cancelable,
      detail
    });
    if (hasOwn(detail, "query")) {
      Object.defineProperty(event, "query", {
        configurable: true,
        enumerable: true,
        value: detail.query
      });
    }
    target.dispatchEvent(event);
    return event;
  }
  function isThenable(value) {
    return value != null && typeof value.then === "function";
  }
  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    });
  }
  function captureAttributes(element, names) {
    const original = new Map(names.map((name) => [name, element.getAttribute(name)]));
    return {
      restore() {
        for (const [name, value] of original) {
          if (value === null)
            element.removeAttribute(name);
          else
            element.setAttribute(name, value);
        }
      }
    };
  }
  var INPUT_ATTRS = [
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
    "style"
  ];
  var SOURCE_ATTRS = ["aria-hidden", "tabindex", "aria-invalid"];

  class Combobox {
    static supported = supportsModernCombobox();
    #suppressFocusOpen = false;
    #suppressInputEvent = false;
    #sourceChangeEvents = new Set;
    #tokenBatchActive = false;
    #creationActive = false;
    #editEpoch = 0;
    #commitEpoch = 0;
    #pendingResets = 0;
    #closeEpoch = 0;
    #searchEpoch = 0;
    #boundLabelClicks = new WeakSet;
    #wrappedLabelCopy = null;
    #splitTokens = prepareTokenSplitter([]);
    #original;
    #chipOptions = new WeakMap;
    #picker = null;
    #abortController = new AbortController;
    #activeIndex = -1;
    #filteredItems = Object.freeze([]);
    #resultSession = null;
    #selectionOrder = [];
    #creating = false;
    #query = "";
    #composing = false;
    static getDefaultMessages() {
      return getDefaultMessages();
    }
    static setDefaultMessages(messages) {
      setDefaultMessages(messages);
    }
    static setDefaultChipClass(value) {
      defaultChipClass = String(value ?? "");
    }
    static init(rootOrSelector = document, selectorOrOptions = null, maybeOptions = {}) {
      const targets = [];
      let options = {};
      const isNode = (value) => value instanceof Node;
      const picks = (value) => value !== null && typeof value === "object" && !isNode(value) && !Array.isArray(value) ? value : {};
      if (typeof rootOrSelector === "string") {
        targets.push(...document.querySelectorAll(rootOrSelector));
        options = picks(selectorOrOptions);
      } else if (isNode(rootOrSelector)) {
        const root = rootOrSelector;
        if (typeof selectorOrOptions === "string") {
          targets.push(...root.querySelectorAll(selectorOrOptions));
          options = maybeOptions;
        } else {
          options = picks(selectorOrOptions);
        }
      } else {
        targets.push(...Array.from(rootOrSelector ?? []));
        options = picks(selectorOrOptions);
      }
      const instances = [];
      for (const element of targets) {
        if (!(element instanceof HTMLInputElement || element instanceof HTMLSelectElement))
          continue;
        const instance = Combobox.getOrCreateInstance(element, options);
        if (instance && !instances.includes(instance))
          instances.push(instance);
      }
      return instances;
    }
    static getInstance(element) {
      return instances.get(element) ?? null;
    }
    static getOrCreateInstance(element, options = {}) {
      return Combobox.getInstance(element) ?? new Combobox(element, options);
    }
    constructor(element, options = {}) {
      if (!(element instanceof HTMLInputElement || element instanceof HTMLSelectElement)) {
        throw new TypeError("Combobox expects an input or select element");
      }
      instances.get(element)?.dispose();
      this.source = element;
      this.isSelect = element instanceof HTMLSelectElement;
      this.isMultiple = this.isSelect && element.multiple;
      this.#selectionOrder = this.isSelect ? Array.from(this.#selectSource().selectedOptions) : [];
      this.id = ++uid;
      this.mode = options.mode === "fallback" || !Combobox.supported ? "fallback" : "enhanced";
      const resolvedOptions = {
        ...DEFAULTS,
        chipClass: defaultChipClass,
        ...options,
        messages: {
          ...getDefaultMessages(),
          ...options.messages || {}
        },
        render: {
          ...DEFAULTS.render,
          ...options.render || {}
        }
      };
      resolvedOptions.chipClass = String(resolvedOptions.chipClass ?? "");
      if (!["document", "viewport"].includes(resolvedOptions.coordinateSpace)) {
        resolvedOptions.coordinateSpace = "viewport";
      }
      resolvedOptions.messages = Object.freeze({ ...resolvedOptions.messages });
      resolvedOptions.render = Object.freeze({ ...resolvedOptions.render });
      resolvedOptions.separators = Object.freeze([...resolvedOptions.separators]);
      resolvedOptions.searchFields = Array.isArray(resolvedOptions.searchFields) ? Object.freeze([...resolvedOptions.searchFields]) : resolvedOptions.searchFields;
      this.options = Object.freeze(resolvedOptions);
      this.#splitTokens = prepareTokenSplitter(this.options.separators);
      this.#original = {
        filterInputPlaceholder: null,
        inventedLabels: [],
        inputAccessible: null,
        optionMarkers: new WeakMap,
        inputSnapshot: null,
        sourceSnapshot: null
      };
      this.fallbackControl = null;
      this.control = null;
      this.anchor = null;
      this.input = null;
      this.chips = null;
      this.datalist = null;
      if (this.mode === "fallback") {
        this.#initFallback();
      } else {
        try {
          const view = element instanceof HTMLSelectElement ? this.#enhanceSelect(element) : this.#enhanceInput(element);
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
            mountAfter: view.control || view.input
          });
          this.#inputEl().setAttribute("role", "combobox");
          this.#inputEl().setAttribute("aria-autocomplete", "list");
          this.#inputEl().setAttribute("aria-expanded", "false");
          this.#inputEl().setAttribute("aria-controls", this.#picker.listbox.id);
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
    #selectSource() {
      return selectSourceOf(this);
    }
    #inputEl() {
      return this.input;
    }
    #popoverEl() {
      return this.popover;
    }
    #listEl() {
      return this.listbox;
    }
    #statusEl() {
      return this.status;
    }
    #chipsEl() {
      return this.chips;
    }
    #initFallback() {
      if (!this.isSelect || !this.options.create)
        return;
      const control = document.createElement("div");
      control.className = "cb-fallback-create";
      const input = document.createElement("input");
      input.type = "text";
      input.className = "cb-fallback-input";
      input.placeholder = this.options.placeholder ?? "";
      input.autocomplete = "off";
      input.setAttribute("aria-label", this.options.placeholder?.trim() || this.options.messages.add?.trim() || DEFAULT_MESSAGES.add);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "cb-fallback-add";
      button.textContent = this.options.messages.add ?? "Add";
      const add = async () => {
        const label = input.value.trim();
        if (!label || this.#isLocked())
          return;
        await this.#create(label, { input, fallback: true });
      };
      input.addEventListener("input", () => {
        this.#editEpoch++;
      }, {
        signal: this.#abortController.signal
      });
      button.addEventListener("click", add, { signal: this.#abortController.signal });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          add();
        }
      }, { signal: this.#abortController.signal });
      control.append(input, button);
      this.source.after(control);
      this.fallbackControl = control;
      this.input = input;
      this.#syncFallbackDisabled();
    }
    #syncFallbackDisabled() {
      if (!this.fallbackControl)
        return;
      const disabled = this.source.matches(":disabled");
      for (const control of this.fallbackControl.querySelectorAll("input, button")) {
        mirrorDisabled(control, disabled);
      }
    }
    #enhanceInput(source) {
      const listId = source.getAttribute("list");
      if (!listId)
        throw new TypeError("Input combobox expects an input with a datalist");
      const datalist = document.getElementById(listId);
      if (!(datalist instanceof HTMLDataListElement)) {
        throw new TypeError(`No datalist found for #${listId}`);
      }
      const inputSnapshot = captureAttributes(source, INPUT_ATTRS);
      if (!source.placeholder)
        source.placeholder = this.options.placeholder ?? "";
      source.removeAttribute("list");
      if (!source.hasAttribute("autocomplete"))
        source.autocomplete = "off";
      source.classList.add("cb-text-control");
      return {
        control: null,
        input: source,
        chips: null,
        datalist,
        inputSnapshot,
        sourceSnapshot: null
      };
    }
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
      if (!input.hasAttribute("autocomplete"))
        input.autocomplete = "off";
      input.spellcheck = false;
      input.removeAttribute("name");
      if (!input.placeholder)
        input.placeholder = this.options.placeholder ?? "";
      this.#copyAccessibleName(input);
      control.append(input);
      source.after(control);
      return {
        control,
        input,
        chips,
        datalist: null,
        inputSnapshot,
        sourceSnapshot
      };
    }
    #resolveFilterInput() {
      let input = null;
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
      return { input: document.createElement("input"), inputSnapshot: null };
    }
    #copyAccessibleName(input) {
      const attributes = ["aria-labelledby", "aria-label", "aria-required", "aria-describedby"];
      if (!this.#original.inputAccessible) {
        this.#original.inputAccessible = new Map(attributes.map((attribute) => [attribute, input.getAttribute(attribute)]));
      } else {
        for (const { label, id } of this.#original.inventedLabels) {
          if (label.id === id)
            label.removeAttribute("id");
        }
        this.#original.inventedLabels = [];
        for (const [attribute, value] of this.#original.inputAccessible) {
          if (value === null)
            input.removeAttribute(attribute);
          else
            input.setAttribute(attribute, value);
        }
      }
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
      if (this.source.required)
        input.setAttribute("aria-required", "true");
      const describedBy = this.source.getAttribute("aria-describedby");
      if (describedBy) {
        input.setAttribute("aria-describedby", describedBy);
      }
    }
    #wrappingLabelText(label) {
      const parts = [];
      const visit = (parent) => {
        for (const child of parent.childNodes) {
          if (child === this.source || child === this.control || child === this.popover)
            continue;
          if (child.nodeType === Node.TEXT_NODE) {
            parts.push(child.nodeValue ?? "");
            continue;
          }
          if (!(child instanceof Element))
            continue;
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
    #copyLabeledNames(input) {
      const explicitLabels = [];
      if (this.source.id) {
        explicitLabels.push(...document.querySelectorAll(`label[for="${CSS.escape(this.source.id)}"]`));
      }
      const wrapped = this.source.closest("label");
      const seen = new Set;
      const boundLabels = [...explicitLabels, ...wrapped ? [wrapped] : []].filter((label) => {
        if (seen.has(label))
          return false;
        seen.add(label);
        return true;
      });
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
      if (labelIds.length)
        input.setAttribute("aria-labelledby", labelIds.join(" "));
      for (const label of boundLabels) {
        if (this.#boundLabelClicks.has(label))
          continue;
        this.#boundLabelClicks.add(label);
        label.addEventListener("click", (event) => {
          if (this.popover && event.composedPath().includes(this.popover))
            return;
          event.preventDefault();
          this.#inputEl().focus();
        }, { signal: this.#abortController.signal });
      }
    }
    #sourceItems() {
      return readSourceItems(this);
    }
    #items() {
      const session = this.#resultSession;
      if (!session)
        return this.#sourceItems();
      if (!session.items)
        return [];
      if (!this.isSelect)
        return session.items;
      const byValue = new Map;
      for (const option of this.#selectSource().options) {
        if (!byValue.has(option.value))
          byValue.set(option.value, option);
      }
      return session.items.map((item) => {
        const option = item.option || byValue.get(item.value) || null;
        return { ...item, selected: option?.selected ?? false, option };
      });
    }
    #fields() {
      return fieldsFor(this);
    }
    get visibleItems() {
      return visibleItemsFor(this);
    }
    get busy() {
      return this.loading || this.#creating;
    }
    get activeIndex() {
      return this.#activeIndex;
    }
    get filteredItems() {
      return this.#filteredItems;
    }
    get results() {
      return this.#resultSession?.items ?? null;
    }
    get selectionOrder() {
      return [...this.#selectionOrder];
    }
    get nextCursor() {
      return this.#resultSession?.cursor ?? null;
    }
    get loading() {
      return this.#resultSession?.loading ?? false;
    }
    get creating() {
      return this.#creating;
    }
    get loadError() {
      return this.#resultSession?.error ?? null;
    }
    get query() {
      return this.#query;
    }
    get composing() {
      return this.#composing;
    }
    get disposed() {
      return this.#abortController.signal.aborted;
    }
    get signal() {
      return this.#abortController.signal;
    }
    setSelectionOrder(order) {
      this.#selectionOrder = order;
    }
    get popover() {
      return this.#picker?.popover ?? null;
    }
    get listbox() {
      return this.#picker?.listbox ?? null;
    }
    get status() {
      return this.#picker?.status ?? null;
    }
    setResults(items) {
      const wasLoading = this.loading;
      this.#searchEpoch++;
      this.#resultSession?.controller?.abort();
      this.#resultSession = {
        query: this.#query,
        controller: null,
        items: Object.freeze(Array.from(items || [], (item) => toItem(item, this.#fields())).filter((item) => item !== null)),
        cursor: null,
        loading: false,
        error: null
      };
      if (wasLoading && this.#alive())
        this.#applyFilter(this.#query);
      return this;
    }
    clearResults() {
      this.#searchEpoch++;
      this.#resultSession?.controller?.abort();
      this.#resultSession = null;
      return this;
    }
    #deactivateRemoteMetadata() {
      const session = this.#resultSession;
      if (!session)
        return;
      session.controller?.abort();
      this.#resultSession = session.items ? {
        query: this.#query,
        controller: null,
        items: session.items,
        cursor: null,
        loading: false,
        error: null
      } : null;
    }
    #findOption(value) {
      return findOptionByValue(this, value);
    }
    #findSelectableOption(value) {
      return findSelectableOption(this, value);
    }
    #findCreateMatch(label) {
      return findCreateMatch(this, label);
    }
    setOptions(items, { preserveSelected = this.isSelect } = {}) {
      const normalized = Array.from(items || [], (item) => toItem(item, this.#fields())).filter((item) => item !== null);
      const preserved = replaceCatalogue(this, normalized, { preserveSelected });
      if (preserved)
        this.#reconcileSelectionOrder(preserved);
      this.clearResults();
      if (this.mode === "enhanced")
        this.refresh();
      return this;
    }
    sync() {
      this.clearResults();
      this.refresh();
      return this;
    }
    #anchorEl() {
      return this.anchor || this.control || this.#inputEl();
    }
    #bind() {
      const signal = this.#abortController.signal;
      const input = this.#inputEl();
      for (const type of ["focus", "input", "compositionstart", "compositionend", "keydown", "blur"]) {
        input.addEventListener(type, this, { signal });
      }
      this.#listEl().addEventListener("mousedown", (event) => event.preventDefault(), { signal });
      this.#listEl().addEventListener("pointermove", this, { signal });
      this.#listEl().addEventListener("click", this, { signal });
      if (this.chips) {
        this.chips.addEventListener("keydown", this, { signal });
        this.chips.addEventListener("click", this, { signal });
        this.chips.addEventListener("mousedown", (event) => {
          if (event.target.closest(".cb-chip-remove")) {
            event.preventDefault();
          }
        }, { signal });
      }
      this.control?.addEventListener("click", this, { signal });
      document.addEventListener("pointerdown", (event) => {
        if (!this.isOpen())
          return;
        const path = event.composedPath();
        if (path.includes(this.#anchorEl()) || path.includes(this.#popoverEl()))
          return;
        this.hide();
      }, { capture: true, signal });
      this.#popoverEl().addEventListener("toggle", (event) => {
        const open = event.newState === "open";
        this.#inputEl().setAttribute("aria-expanded", String(open));
        emit(this.source, open ? "combobox:open" : "combobox:close", { combobox: this });
        if (!open) {
          this.#closeEpoch++;
          if (openCombobox === this)
            openCombobox = null;
          this.#picker?.stop();
          this.#setActive(-1);
          if (this.isSelect && !this.isMultiple)
            this.#syncSingleLabel();
        }
      }, { signal });
      if (this.isSelect) {
        this.source.addEventListener("change", (event) => {
          if (!this.#sourceChangeEvents.has(event))
            this.refresh();
        }, { signal });
        this.source.addEventListener("focus", () => this.#inputEl().focus(), { signal });
        if (this.isMultiple && this.options.selectionOrder === "selected") {
          document.addEventListener("formdata", (event) => {
            if (event.target !== this.source.form)
              return;
            if (this.source.matches(":disabled"))
              return;
            const name = this.source.name;
            if (!name)
              return;
            const ordered = [];
            for (const option of this.#selectedOptionsInOrder()) {
              if (!isOptionDisabled(option))
                ordered.push(option.value);
            }
            const pending = [];
            for (const option of this.#selectSource().selectedOptions) {
              if (!isOptionDisabled(option))
                pending.push(option.value);
            }
            const rest = [];
            for (const value of event.formData.getAll(name)) {
              const at = pending.indexOf(value);
              if (at >= 0)
                pending.splice(at, 1);
              else
                rest.push(value);
            }
            event.formData.delete(name);
            for (const value of ordered)
              event.formData.append(name, value);
            for (const value of rest)
              event.formData.append(name, value);
          }, { capture: true, signal });
        }
        this.source.addEventListener("invalid", (event) => {
          event.preventDefault();
          this.#inputEl().setAttribute("aria-invalid", "true");
          const form = this.source.form;
          if (form) {
            for (const control of form.elements) {
              if (control === this.source)
                break;
              if (!control.willValidate)
                continue;
              if (control.matches(":invalid"))
                return;
            }
          }
          this.#inputEl().focus();
        }, { signal });
      }
      document.addEventListener("reset", (event) => {
        if (event.target !== this.source.form)
          return;
        this.#pendingResets++;
        let resetSettled = false;
        const settleReset = () => {
          if (resetSettled)
            return;
          resetSettled = true;
          this.#pendingResets--;
        };
        queueMicrotask(() => {
          if (!this.#alive())
            return;
          if (event.defaultPrevented)
            settleReset();
        });
        setTimeout(() => {
          if (!this.#alive())
            return;
          if (event.defaultPrevented) {
            settleReset();
            return;
          }
          this.#commitEpoch++;
          this.clearResults();
          if (this.isSelect) {
            this.#selectionOrder = Array.from(this.#selectSource().selectedOptions);
            this.#inputEl().value = "";
          }
          this.#query = this.isSelect ? "" : this.source.value;
          this.refresh();
          settleReset();
        });
      }, { capture: true, signal });
    }
    handleEvent(event) {
      if (event.currentTarget === this.#inputEl())
        return this.#onInputEvent(event);
      if (event.currentTarget === this.control)
        return this.#onControlEvent(event);
      if (event.currentTarget === this.#listEl())
        return this.#onListboxEvent(event);
      if (event.currentTarget === this.chips)
        return this.#onChipsEvent(event);
    }
    #onInputEvent(event) {
      switch (event.type) {
        case "focus": {
          if (this.#suppressFocusOpen)
            return;
          if (this.#isLocked())
            return;
          if (this.isSelect && !this.isMultiple && this.#selectSource().selectedOptions.length)
            this.#inputEl().select();
          const query = this.isSelect && !this.isMultiple ? "" : this.#inputEl().value;
          this.search(query, { show: true, reason: "focus" });
          return;
        }
        case "input": {
          if (this.#suppressInputEvent)
            return;
          this.#editEpoch++;
          const inputEvent = event;
          if (this.isMultiple && !inputEvent.isComposing && this.#separatorsActive()) {
            this.#handleTokenInput();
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
          return this.#onInputKeyDown(event);
        case "blur":
          return this.#onInputBlur();
      }
    }
    #onControlEvent(event) {
      const target = event.target;
      if (target.closest("button"))
        return;
      this.#inputEl().focus();
    }
    #onListboxEvent(event) {
      const target = event.target;
      if (event.type === "pointermove") {
        const option = target.closest(".cb-option[data-index]");
        if (option)
          this.#setActive(Number(option.dataset.index));
        return;
      }
      if (event.type === "click") {
        const option = target.closest(".cb-option");
        if (!option)
          return;
        event.preventDefault();
        if (this.#isLocked())
          return;
        if (option.classList.contains("cb-create")) {
          const query = this.#inputEl().value.trim();
          if (query && this.#mayConsume(query)) {
            this.#create(query, { input: this.#inputEl() });
          }
          return;
        }
        const item = this.visibleItems[Number(option.dataset.index)];
        if (item)
          this.#activateItem(item);
      }
    }
    #activateItem(item) {
      if (this.#toggleSelected(item))
        return;
      const keepQuery = this.isMultiple && this.options.toggleSelected;
      this.#selectItem(item, {
        keepQuery,
        retirePendingLoad: !keepQuery
      });
    }
    #claimTokenCommit(event) {
      if (!this.isMultiple || !this.#separatorsActive())
        return false;
      const tokenCommit = this.#resolveTokenCommit();
      if (!tokenCommit)
        return false;
      event.preventDefault();
      this.#commitEnterTokens(tokenCommit);
      return true;
    }
    #activateCurrent() {
      const active = this.visibleItems[this.#activeIndex];
      if (active) {
        this.#activateItem(active);
        return true;
      }
      const label = this.#inputEl().value;
      if (!this.#mayConsume(label))
        return false;
      this.#create(label.trim(), { input: this.#inputEl() });
      return true;
    }
    #focusInputWithoutReopen() {
      this.#suppressFocusOpen = true;
      try {
        this.#inputEl().focus();
      } finally {
        this.#suppressFocusOpen = false;
      }
    }
    #onChipsEvent(event) {
      const target = event.target;
      if (event.type === "click") {
        const remove = target.closest(".cb-chip-remove");
        if (!remove)
          return;
        if (this.#isLocked())
          return;
        const chip = remove.closest(".cb-chip");
        if (!chip)
          return;
        const option = this.#chipOptions.get(chip);
        if (this.remove(option ?? chip.dataset.value ?? ""))
          this.#focusInputWithoutReopen();
        return;
      }
      if (event.type === "keydown") {
        const chip = target.closest(".cb-chip");
        if (!chip)
          return;
        const option = this.#chipOptions.get(chip);
        const item = option ? this.getSelectedItems().find((entry) => entry.option === option) || optionToItem(option) : { value: chip.dataset.value ?? "", label: chip.dataset.value ?? "" };
        this.#onChipKeyDown(event, item);
      }
    }
    #onInputBlur() {
      queueMicrotask(async () => {
        if (!this.#alive())
          return;
        let creationFinalized = false;
        const active = document.activeElement;
        const stillInside = active === this.#inputEl() || (this.#popoverEl()?.contains(active) ?? false) || this.anchor && active && this.anchor.contains(active) || this.control && active && this.control.contains(active);
        if (stillInside)
          return;
        if (this.isOpen() || this.options.createOnBlur) {
          if (this.isSelect && this.isMultiple && this.options.createOnBlur && !this.#composing && !this.#isLocked()) {
            const value = this.#inputEl().value;
            const edit = this.#editEpoch;
            if (this.#separatorsActive()) {
              const result = await this.#tryProcessTokens(this.#inputEl().value, {
                final: true,
                leaving: true
              });
              if (this.#alive() && edit === this.#editEpoch && this.#inputEl().value === value && result) {
                this.#inputEl().value = result.rest;
              }
            } else if (value.trim() && this.#mayConsume(value.trim())) {
              const creationAuthority = this.#captureAuthority();
              const outcome = await this.#create(value.trim(), { input: this.#inputEl(), leaving: true });
              if (outcome) {
                if (outcome.commitEpoch !== this.#commitEpoch)
                  return;
                creationFinalized = outcome.kind === "created" || outcome.kind === "selected";
              } else if (!creationAuthority()) {
                return;
              }
            }
            if (!this.#alive() || edit !== this.#editEpoch)
              return;
            if (!creationFinalized)
              this.refresh();
          }
          if (this.isSelect && !this.isMultiple)
            this.#syncSingleLabel();
          if (!creationFinalized)
            this.hide();
        }
      });
    }
    #onInputKeyDown(event) {
      if (event.isComposing || this.#composing)
        return;
      if (this.#isLocked()) {
        if ((event.key === "Escape" || event.key === "Tab") && this.isOpen()) {
          if (event.key === "Escape")
            event.preventDefault();
          this.hide();
          return;
        }
        if (event.key !== "ArrowLeft")
          return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (!this.isOpen())
          this.search(this.#inputEl().value, { show: true, reason: "keyboard" });
        this.#moveActive(1);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (!this.isOpen())
          this.search(this.#inputEl().value, { show: true, reason: "keyboard" });
        this.#moveActive(-1);
        return;
      }
      if (event.key === "PageUp" || event.key === "PageDown") {
        event.preventDefault();
        if (!this.isOpen())
          this.search(this.#inputEl().value, { show: true, reason: "keyboard" });
        const down = event.key === "PageDown";
        const base = this.#activeIndex < 0 ? down ? -1 : 0 : this.#activeIndex;
        const distance = base + (down ? this.#pageSize() : -this.#pageSize());
        this.#setActive(this.#nearestSelectable(distance, down ? 1 : -1));
        return;
      }
      if (event.key === "Enter" && this.isOpen()) {
        if (this.#claimTokenCommit(event))
          return;
        if (this.#activateCurrent())
          event.preventDefault();
        return;
      }
      if (event.key === "Tab" && this.isOpen()) {
        if (this.options.tabSelect) {
          if (this.#claimTokenCommit(event))
            return;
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
          chips[chips.length - 1].focus();
          return;
        }
      }
      if (event.key === "Backspace" && this.isMultiple && !this.#inputEl().value && this.#selectSource().selectedOptions.length) {
        const selected = this.#selectedOptionsInOrder();
        const last = selected[selected.length - 1];
        if (last && !isOptionDisabled(last)) {
          event.preventDefault();
          this.remove(last);
        }
      }
    }
    async search(query = "", { show = false, reason = "api" } = {}) {
      if (this.mode !== "enhanced" || !this.#alive())
        return;
      const searchEpoch = ++this.#searchEpoch;
      this.#query = String(query ?? "");
      const closeEpoch = this.#closeEpoch;
      const canShow = () => show && closeEpoch === this.#closeEpoch && !this.#pendingResets;
      this.#deactivateRemoteMetadata();
      const before = emit(this.#inputEl(), "beforefilter", {
        query: this.#query,
        combobox: this,
        source: this.source,
        reason
      }, { cancelable: true });
      if (before.defaultPrevented || !this.#alive() || this.#pendingResets)
        return;
      if (this.#shouldLoad(this.#query)) {
        await this.#load(this.#query, { debounce: reason === "input", show: canShow });
        if (!this.#alive() || searchEpoch !== this.#searchEpoch || this.#pendingResets)
          return;
      } else {
        if (typeof this.options.load === "function")
          this.clearResults();
      }
      this.#applyFilter(this.#query);
      this.#notifyFilter({ show: canShow() });
    }
    setQuery(value, { show = true, reason = "api" } = {}) {
      const query = String(value ?? "");
      if (this.mode === "fallback") {
        this.#query = query;
        if (!this.isSelect)
          this.source.value = query;
        return Promise.resolve();
      }
      this.#inputEl().value = query;
      return this.search(query, { show, reason });
    }
    clearQuery({ show = false, reason = "api" } = {}) {
      return this.setQuery("", { show, reason });
    }
    applyFilter(query = "", { show = false } = {}) {
      if (this.mode !== "enhanced" || !this.#alive())
        return this;
      this.#query = String(query ?? "");
      this.#applyFilter(this.#query);
      this.#notifyFilter({ show, manual: true });
      return this;
    }
    #shouldLoad(query) {
      return shouldLoadRemote(this, query);
    }
    async #load(query, { cursor = null, append = false, debounce = false, show = () => false } = {}) {
      if (!this.#alive())
        return false;
      let session = this.#resultSession;
      if (!append || !session || session.query !== query) {
        session?.controller?.abort();
        session = {
          query,
          controller: null,
          items: null,
          cursor: null,
          loading: false,
          error: null
        };
        this.#resultSession = session;
      }
      session.controller?.abort();
      const controller = new AbortController;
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
      const before = emit(this.source, "combobox:beforeload", {
        query,
        cursor,
        combobox: this,
        signal
      }, { cancelable: true });
      if (before.defaultPrevented || signal.aborted || !current() || !this.#alive() || this.#pendingResets) {
        if (before.defaultPrevented && !session.items && current())
          this.#resultSession = null;
        return false;
      }
      session.loading = true;
      this.#renderList();
      if (show())
        this.show();
      try {
        const result = await this.options.load(query, {
          signal,
          cursor,
          combobox: this,
          source: this.source,
          input: this.#inputEl()
        });
        if (signal.aborted || !current() || !this.#alive() || this.#pendingResets)
          return false;
        const items = Array.isArray(result) ? result : result?.items;
        if (items) {
          const merged = append && session.items ? [...session.items, ...items] : items;
          session.items = Object.freeze(Array.from(merged, (item) => toItem(item, this.#fields())).filter((item) => item !== null));
        }
        session.cursor = Array.isArray(result) ? null : result?.cursor ?? null;
        emit(this.source, "combobox:load", {
          query,
          combobox: this,
          result
        });
        return true;
      } catch (error) {
        const caught = error;
        if (signal.aborted || !current() || !this.#alive() || this.#pendingResets || caught?.name === "AbortError")
          return false;
        session.error = caught;
        emit(this.source, "combobox:loaderror", {
          query,
          combobox: this,
          error: caught
        });
        return false;
      } finally {
        if (this.#resultSession === session && session.controller === controller)
          session.loading = false;
      }
    }
    #writeFilteredMarker(option, filtered) {
      if (!this.#original.optionMarkers.has(option)) {
        this.#original.optionMarkers.set(option, {
          filtered: option.getAttribute("data-filtered")
        });
      }
      if (option.hasAttribute("data-filtered") !== filtered)
        option.toggleAttribute("data-filtered", filtered);
    }
    #applyFilter(query) {
      const items = this.#items();
      const visible = Object.freeze(computeFilteredItems(this, items, query));
      this.#filteredItems = visible;
      const visibleOptions = new Set(visible.map((item) => item.option));
      for (const item of items) {
        if (!item.option)
          continue;
        this.#writeFilteredMarker(item.option, !visibleOptions.has(item.option));
      }
      this.#renderList();
      this.#setActive(this.options.autoselectFirst ? this.visibleItems.findIndex((item) => !item.disabled) : -1);
    }
    #notifyFilter({ show = false, manual = false } = {}) {
      if (show)
        this.show();
      if (!this.#alive())
        return;
      emit(this.#inputEl(), "filter", {
        query: this.#query,
        combobox: this,
        items: this.#filteredItems,
        source: this.source,
        ...manual ? { manual: true } : {}
      });
    }
    #canCreate(label, input) {
      const value = String(label ?? "").trim();
      if (!this.isSelect || !this.options.create || !value)
        return false;
      if (this.#isAtMaxItems())
        return false;
      if (typeof this.options.createFilter === "function") {
        return this.options.createFilter(value, { combobox: this, source: this.source, input }) !== false;
      }
      return true;
    }
    #isAtMaxItems() {
      return this.options.maxItems > 0 && this.isSelect && this.isMultiple && this.#selectSource().selectedOptions.length >= this.options.maxItems;
    }
    #mayConsume(label) {
      const value = String(label ?? "").trim();
      if (!value)
        return false;
      const existing = this.#findCreateMatch(value);
      if (existing && !existing.disabled && existing.option?.selected)
        return true;
      return this.#canCreate(value, this.#inputEl());
    }
    #projectLocalSelectFilter({ show = true } = {}) {
      ++this.#searchEpoch;
      this.#deactivateRemoteMetadata();
      const closeEpoch = this.#closeEpoch;
      const projected = this.#filteredItems;
      const before = emit(this.#inputEl(), "beforefilter", {
        query: this.#query,
        combobox: this,
        source: this.source,
        reason: "select"
      }, { cancelable: true });
      if (!this.#alive())
        return;
      if (!before.defaultPrevented && typeof this.options.load === "function")
        this.clearResults();
      if (this.#filteredItems === projected)
        this.#applyFilter(this.#query);
      if (before.defaultPrevented || this.#pendingResets)
        return;
      this.#notifyFilter({ show: show && closeEpoch === this.#closeEpoch });
    }
    #renderList() {
      this.#listEl().replaceChildren();
      this.#statusEl().textContent = "";
      if (this.busy) {
        this.#setActive(-1);
        const rendered = this.options.render.loading?.(this.#query, { combobox: this });
        this.#listEl().append(createStatusRow({ modifier: "cb-loading", content: rendered ?? this.options.messages.loading }));
        this.#statusEl().textContent = this.options.messages.loading ?? "";
        return;
      }
      if (this.loadError) {
        this.#setActive(-1);
        const rendered = this.options.render.error?.(this.#query, { error: this.loadError, combobox: this });
        this.#listEl().append(createStatusRow({ modifier: "cb-error", content: rendered ?? this.options.messages.loadError }));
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
              combobox: this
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
          combobox: this
        });
        (currentGroup || this.#listEl()).append(option);
      }
      if (!this.#filteredItems.length) {
        if (this.#canCreate(this.#inputEl().value, this.#inputEl())) {
          this.#listEl().append(createCreateRow({
            query: this.#inputEl().value.trim(),
            render: this.options.render,
            messages: this.options.messages,
            combobox: this,
            source: this.source,
            input: this.#inputEl()
          }));
        } else {
          const rendered = this.options.render.noResults?.(this.#query, { combobox: this });
          this.#listEl().append(createStatusRow({ content: rendered ?? this.options.messages.noResults }));
          this.#statusEl().textContent = this.options.messages.noResults ?? "";
        }
      }
    }
    #renderChips() {
      const chips = this.#chipsEl();
      if (!chips)
        return;
      chips.replaceChildren();
      const classes = this.options.chipClass.split(/\s+/).filter(Boolean);
      for (const option of this.#selectedOptionsInOrder()) {
        const placeholder = option.disabled && option.hidden;
        if (!option.value && (!this.options.allowEmptyOption || placeholder))
          continue;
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
          input: this.#inputEl()
        });
        this.#chipOptions.set(chip, option);
        chips.append(chip);
      }
    }
    #selectedOptionsInOrder() {
      const selected = Array.from(this.#selectSource().selectedOptions);
      if (this.options.selectionOrder !== "selected" || this.mode !== "enhanced")
        return selected;
      return reconcileSelected(selected, this.#selectionOrder);
    }
    #rememberSelection(option) {
      if (!this.#selectionOrder.includes(option))
        this.#selectionOrder.push(option);
    }
    #reconcileSelectionOrder(preserved) {
      const kept = new Set;
      const order = [];
      for (const option of this.#selectionOrder) {
        if (!preserved.has(option))
          continue;
        order.push(option);
        kept.add(option);
      }
      for (const option of this.#selectSource().selectedOptions) {
        if (kept.has(option))
          continue;
        order.push(option);
        kept.add(option);
      }
      this.#selectionOrder = order;
    }
    #forgetSelection(option) {
      const index = this.#selectionOrder.indexOf(option);
      if (index >= 0)
        this.#selectionOrder.splice(index, 1);
    }
    #onChipKeyDown(event, item) {
      const chips = Array.from(this.#chipsEl()?.querySelectorAll(".cb-chip") || []);
      const current = event.target instanceof HTMLElement ? event.target.closest(".cb-chip") : null;
      const index = current ? chips.indexOf(current) : -1;
      if (event.altKey && index >= 0 && this.options.selectionOrder === "selected" && !this.#isLocked()) {
        const target = event.key === "ArrowLeft" ? index - 1 : event.key === "ArrowRight" ? index + 1 : event.key === "Home" ? 0 : event.key === "End" ? chips.length - 1 : index;
        if (target !== index && target >= 0 && target < chips.length) {
          event.preventDefault();
          this.#reorderChip(item, target);
          return;
        }
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
        event.preventDefault();
        let next = index;
        if (event.key === "ArrowLeft")
          next = Math.max(0, index - 1);
        if (event.key === "ArrowRight")
          next = index + 1;
        if (event.key === "Home")
          next = 0;
        if (event.key === "End")
          next = chips.length - 1;
        if (next >= chips.length)
          this.#inputEl().focus();
        else
          chips[next]?.focus();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        if (this.#isLocked())
          return;
        if (!this.remove(item.option ?? item.value))
          return;
        queueMicrotask(() => {
          const remaining = Array.from(this.#chipsEl()?.querySelectorAll(".cb-chip") || []);
          remaining[Math.min(index, remaining.length - 1)]?.focus();
          if (!remaining.length)
            this.#focusInputWithoutReopen();
        });
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        this.#inputEl().focus();
      }
    }
    #reorderChip(item, target) {
      const identity = item.option ?? item.value;
      if (!this.move(identity, target))
        return;
      const chips = Array.from(this.#chipsEl()?.querySelectorAll(".cb-chip") || []);
      const chip = item.option ? chips.find((candidate) => this.#chipOptions.get(candidate) === item.option) : chips.find((candidate) => candidate.dataset.value === item.value);
      chip?.focus();
      this.#statusEl().textContent = this.options.messages.position?.(item.label, chips.indexOf(chip) + 1, chips.length, { combobox: this, source: this.source, input: this.#inputEl() }) ?? "";
    }
    #moveActive(delta) {
      const visible = this.visibleItems;
      if (!visible.length)
        return;
      let next = this.#activeIndex < 0 ? delta > 0 ? -1 : 0 : this.#activeIndex;
      for (let checked = 0;checked < visible.length; checked++) {
        next = (next + delta + visible.length) % visible.length;
        if (!visible[next].disabled) {
          this.#setActive(next);
          return;
        }
      }
    }
    #nearestSelectable(from, direction) {
      const visible = this.visibleItems;
      const len = visible.length;
      if (!len)
        return -1;
      from = Math.max(0, Math.min(from, len - 1));
      for (let i = from;i >= 0 && i < len; i += direction) {
        if (!visible[i]?.disabled)
          return i;
      }
      if (direction > 0) {
        for (let i = from - 1;i >= 0; i--)
          if (!visible[i]?.disabled)
            return i;
      } else {
        for (let i = from + 1;i < len; i++)
          if (!visible[i]?.disabled)
            return i;
      }
      return -1;
    }
    #pageSize() {
      const first = this.#listEl().querySelector(".cb-option");
      if (!first)
        return 1;
      const row = first.offsetHeight || 48;
      const view = this.#popoverEl().clientHeight || 0;
      return Math.max(1, Math.floor(view / row));
    }
    #setActive(index) {
      const visible = this.visibleItems;
      if (index >= visible.length)
        index = -1;
      this.#activeIndex = index;
      const previous = this.#listEl().querySelector(".cb-option[data-active]");
      const next = index >= 0 ? this.#listEl().querySelector(`.cb-option[data-index="${index}"]`) : null;
      if (previous !== next) {
        previous?.removeAttribute("data-active");
        next?.setAttribute("data-active", "");
        next?.scrollIntoView({ block: "nearest" });
      }
      if (next)
        this.#inputEl().setAttribute("aria-activedescendant", next.id);
      else
        this.#inputEl().removeAttribute("aria-activedescendant");
    }
    #restorePosition({ option, index, scrollTop }) {
      if (instances.get(this.source) !== this || !this.isOpen())
        return;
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
    #positionSnapshot(item) {
      const option = item?.option instanceof HTMLOptionElement ? item.option : null;
      const at = option ? this.visibleItems.findIndex((entry) => entry.option === option) : -1;
      return { option, index: at >= 0 ? at : this.#activeIndex, scrollTop: this.#listEl().scrollTop };
    }
    #toggleSelected(item) {
      if (!this.isMultiple || !this.options.toggleSelected)
        return false;
      const option = item.option instanceof HTMLOptionElement ? item.option : this.#findOption(item.value);
      if (!option?.selected || isOptionDisabled(option) || this.#isLocked())
        return false;
      const snapshot = this.#positionSnapshot(item);
      this.#removeOption(option, { finalize: () => this.#restorePosition(snapshot) });
      return true;
    }
    #selectItem(item, {
      materialize = true,
      keepQuery = false,
      finalize = undefined,
      leaving = false,
      closeEpoch = undefined,
      retirePendingLoad = false
    } = {}) {
      if (item.disabled)
        return false;
      let option = null;
      if (this.isSelect) {
        option = item.option instanceof HTMLOptionElement ? item.option : this.#findSelectableOption(item.value);
        if (option && isOptionDisabled(option))
          return false;
        if (option && option.closest("select") !== this.#selectSource())
          option = null;
        if (!option && !materialize)
          return false;
        const unchanged = option ? this.isMultiple ? option.selected : this.#selectSource().selectedOptions[0] === option : false;
        if (unchanged) {
          if (!this.isMultiple)
            this.hide();
          return false;
        }
        if (this.#isAtMaxItems())
          return false;
        if (option)
          item = { ...item, option, selected: true };
      } else if (this.source.value === item.value) {
        this.hide();
        return false;
      }
      return this.#commitItemSelection(option, item, {
        keepQuery,
        finalize,
        leaving,
        closeEpoch,
        retirePendingLoad
      });
    }
    #alive() {
      return instances.get(this.source) === this && !this.#abortController.signal.aborted;
    }
    #isReadonly() {
      if (!this.isSelect)
        return this.source.readOnly;
      return this.source.hasAttribute("readonly");
    }
    #isLocked() {
      return this.#isReadonly() || this.source.matches(":disabled");
    }
    #captureAuthority() {
      const commit = this.#commitEpoch;
      return () => this.#alive() && !this.#pendingResets && this.#commitEpoch === commit;
    }
    #commitItemSelection(option, item, {
      keepQuery = false,
      finalize = undefined,
      leaving = false,
      closeEpoch = undefined,
      retirePendingLoad = false
    } = {}) {
      if (this.isSelect && option)
        item = { ...item, option, selected: true };
      if (item.disabled)
        return { committed: false, blockedBy: "ineligible", commitEpoch: this.#commitEpoch };
      if (this.isSelect && option && (option.closest("select") !== this.#selectSource() || isOptionDisabled(option))) {
        return { committed: false, blockedBy: "ineligible", commitEpoch: this.#commitEpoch };
      }
      if (this.#isAtMaxItems()) {
        return { committed: false, blockedBy: "capped", commitEpoch: this.#commitEpoch };
      }
      const before = emit(this.source, "combobox:beforeselect", {
        combobox: this,
        item
      }, { cancelable: true });
      if (before.defaultPrevented) {
        return { committed: false, blockedBy: "vetoed", commitEpoch: this.#commitEpoch };
      }
      if (!this.#alive()) {
        return { committed: false, blockedBy: "disposed", commitEpoch: this.#commitEpoch };
      }
      let commitEpoch = this.#commitEpoch;
      if (this.isSelect) {
        if (!option) {
          if (!item.value && !this.options.allowEmptyOption) {
            return { committed: false, blockedBy: "vetoed", commitEpoch };
          }
          option = this.#addOptionNode(item);
        }
        const selectOption = option;
        item = { ...item, option: selectOption, selected: true };
        if (this.mode === "fallback") {
          selectOption.selected = true;
          this.#rememberSelection(selectOption);
          commitEpoch = this.#commit(finalize);
        } else if (this.isMultiple) {
          const snapshot = keepQuery ? this.#positionSnapshot(item) : null;
          const localSelectFilter = !leaving && !this.#closeOnSelect() && !snapshot && !this.#shouldLoad("");
          selectOption.selected = true;
          this.#rememberSelection(selectOption);
          if (!keepQuery)
            this.#inputEl().value = "";
          commitEpoch = this.#commit(() => {
            if (leaving) {
              if (snapshot)
                this.#restorePosition(snapshot);
            } else if (this.#closeOnSelect())
              this.hide();
            else if (snapshot) {
              this.#restorePosition(snapshot);
            } else {
              const showAfterCommit = closeEpoch === undefined || closeEpoch === this.#closeEpoch;
              if (localSelectFilter)
                this.#projectLocalSelectFilter({ show: showAfterCommit });
              else
                this.search("", { show: showAfterCommit, reason: "select" });
            }
            finalize?.();
          }, { deferFilter: localSelectFilter, retirePendingLoad });
        } else {
          selectOption.selected = true;
          this.#selectionOrder = [selectOption];
          this.#inputEl().value = item.label;
          commitEpoch = this.#commit(() => {
            if (this.#closeOnSelect())
              this.hide();
            finalize?.();
          }, { retirePendingLoad });
        }
      } else {
        this.source.value = item.value;
        commitEpoch = this.#commit(() => {
          this.hide();
          finalize?.();
        }, { retirePendingLoad });
      }
      if (!this.#alive())
        return { committed: true, commitEpoch, option };
      emit(this.source, "combobox:select", { combobox: this, item });
      if (!this.#alive())
        return { committed: true, commitEpoch, option };
      return { committed: true, commitEpoch, option };
    }
    #create(label, { input = this.#inputEl(), token = false, fallback = false, leaving = false } = {}) {
      const term = String(label ?? "").trim();
      if (!term)
        return null;
      const isCurrent = this.#creationIntent(input);
      const closeEpoch = this.#closeEpoch;
      const finalize = fallback && !token ? () => {
        input.value = "";
        input.focus();
      } : !fallback && !token && this.isMultiple && leaving ? () => {
        input.value = "";
        this.hide();
      } : undefined;
      const createdFinalize = !fallback && !token ? () => {
        if (this.isMultiple && leaving)
          return;
        input.value = "";
      } : undefined;
      const operation = () => {
        if (!isCurrent())
          return null;
        const existing = this.#findCreateMatch(term);
        if (existing) {
          if (existing.disabled)
            return null;
          if (existing.option?.selected) {
            return {
              kind: "idempotent",
              option: existing.option,
              item: existing,
              commitEpoch: this.#commitEpoch
            };
          }
          if (!token && !this.#canCreate(term, input))
            return null;
          const selection = this.#selectItem(existing, {
            keepQuery: token,
            finalize,
            leaving,
            closeEpoch
          });
          if (selection === false || !selection.committed)
            return null;
          return {
            kind: "selected",
            option: existing.option ?? null,
            item: existing,
            commitEpoch: selection.commitEpoch
          };
        }
        if (!this.#canCreate(term, input))
          return null;
        return this.#runCreation(term, input, {
          token,
          fallback,
          finalize,
          createdFinalize,
          leaving,
          intent: isCurrent,
          closeEpoch
        });
      };
      const result = this.#serializeCreation(operation);
      const finish = (outcome) => {
        if (!outcome)
          return null;
        if (outcome.kind === "idempotent") {
          if (token)
            return outcome;
          input.value = "";
          if (!leaving) {
            if (this.isMultiple)
              this.refresh();
            else
              this.hide();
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
    #creationIntent(input) {
      const edit = this.#editEpoch;
      const value = input.value;
      const selected = this.isSelect ? Array.from(this.#selectSource().selectedOptions) : [];
      const stillCurrent = this.#captureAuthority();
      return () => {
        if (this.#isLocked() || !stillCurrent())
          return false;
        if (this.#editEpoch !== edit || input.value !== value)
          return false;
        const current = this.isSelect ? Array.from(this.#selectSource().selectedOptions) : [];
        return current.length === selected.length && current.every((option, index) => option === selected[index]);
      };
    }
    #lockInteractionInput(input) {
      input.readOnly = true;
      return () => {
        if (this.#alive())
          input.readOnly = this.#isReadonly();
      };
    }
    #serializeCreation(operation) {
      if (this.#creationActive || !this.#alive())
        return null;
      this.#creationActive = true;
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
      return result.then((value) => {
        this.#creationActive = false;
        return value;
      }, (error) => {
        this.#creationActive = false;
        throw error;
      });
    }
    #runCreation(label, input, {
      fallback = false,
      token = false,
      finalize = undefined,
      createdFinalize = undefined,
      leaving = false,
      intent,
      closeEpoch = undefined
    }) {
      let unlockInput = null;
      const lockInput = () => {
        if (unlockInput || !this.#alive())
          return;
        unlockInput = this.#lockInteractionInput(input);
      };
      const releaseInput = () => {
        const unlock = unlockInput;
        unlockInput = null;
        unlock?.();
      };
      const finishCreated = (result) => {
        releaseInput();
        return this.#finishCreatedResult(label, result, intent, {
          token,
          finalize,
          createdFinalize,
          leaving,
          closeEpoch
        });
      };
      const fail = (error) => {
        releaseInput();
        return this.#creationError(label, error);
      };
      if (!intent())
        return null;
      const before = emit(this.source, "combobox:beforecreate", {
        combobox: this,
        label
      }, { cancelable: true });
      if (before.defaultPrevented || !this.#alive())
        return null;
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
            ...fallback ? { fallback: true } : {}
          });
        } catch (error) {
          return fail(error);
        }
      }
      if (!isThenable(result))
        return finishCreated(result);
      lockInput();
      this.#creating = true;
      if (!fallback)
        this.#renderList();
      const settle = () => {
        this.#creating = false;
      };
      const finishAsync = (complete) => {
        settle();
        const outcome = complete();
        if (!outcome && !fallback && this.#alive())
          this.#applyFilter(this.#query);
        return outcome;
      };
      return result.then((created) => finishAsync(() => finishCreated(created)), (error) => finishAsync(() => fail(error)));
    }
    #creationError(label, error) {
      if (error?.name !== "AbortError" && this.#alive())
        emit(this.source, "combobox:createerror", { combobox: this, label, error });
      return null;
    }
    #finishCreatedResult(label, result, isCurrent, {
      token = false,
      finalize = undefined,
      createdFinalize = undefined,
      leaving = false,
      closeEpoch = undefined
    }) {
      if (!result)
        return null;
      let created;
      try {
        created = toItem(result === true ? { value: label, label } : result, this.#fields());
      } catch (error) {
        return this.#creationError(label, error);
      }
      if (!this.#alive())
        return null;
      if (!isCurrent())
        return null;
      const appeared = this.#findCreateMatch(label);
      if (appeared?.option) {
        const { option } = appeared;
        if (isOptionDisabled(option))
          return null;
        let commitEpoch = this.#commitEpoch;
        if (!option.selected) {
          const selection = this.#commitItemSelection(option, appeared, {
            keepQuery: token,
            finalize,
            closeEpoch
          });
          if (!selection.committed)
            return null;
          commitEpoch = selection.commitEpoch;
        }
        return { kind: "selected", option, item: { ...appeared, option, selected: true }, commitEpoch };
      }
      if (this.#isAtMaxItems())
        return null;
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
        }
      });
      if (!selection.committed)
        return null;
      if (!this.#alive() || !selection.option)
        return null;
      const item = {
        ...created,
        option: selection.option,
        selected: true
      };
      return { kind: "created", option: selection.option, item, commitEpoch: selection.commitEpoch };
    }
    #closeOnSelect() {
      return this.options.closeOnSelect ?? !this.isMultiple;
    }
    #separatorsActive() {
      return this.isMultiple && Array.isArray(this.options.separators) && this.options.separators.length > 0;
    }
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
    #resolveTokenCommit() {
      const resolved = this.#resolveTokens(this.#inputEl().value, true);
      const { entries } = resolved;
      const term = entries.map((entry) => entry.text.trim()).find(Boolean);
      if (!term)
        return null;
      const existing = this.#findCreateMatch(term);
      const canCommit = existing !== null && !existing.disabled ? existing.option?.selected === true || !this.#isAtMaxItems() : this.#canCreate(term, this.#inputEl());
      return canCommit ? resolved : null;
    }
    #processTokens(value, { final = false, resolved = undefined, leaving = false } = {}) {
      if (!this.#separatorsActive() || this.#tokenBatchActive)
        return null;
      const input = this.#inputEl();
      this.#tokenBatchActive = true;
      const finish = (result) => {
        this.#tokenBatchActive = false;
        return result;
      };
      let tokens;
      try {
        tokens = resolved ?? this.#resolveTokens(value, final);
      } catch (error) {
        finish(null);
        throw error;
      }
      const { entries, rest } = tokens;
      if (!entries.length)
        return finish({ consumed: false, rest });
      const remainder = (consumedLength) => typeof this.options.tokenize === "function" ? value : value.slice(consumedLength);
      let index = 0;
      let consumedLength = 0;
      let batchCommitEpoch = this.#commitEpoch;
      const batchEditEpoch = this.#editEpoch;
      const batchInputValue = input.value;
      const batchIsCurrent = () => this.#alive() && !this.#pendingResets && this.#commitEpoch === batchCommitEpoch && this.#editEpoch === batchEditEpoch && input.value === batchInputValue;
      const applyEntry = (entry) => {
        if (!batchIsCurrent())
          return { stop: true, result: null };
        const isCurrent = this.#creationIntent(input);
        const applied = this.#applyToken(entry.text, { leaving });
        const after = (resolution) => {
          if (!resolution) {
            if (!batchIsCurrent() || !isCurrent())
              return { stop: true, result: null };
            return { stop: true, result: { consumed: false, rest: remainder(consumedLength) } };
          }
          if (resolution.outcome) {
            if (this.#commitEpoch !== resolution.outcome.commitEpoch)
              return { stop: true, result: null };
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
      const run = () => {
        try {
          while (index < entries.length) {
            const step = applyEntry(entries[index]);
            if (isThenable(step)) {
              return step.then((resolution) => resolution.stop ? finish(resolution.result) : run(), (error) => {
                finish(null);
                throw error;
              });
            }
            if (step.stop)
              return finish(step.result);
          }
          return finish({ consumed: true, rest });
        } catch (error) {
          finish(null);
          throw error;
        }
      };
      return run();
    }
    #tryProcessTokens(value, options = {}) {
      const failure = (error) => {
        if (this.#alive())
          emit(this.source, "combobox:tokenerror", { combobox: this, error });
        return null;
      };
      try {
        const result = this.#processTokens(value, options);
        return isThenable(result) ? result.catch(failure) : result;
      } catch (error) {
        return failure(error);
      }
    }
    #applyToken(text, { leaving = false } = {}) {
      const term = String(text ?? "").trim();
      if (!term)
        return { outcome: null };
      const outcome = this.#create(term, { input: this.#inputEl(), token: true, leaving });
      const applied = (resolution) => resolution ? { outcome: resolution } : null;
      return isThenable(outcome) ? outcome.then(applied) : applied(outcome);
    }
    #handleTokenInput() {
      const value = this.#inputEl().value;
      const edit = this.#editEpoch;
      const closeEpoch = this.#closeEpoch;
      const result = this.#tryProcessTokens(value);
      const complete = (batch) => {
        if (!this.#alive() || edit !== this.#editEpoch || this.#isLocked())
          return;
        if (this.#inputEl().value !== value)
          return;
        if (batch)
          this.#inputEl().value = batch.rest;
        this.search(this.#inputEl().value, { show: closeEpoch === this.#closeEpoch, reason: "input" });
      };
      return isThenable(result) ? result.then(complete) : complete(result);
    }
    #commitEnterTokens(resolved) {
      const value = this.#inputEl().value;
      const edit = this.#editEpoch;
      const closeEpoch = this.#closeEpoch;
      const result = this.#tryProcessTokens(value, { final: true, resolved });
      const complete = (batch) => {
        if (!this.#alive() || edit !== this.#editEpoch || this.#isLocked())
          return;
        if (this.#inputEl().value !== value)
          return;
        if (batch) {
          this.#inputEl().value = batch.rest;
          this.search(batch.rest, { show: closeEpoch === this.#closeEpoch, reason: "create" });
        }
      };
      return isThenable(result) ? result.then(complete) : complete(result);
    }
    #dispatchNativeValueEvents() {
      const commitEpoch = ++this.#commitEpoch;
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
    #commit(finalize = undefined, { deferFilter = false, retirePendingLoad = false } = {}) {
      this.source.removeAttribute("aria-invalid");
      this.#inputEl()?.removeAttribute("aria-invalid");
      const session = this.#resultSession;
      const pendingRemote = session?.controller && (session.loading || !session.items && !session.error);
      if (retirePendingLoad && pendingRemote) {
        ++this.#searchEpoch;
        this.#deactivateRemoteMetadata();
      }
      this.#projectValue({ deferFilter });
      finalize?.();
      return this.#dispatchNativeValueEvents();
    }
    addOption(rawItem) {
      if (!this.isSelect)
        throw new TypeError("addOption() is only available for select-backed comboboxes");
      const selectionBefore = Array.from(this.#selectSource().selectedOptions);
      const option = this.#addOptionNode(rawItem);
      const selectionAfter = Array.from(this.#selectSource().selectedOptions);
      const selectionChanged = selectionBefore.length !== selectionAfter.length || selectionBefore.some((selected, index) => selected !== selectionAfter[index]);
      if (selectionChanged)
        this.refresh();
      else if (this.mode === "enhanced")
        this.#applyFilter(this.#query);
      return option;
    }
    #addOptionNode(rawItem) {
      if (!this.isSelect)
        throw new TypeError("addOption() is only available for select-backed comboboxes");
      const item = this.#validateOptionItem(rawItem);
      return appendCatalogOption(this, item);
    }
    #validateOptionItem(rawItem) {
      const item = toItem(rawItem, this.#fields());
      if (!item)
        throw new TypeError("Option requires a value");
      if (item.value === "" && !this.options.allowEmptyOption)
        throw new TypeError("Option requires a value");
      return item;
    }
    select(itemOrValue) {
      const isObject = typeof itemOrValue === "object" && itemOrValue !== null;
      if (isObject) {
        const item = toItem(itemOrValue, this.#fields());
        if (!item)
          return false;
        if (itemOrValue instanceof HTMLOptionElement)
          item.option = itemOrValue;
        const selection = this.#selectItem(item, { materialize: true, retirePendingLoad: true });
        return selection !== false && selection.committed;
      }
      const value = String(itemOrValue);
      const foundRaw = this.#items().find((candidate) => candidate.value === value) || this.#sourceItems().find((candidate) => candidate.value === value);
      const found = foundRaw ? foundRaw : null;
      if (!found)
        return false;
      const selection = this.#selectItem({ value: found.value, label: found.label }, {
        materialize: false,
        retirePendingLoad: true
      });
      return selection !== false && selection.committed;
    }
    remove(valueOrOption) {
      if (!this.isSelect || this.#pendingResets || !this.#alive())
        return false;
      const option = valueOrOption instanceof HTMLOptionElement ? valueOrOption : this.#selectedOptionsInOrder().find((entry) => entry.value === String(valueOrOption));
      if (!option)
        return false;
      return this.#removeOption(option);
    }
    #removeOption(option, { finalize = undefined } = {}) {
      if (this.#pendingResets || !this.#alive() || !this.#isRemovable(option))
        return false;
      const item = optionToItem(option);
      const before = emit(this.source, "combobox:beforeremove", { combobox: this, item }, { cancelable: true });
      if (before.defaultPrevented || !this.#alive() || !this.#isRemovable(option))
        return false;
      option.selected = false;
      this.#forgetSelection(option);
      this.#commit(finalize);
      if (!this.#alive())
        return true;
      emit(this.source, "combobox:remove", { combobox: this, item });
      return true;
    }
    #isRemovable(option) {
      return option.selected && option.closest("select") === this.#selectSource() && !isOptionDisabled(option);
    }
    clear() {
      if (this.#pendingResets || !this.#alive())
        return false;
      if (!this.isSelect) {
        if (!this.source.value)
          return false;
        const before = emit(this.source, "combobox:beforeclear", { combobox: this }, { cancelable: true });
        if (before.defaultPrevented || !this.#alive() || !this.source.value)
          return false;
        this.source.value = "";
        this.#commit();
        if (!this.#alive())
          return true;
        emit(this.source, "combobox:clear", { combobox: this });
        return true;
      }
      const clearable = () => Array.from(this.#selectSource().selectedOptions).filter((option) => !isOptionDisabled(option));
      if (!clearable().length)
        return false;
      const before = emit(this.source, "combobox:beforeclear", { combobox: this }, { cancelable: true });
      if (before.defaultPrevented || !this.#alive())
        return false;
      const selected = clearable();
      if (!selected.length)
        return false;
      const beforeSelection = Array.from(this.#selectSource().selectedOptions);
      for (const option of selected)
        option.selected = false;
      const afterSelection = Array.from(this.#selectSource().selectedOptions);
      if (beforeSelection.length === afterSelection.length && beforeSelection.every((option, index) => option === afterSelection[index]))
        return false;
      this.#selectionOrder = this.#selectionOrder.filter((option) => option.selected);
      this.#commit();
      if (!this.#alive())
        return true;
      emit(this.source, "combobox:clear", { combobox: this });
      return true;
    }
    getSelectedValues() {
      if (!this.isSelect)
        return [this.source.value].filter(Boolean);
      return this.#selectedOptionsInOrder().map((option) => option.value);
    }
    getSelectedItems() {
      if (!this.isSelect)
        return [{ value: this.source.value, label: this.source.value }].filter((item) => item.value);
      return this.#selectedOptionsInOrder().map((option) => optionToItem(option));
    }
    move(itemOrValue, index) {
      if (this.mode !== "enhanced" || !this.isMultiple || this.options.selectionOrder !== "selected" || !this.#alive() || this.#pendingResets)
        return false;
      this.#selectionOrder = this.#selectedOptionsInOrder();
      const option = itemOrValue instanceof HTMLOptionElement ? itemOrValue : this.#selectionOrder.find((entry) => entry.value === String(itemOrValue));
      if (!option?.selected || option.closest("select") !== this.#selectSource())
        return false;
      const moved = moveValueInOrder(this.#selectionOrder, option, index);
      if (!moved)
        return false;
      const { order: nextOrder, from, to } = moved;
      const before = emit(this.source, "combobox:beforereorder", { combobox: this, value: option.value, from, to }, { cancelable: true });
      if (before.defaultPrevented || !this.#alive() || this.#pendingResets)
        return false;
      const valueChanged = nextOrder.some((entry, position) => entry.value !== this.#selectionOrder[position]?.value);
      this.#selectionOrder = nextOrder;
      this.#renderChips();
      if (valueChanged)
        this.#dispatchNativeValueEvents();
      if (!this.#alive())
        return true;
      emit(this.source, "combobox:reorder", {
        combobox: this,
        value: option.value,
        from,
        to,
        values: this.getSelectedValues()
      });
      return true;
    }
    async loadMore() {
      const session = this.#resultSession;
      if (!this.#alive() || !session?.cursor || typeof this.options.load !== "function")
        return false;
      const cursor = session.cursor;
      const searchEpoch = this.#searchEpoch;
      const pending = this.#load(session.query, { cursor, append: true, debounce: false });
      const controller = session.controller;
      const loaded = await pending;
      if (!this.#alive() || this.#pendingResets || searchEpoch !== this.#searchEpoch || this.#resultSession !== session || session.controller !== controller)
        return false;
      this.#applyFilter(this.#query);
      return loaded;
    }
    refresh() {
      if (!this.#alive())
        return this;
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
        if (this.source.required)
          this.#inputEl().setAttribute("aria-required", "true");
        else
          this.#inputEl().removeAttribute("aria-required");
      }
      this.#projectValue();
      return this;
    }
    #projectValue({ deferFilter = false } = {}) {
      if (this.mode !== "enhanced")
        return;
      if (this.isSelect) {
        if (this.isMultiple)
          this.#renderChips();
        else
          this.#syncSingleLabel();
      }
      this.#query = this.isSelect && !this.isMultiple ? "" : this.#inputEl().value;
      if (!deferFilter)
        this.#applyFilter(this.#query);
    }
    #syncSingleLabel() {
      const selected = this.#selectSource().selectedOptions[0];
      this.#inputEl().value = selected?.value ? selected.label : "";
    }
    show() {
      if (this.mode !== "enhanced" || !this.#alive() || this.#pendingResets || this.isOpen())
        return false;
      if (openCombobox && openCombobox !== this) {
        openCombobox.hide();
        if (openCombobox?.isOpen())
          return false;
      }
      const before = emit(this.source, "combobox:beforeopen", { combobox: this }, { cancelable: true });
      if (before.defaultPrevented || !this.#alive() || this.#pendingResets)
        return false;
      this.#picker.open(this.options.coordinateSpace === "document" ? "document" : "viewport", this.#inputEl());
      this.#inputEl().setAttribute("aria-expanded", "true");
      openCombobox = this;
      return true;
    }
    hide() {
      if (this.mode !== "enhanced" || !this.#alive())
        return false;
      if (!this.isOpen()) {
        this.#closeEpoch++;
        return false;
      }
      const before = emit(this.source, "combobox:beforeclose", { combobox: this }, { cancelable: true });
      if (before.defaultPrevented)
        return false;
      this.#closeEpoch++;
      this.#picker?.close();
      this.#inputEl().setAttribute("aria-expanded", "false");
      if (openCombobox === this)
        openCombobox = null;
      return true;
    }
    isOpen() {
      return this.mode === "enhanced" && (this.#picker?.isOpen ?? false);
    }
    dispose() {
      if (this.#abortController.signal.aborted)
        return;
      if (instances.get(this.source) === this)
        instances.delete(this.source);
      this.#resultSession?.controller?.abort();
      this.#abortController.abort();
      if (this.mode === "fallback") {
        this.fallbackControl?.remove();
        return;
      }
      if (openCombobox === this)
        openCombobox = null;
      this.#picker?.dispose();
      if (this.isSelect || this.datalist instanceof HTMLDataListElement) {
        const scope = this.isSelect ? Array.from(this.#selectSource().options) : Array.from(this.datalist.options);
        for (const option of scope) {
          const marker = this.#original.optionMarkers.get(option);
          if (!marker)
            continue;
          if (marker.filtered === null)
            option.removeAttribute("data-filtered");
          else
            option.setAttribute("data-filtered", marker.filtered);
        }
      }
      for (const { label, id } of this.#original.inventedLabels) {
        if (label.id === id)
          label.removeAttribute("id");
      }
      if (this.isSelect) {
        this.control?.remove();
        this.source.classList.remove("cb-source-hidden");
        this.#original.sourceSnapshot?.restore();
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

  // src/combo-box.js
  var OPTION_ATTRIBUTES = {
    create: { type: "boolean" },
    placeholder: {},
    "chip-class": {},
    search: { option: "match" },
    "min-chars": { type: "integer" },
    "max-items": { type: "integer" },
    "max-options": { type: "integer" },
    "selection-order": {},
    separators: { parse: parseSeparators },
    "create-on-blur": { type: "boolean" },
    "close-on-select": { type: "boolean" },
    "autoselect-first": { type: "boolean" },
    "tab-select": { type: "boolean" },
    "toggle-selected": { type: "boolean" },
    "search-fields": { parse: parseList },
    "label-field": {},
    "value-field": {},
    "load-on-empty": { type: "boolean" },
    "allow-empty-option": { type: "boolean" },
    debounce: { type: "integer" }
  };
  function camelCase(name) {
    return name.replace(/-([a-z])/g, (_, char) => char.toUpperCase());
  }

  class ComboBoxElement extends HTMLElement {
    #combobox = null;
    #source = null;
    #options = {};
    #sourceObserver = null;
    #revision = 0;
    #rebuildQueued = false;
    #readyResolvers = [];
    static getDefaultMessages() {
      return Combobox.getDefaultMessages();
    }
    static setDefaultMessages(messages) {
      Combobox.setDefaultMessages(messages);
    }
    static setDefaultChipClass(value) {
      Combobox.setDefaultChipClass(value);
    }
    static get observedAttributes() {
      return Object.keys(OPTION_ATTRIBUTES);
    }
    constructor() {
      super();
      this.#upgradeProperty("options");
    }
    connectedCallback() {
      const revision = ++this.#revision;
      queueMicrotask(() => {
        if (revision !== this.#revision || !this.isConnected)
          return;
        this.upgrade();
      });
    }
    disconnectedCallback() {
      const revision = ++this.#revision;
      queueMicrotask(() => {
        if (revision !== this.#revision || this.isConnected)
          return;
        this.dispose();
      });
    }
    attributeChangedCallback(_name, oldValue, newValue) {
      if (oldValue === newValue || !this.#combobox)
        return;
      this.#scheduleRebuild();
    }
    get source() {
      return this.#source || this.#findSource();
    }
    get combobox() {
      return this.#combobox;
    }
    get options() {
      return { ...this.#options };
    }
    set options(value) {
      if (value == null)
        value = {};
      if (typeof value !== "object")
        throw new TypeError("combo-box options must be an object");
      this.#options = { ...value };
      if (this.#combobox)
        this.#scheduleRebuild();
    }
    configure(options = {}) {
      this.options = { ...this.#options, ...options };
      return this;
    }
    upgrade() {
      return this.#upgrade(null);
    }
    #upgrade(durable) {
      const source = this.#findSource();
      if (!source) {
        this.#watchForSource();
        return null;
      }
      this.#sourceObserver?.disconnect();
      this.#sourceObserver = null;
      if (this.#combobox && this.#source === source)
        return this.#combobox;
      const previous = this.#combobox;
      this.#combobox = null;
      this.#source = null;
      if (previous)
        previous.dispose();
      const combobox = new Combobox(source, this.#resolvedOptions());
      this.#restoreDurableState(combobox, durable);
      this.#combobox = combobox;
      this.#source = source;
      const ready = this.#readyResolvers.splice(0);
      for (const { resolve } of ready)
        resolve(combobox);
      this.dispatchEvent(new CustomEvent("combobox:ready", {
        bubbles: true,
        detail: { combobox, source }
      }));
      return combobox;
    }
    #captureDurableState() {
      const combobox = this.#combobox;
      if (!combobox?.isMultiple || combobox.options.selectionOrder !== "selected")
        return null;
      if (!(combobox.source instanceof HTMLSelectElement))
        return null;
      return { selectionOrder: [...combobox.selectionOrder] };
    }
    #restoreDurableState(combobox, durable) {
      if (!durable?.selectionOrder.length)
        return;
      const source = combobox.source;
      if (!(source instanceof HTMLSelectElement))
        return;
      if (!combobox.isMultiple || combobox.options.selectionOrder !== "selected")
        return;
      const selected = new Set(source.selectedOptions);
      const order = durable.selectionOrder.filter((option) => selected.has(option) && option.closest("select") === source);
      for (const option of source.selectedOptions) {
        if (!order.includes(option))
          order.push(option);
      }
      combobox.setSelectionOrder(order);
      combobox.refresh();
    }
    #teardown() {
      this.#sourceObserver?.disconnect();
      this.#sourceObserver = null;
      const combobox = this.#combobox;
      this.#combobox = null;
      this.#source = null;
      combobox?.dispose();
    }
    #rebuild() {
      const durable = this.#captureDurableState();
      this.#teardown();
      this.#upgrade(durable);
    }
    whenReady() {
      if (this.#combobox)
        return Promise.resolve(this.#combobox);
      return new Promise((resolve, reject) => this.#readyResolvers.push({ resolve, reject }));
    }
    dispose() {
      this.#teardown();
      const pending = this.#readyResolvers.splice(0);
      if (!pending.length)
        return;
      const error = new DOMException("combo-box was disposed before it upgraded", "AbortError");
      for (const { reject } of pending)
        reject(error);
    }
    #findSource() {
      for (const child of this.children) {
        if (child instanceof HTMLSelectElement)
          return child;
      }
      for (const child of this.children) {
        if (child instanceof HTMLInputElement && child.hasAttribute("list"))
          return child;
      }
      return null;
    }
    #watchForSource() {
      if (this.#sourceObserver)
        return;
      this.#sourceObserver = new MutationObserver(() => {
        if (this.#findSource())
          this.upgrade();
      });
      this.#sourceObserver.observe(this, { childList: true });
    }
    #resolvedOptions() {
      const attrs = {};
      for (const [attribute, config] of Object.entries(OPTION_ATTRIBUTES)) {
        if (!this.hasAttribute(attribute))
          continue;
        const raw = this.getAttribute(attribute);
        const value = config.parse ? config.parse(raw) : config.type === "boolean" ? booleanAttribute(this, attribute) : config.type === "integer" ? parseInteger(raw) : raw;
        if (value !== undefined)
          attrs[config.option ?? camelCase(attribute)] = value;
      }
      return { ...attrs, ...this.#options };
    }
    #scheduleRebuild() {
      if (this.#rebuildQueued)
        return;
      this.#rebuildQueued = true;
      queueMicrotask(() => {
        this.#rebuildQueued = false;
        if (!this.isConnected || !this.#combobox)
          return;
        this.#rebuild();
      });
    }
    #upgradeProperty(name) {
      if (!hasOwn(this, name))
        return;
      const value = Reflect.get(this, name);
      Reflect.deleteProperty(this, name);
      Reflect.set(this, name, value);
    }
  }
  function defineCombobox() {
    const registry = customElements;
    if (!registry.get("combo-box"))
      registry.define("combo-box", ComboBoxElement);
    return ComboBoxElement;
  }

  // src/define.js
  defineCombobox();
})();
