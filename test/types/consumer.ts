import Combobox, {
  ComboBoxElement,
  type ComboboxItem,
  type ComboboxOptions,
  defineCombobox,
} from "@lekoala/combobox";
import frMessages from "@lekoala/combobox/locales/fr";

const item: ComboboxItem = { value: "react", label: "React" };
void frMessages;
ComboBoxElement.setDefaultChipClass("badge primary");
ComboBoxElement.setDefaultMessages({ noResults: "Custom" });
const defaultMessages = ComboBoxElement.getDefaultMessages();
void defaultMessages;

const options: ComboboxOptions = {
  chipClass: "badge primary",
  match: "fuzzy",
  maxItems: 3,
  create: async (label, { input, signal }) => {
    void input;
    void signal;
    return label.length > 0;
  },
  async load(query, { signal, cursor, source, input, combobox }) {
    void source;
    void input;
    void combobox;
    const response = await fetch(`/api?q=${query}&cursor=${cursor ?? ""}`, { signal });
    const rows = await response.json();
    return { items: rows, cursor: null };
  },
};

const select = document.querySelector("select") as HTMLSelectElement;
Combobox.setDefaultChipClass("badge primary");
const combo = new Combobox(select, options);
// @ts-expect-error resolved options are a frozen construction-time snapshot
combo.options.maxItems = 4;
// @ts-expect-error resolved separator arrays are read-only
combo.options.separators.push(";");
void combo.setQuery("doctor", { show: true });
void combo.clearQuery();
const removed: boolean = combo.remove("react");
const cleared: boolean = combo.clear();
void removed;
void cleared;

const shell = document.createElement("div");
const anchored = new Combobox(select, { anchor: shell });
void anchored;

const combos = Combobox.init(document, "select.combo", options);
for (const enhanced of combos) {
  enhanced.select(item.value);
}

const element = document.createElement("combo-box") as ComboBoxElement;
element.configure({ maxItems: 5 });
const instance = element.upgrade();
void instance;
defineCombobox();
customElements.define("app-combobox", class extends ComboBoxElement {});

void ComboBoxElement;
void combo;
