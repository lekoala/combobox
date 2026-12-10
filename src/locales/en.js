import { DEFAULT_MESSAGES, setDefaultMessages } from "../messages.js";

/**
 * English UI messages - the reference locale. It reuses the immutable engine
 * catalog so the two can never drift; importing it restores the English text
 * after another locale changed the configured defaults.
 * @type {import("../messages.js").Messages}
 */
const messages = { ...DEFAULT_MESSAGES };

setDefaultMessages(messages);

export default messages;
