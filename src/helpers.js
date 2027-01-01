/**
 * Pure helpers shared by the Combobox engine.
 *
 * Free of DOM/engine state and unit-tested directly as ESM. The global build
 * (dist/combobox.js) inlines them through its single side-effect entry,
 * src/define.js; nothing in src/ ever touches window/globalThis.
 *
 * Separator contract:
 * - separator values are full strings, not a character class (`",|;"` means
 *   comma, pipe and semicolon are all independent separators);
 * - the `|`-delimited form is the `<combo-box separators="…">` attribute
 *   encoding, so a literal `|` cannot be expressed as an attribute separator;
 * - matching prefers the longest separator at any position.
 */

/**
 * Canonical combobox item. `value`/`label` are the serialized payload; the
 * remaining keys mirror source metadata the engine reads back. Applications
 * may hang their own payload on items (label/value fields are honored by the
 * engine, a `data-*` mapping is not).
 * @typedef {Record<string, any> & {
 *   value: string,
 *   label: string,
 *   disabled?: boolean,
 *   selected?: boolean,
 *   group?: string,
 *   option?: HTMLOptionElement | null,
 *   data?: Record<string, string | undefined>,
 *   title?: string,
 * }} ComboboxItem
 */

/**
 * Field mapping used to convert plain data objects into canonical items.
 * @typedef {Object} ItemFields
 * @property {string} [labelField]
 * @property {string} [valueField]
 */

/**
 * A completed separator-delimited token.
 * @typedef {Object} Token
 * @property {string} text
 * @property {string} sep The separator that terminated the token
 */

/**
 * Result of a tokenization pass.
 * @typedef {Object} SplitResult
 * @property {Token[]} done Completed tokens
 * @property {string} rest Trailing unterminated text that must stay in the input
 */

/**
 * @param {object} object
 * @param {string} key
 * @returns {boolean}
 */
export function hasOwn(object, key) {
  // biome-ignore lint/suspicious/noPrototypeBuiltins: Safari 15.0–15.3 lack Object.hasOwn.
  return Object.prototype.hasOwnProperty.call(object, key);
}

/**
 * @param {*} value
 * @returns {string}
 */
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Strip combining diacritics only (NFD + remove the U+0300–U+036F block).
 * Case is preserved — use `normalize()` when case-insensitivity is also
 * wanted. Everything in the engine that is "accent-insensitive" funnels
 * through here, so there is exactly one definition of accent folding.
 *
 * @param {*} value
 * @returns {string}
 */
export function stripDiacritics(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * @param {*} value
 * @returns {string}
 */
export function normalize(value) {
  return stripDiacritics(value).toLocaleLowerCase();
}

/**
 * Match a single `value` against `query` under a `match` strategy map
 * ("includes" | "startswith" | "fuzzy" | "pattern").
 *
 * Contract: this helper decides **how a field matches** — it never receives
 * more than one field value, so a match can never cross `searchFields`
 * boundaries. The engine calls it as `values.some((value) => matchesField(value, query, mode))`.
 *
 * `pattern` is a string transformed into a `RegExp` with the `i` flag only
 * (never a caller-supplied `RegExp`, so a stateful `g`/`y` matcher cannot
 * leak between items). It first tests the raw value with the authored regex,
 * then falls back to an accent-insensitive pass over `stripDiacritics()`
 * text with a diacritics-folded spelling of the query — so `liège`, `Liège`,
 * `LIEGE` and `liege` all match each other while `[A-Z]`-style regexes keep
 * their original semantics (case is handled by `/i`, not by lowercasing).
 * An invalid regex still yields `false` for every value.
 *
 * @param {*} value
 * @param {*} query
 * @param {*} mode
 * @returns {boolean}
 */
export function matchesField(value, query, mode) {
  return prepareFieldMatcher(query, mode)(value);
}

/**
 * Prepare one query once per filtering pass; no catalogue values are cached.
 * @param {*} query
 * @param {*} mode
 * @returns {(value: any) => boolean}
 */
export function prepareFieldMatcher(query, mode) {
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

/**
 * Case- and accent-insensitive regex matching for a single value.
 * @param {*} value
 * @param {*} query
 * @returns {boolean}
 */
export function patternMatch(value, query) {
  return prepareFieldMatcher(query, "pattern")(value);
}

/**
 * Convert any input to a canonical `{ value, label }`.
 *
 * @param {*} raw
 * @param {ItemFields | null} [fields]
 * @returns {ComboboxItem | null}
 */
export function toItem(raw, fields = null) {
  if (raw == null) return null;
  if (typeof raw === "string" || typeof raw === "number") {
    return { value: String(raw), label: String(raw) };
  }

  // Real option elements and already-canonical objects are authoritative;
  // labelField/valueField only map plain data objects.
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

/**
 * Parse the pipe-delimited separator attribute into an array of full
 * separator strings. `null`/empty values yield no separators.
 *
 * @param {string | readonly string[] | null | undefined} raw
 * @returns {string[]}
 */
export function parseSeparators(raw) {
  if (Array.isArray(raw)) {
    return raw.map(String).filter((separator) => separator.length > 0);
  }
  if (raw == null) return [];
  return String(raw)
    .split("|")
    .filter((separator) => separator.length > 0);
}

/**
 * Split `input` by the longest matching separators.
 * Returns `{ done: [{ text, sep }], rest }`: `done` holds complete tokens
 * (each terminated by a separator); `rest` is the trailing unterminated
 * text (the incomplete token that must stay in the input).
 *
 * @param {string | null | undefined} input
 * @param {string | readonly string[] | null | undefined} separators
 * @returns {SplitResult}
 */
export function splitTokens(input, separators) {
  return prepareTokenSplitter(separators)(input);
}

/**
 * Compile separators once; the returned splitter has no mutable input state.
 * @param {string | readonly string[] | null | undefined} separators
 * @returns {(input: string | null | undefined) => SplitResult}
 */
export function prepareTokenSplitter(separators) {
  const kinds = parseSeparators(separators).sort((a, b) => b.length - a.length);
  const pattern = kinds.length ? new RegExp(`(${kinds.map(escapeRegExp).join("|")})`, "g") : null;
  return (input) => {
    const text = String(input ?? "");
    if (!text || !pattern) return { done: [], rest: text };
    const parts = text.split(pattern);
    const done = /** @type {Token[]} */ ([]);
    for (let index = 1; index < parts.length; index += 2) {
      // Empty segments still consume their separator; callers need exact
      // lengths to preserve the unprocessed tail when a later token is refused.
      done.push({ text: parts[index - 1], sep: parts[index] });
    }
    return { done, rest: parts[parts.length - 1] };
  };
}

/**
 * Rank items by a score function with a stable tiebreak on the original
 * relative order. `score(item, index) => number | false | null`:
 * - `false` and `null` exclude the item (no confidence / explicit exclusion);
 * - `0` is a valid score and keeps the item, ranked last for its tie group.
 *
 * The `index` argument is the position in the input list at scoring time,
 * mirroring how the engine feeds filtered items to the user's scorer.
 *
 * @template T
 * @param {T[]} items
 * @param {(item: T, index: number) => number | false | null} score
 * @returns {T[]}
 */
export function rankByScore(items, score) {
  return items
    .map((item, index) => ({ item, index, score: score(item, index) }))
    .filter((entry) => entry.score !== false && entry.score !== null)
    .sort((a, b) => Number(b.score) - Number(a.score) || a.index - b.index)
    .map((entry) => entry.item);
}

/**
 * Reconcile the remembered selection order against the currently selected
 * values. Outcome: every selected value that appears in `order` first in the
 * remembered sequence, then any selected value unknown to `order` appended in
 * native `values` order. A remembered value that is no longer selected is
 * never kept. `values` is treated as the source of truth for membership.
 *
 * @template T
 * @param {T[]} values
 * @param {T[]} order
 * @returns {T[]}
 */
export function reconcileSelected(values, order) {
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

/**
 * Move `identity` within `list` to `index` (truncated to an integer, then
 * clamped to valid bounds). Returns
 * `{ order, from, to }` when a real move happens (a fresh array, the input is
 * never mutated), or `null` when the identity is unknown, the index is not a
 * finite number, or the identity is already at the target position. `from`/`to` are the pre-move positions.
 *
 * Match is strict identity (SameValueZero), so the list may hold strings or
 * option-element references alike — callers never need string coercion.
 *
 * @template T
 * @param {T[]} list
 * @param {T} identity
 * @param {number} index
 * @returns {{ order: T[], from: number, to: number } | null}
 */
export function moveValueInOrder(list, identity, index) {
  const order = [...list];
  const from = order.indexOf(identity);
  if (from < 0) return null;
  const target = Number(index);
  // A non-numeric index (NaN, Infinity) is not a position: `splice(NaN)` would
  // silently move to the head. Fractional finite indexes are positions only
  // after integer conversion: without truncating here, splice() would move to
  // the truncated position while `to` reported the untruncated fraction (and a
  // fraction collapsing to the current position would fake a move). Negative
  // and out-of-range finite indexes stay clamped, as documented.
  if (!Number.isFinite(target)) return null;
  const to = Math.max(0, Math.min(Math.trunc(target), order.length - 1));
  if (from === to) return null;
  order.splice(to, 0, ...order.splice(from, 1));
  return { order, from, to };
}

/**
 * Split a comma-delimited attribute value into a trimmed, non-empty list.
 * `"label, email, "` → `["label", "email"]`; empty input → `[]`.
 *
 * @param {string | null | undefined} raw
 * @returns {string[]}
 */
export function parseList(raw) {
  if (raw == null) return [];
  return String(raw)
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Boolean `<combo-box>` attribute semantics: absent → `undefined` (so the
 * caller can omit the option and keep the DEFAULTS value), present → `true`
 * unless the authored value is exactly the string `"false"`.
 *
 * The parameter is a minimal read-only attribute interface, not `Element`, so
 * this module stays DOM-free and the helper is unit-testable with a stub.
 *
 * @param {{ hasAttribute: (name: string) => boolean, getAttribute: (name: string) => string | null }} element
 * @param {string} name
 * @returns {boolean | undefined}
 */
export function booleanAttribute(element, name) {
  if (!element.hasAttribute(name)) return undefined;
  return element.getAttribute(name) !== "false";
}

/**
 * Parse a count-like `<combo-box>` attribute. `null` and non-integer values
 * (e.g. `"banana"` or `"2.5"`) yield `undefined` so the caller can omit the
 * option and let the DEFAULTS value apply instead of spreading `NaN`.
 *
 * @param {string | null | undefined} raw
 * @returns {number | undefined}
 */
export function parseInteger(raw) {
  if (raw == null) return undefined;
  const number = Number(raw);
  return Number.isInteger(number) ? number : undefined;
}

/**
 * Very light subsequence fuzzy match, used by `match: "fuzzy"`.
 *
 * Contract: both `str` and `lookup` must already be normalized (case/accent
 * folding happens in the caller, in `normalize()`) — fuzzyMatch does no
 * normalization of its own. A whitespace-only lookup matches everything; a
 * plain substring still wins via the fast `includes` path; otherwise every
 * non-space character of the lookup must appear in order. The scan advances by
 * `char.length` (not `1`) so a surrogate-pair character is consumed whole.
 *
 * @param {string} str
 * @param {*} lookup
 * @returns {boolean}
 */
export function fuzzyMatch(str, lookup) {
  const wanted = String(lookup ?? "");
  if (!wanted.trim()) return true;
  if (str.includes(wanted)) return true;

  let pos = 0;
  for (const char of wanted) {
    if (char === " ") continue;
    const index = str.indexOf(char, pos);
    if (index === -1) return false;
    pos = index + char.length;
  }
  return true;
}
