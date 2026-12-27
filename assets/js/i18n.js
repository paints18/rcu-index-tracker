/**
 * The site's languages, on i18next (i18next.js).
 *
 * The English text is the key: `t("No pets match the current filters.")` reads as what
 * it shows, and shows itself when a language has no translation for it. The other
 * languages are data/locales/<id>.json, in i18next's own format: a text that takes a
 * `count` has one entry per plural form (`_one`, `_few`, `_many`, `_other`), and one with a
 * `context` has it as a suffix.
 *
 * Pet names, sources, tabs, rarities, tiers, exported lists and the Updates entries stay
 * in English: they are the game's own words, and what search, the import and other
 * players go by.
 *
 * The language is picked by the inline script in index.html's <head> (the Settings
 * choice, else the browser's) and read from <html lang>. start.js waits for
 * initI18n() before it loads the rest of the page, so a module can call t() while it is
 * being loaded. Without initI18n (the tests) everything is English.
 *
 * Every t() call needs its text written out as one string: tools/check_locales.py
 * collects them, and fails when a language misses one.
 */

import i18next from "./i18next.js";
import english from "./locale-en.js";

/** Same ids as the list in index.html's <head>. Each language is listed by its own name. */
export const LANGUAGES = [
  { id: "en", label: "English" },
  { id: "de", label: "Deutsch" },
  { id: "es", label: "Español" },
  { id: "fr", label: "Français" },
  { id: "id", label: "Bahasa Indonesia" },
  { id: "pl", label: "Polski" },
  { id: "pt-BR", label: "Português (Brasil)" },
  { id: "ru", label: "Русский" },
  { id: "vi", label: "Tiếng Việt" },
];

const LOAD_TIMEOUT_MS = 8000;

/** The language on screen: one of LANGUAGES. */
let current = "en";
/** What numbers and dates are written in: the browser's own variant of `current` when it has one. */
let locale = "en";
let numbers = new Map();

function useLocale(language) {
  const base = (tag) => String(tag).toLowerCase().split("-")[0];
  const own = (globalThis.navigator?.languages ?? []).find((tag) => base(tag) === base(language));
  current = language;
  locale = own ?? (language === "es" ? "es-419" : language);
  numbers = new Map();
}

export const currentLanguage = () => current;

/**
 * The name of the language the page is in when none is chosen in Settings: the first of
 * the browser's languages the site has, else English. The same pick as in index.html's <head>.
 */
export function systemLanguageName() {
  const base = (tag) => String(tag).toLowerCase().split("-")[0];
  const wanted = (globalThis.navigator?.languages ?? []).map((tag) => LANGUAGES.find((l) => base(l.id) === base(tag))).find(Boolean);
  return (wanted ?? LANGUAGES[0]).label;
}

/** A number the way the language writes it: 5,826, 5.826 or 5 826. */
export function formatNumber(value, options = {}) {
  const key = JSON.stringify(options);
  if (!numbers.has(key)) numbers.set(key, new Intl.NumberFormat(locale, options));
  return numbers.get(key).format(value);
}

/** A Date as a date, "26 December 2026" unless `options` says otherwise. */
export function formatDate(date, options = { day: "numeric", month: "long", year: "numeric" }) {
  return new Intl.DateTimeFormat(locale, options).format(date);
}

/** "5 minutes ago"; `value` is negative for the past. */
export function formatRelative(value, unit) {
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(value, unit);
}

i18next.use({
  // Numbers put into a text are written the language's way.
  type: "formatter",
  init() {},
  add() {},
  addCached() {},
  format: (value) => (typeof value === "number" ? formatNumber(value) : value),
});
i18next.init({
  lng: "en",
  fallbackLng: "en",
  initAsync: false,
  // The keys are sentences, so "." and ":" are just punctuation.
  keySeparator: false,
  nsSeparator: false,
  // Everything is written with textContent, which needs no escaping.
  interpolation: { escapeValue: false, alwaysFormat: true },
  resources: { en: { translation: english } },
});
useLocale("en");

/**
 * The text in the current language.
 *
 * @param {string} key The English text, written out in the call.
 * @param {object} [values] What goes in its {{placeholders}}. `count` also picks the plural
 *   form; `context` picks between two translations of the same English text.
 */
export const t = (key, values) => i18next.t(key, values);

/** A message from the Worker. It answers in English, with texts the language files list too. */
export function tServer(message) {
  const status = /^The API returned an error \((\d+)\)\.$/.exec(message)?.[1];
  return status ? t("The API returned an error ({{status}}).", { status }) : i18next.t(message);
}

/* ---------- index.html ---------- */

const ATTRIBUTES = ["aria-label", "title", "placeholder"];
const HAS_LETTERS = /\p{L}/u;

/** The key of a `data-i18n-rich` element: its text, with <strong> as **bold** and a link as {{link}}. */
function richKey(node) {
  const text = [...node.childNodes].map((child) => {
    if (child.nodeName === "STRONG") return `**${child.textContent}**`;
    return child.nodeName === "A" ? "{{link}}" : child.textContent;
  });
  return text.join("").replace(/\s+/g, " ").trim();
}

function translateRich(node) {
  const link = node.querySelector("a");
  const text = i18next.t(richKey(node), { link: "\u0001" });
  node.replaceChildren(
    ...text.split(/(\*\*.+?\*\*|\u0001)/).filter(Boolean).map((part) => {
      if (part === "\u0001") return link;
      if (!part.startsWith("**")) return part;
      const strong = document.createElement("strong");
      strong.textContent = part.slice(2, -2);
      return strong;
    }),
  );
}

/**
 * Translate the markup written in index.html: every text and label in it, except inside
 * translate="no". A sentence with a link or bold words in it is marked data-i18n-rich and
 * translated as a whole.
 */
function translatePage(root) {
  for (const node of root.querySelectorAll("*")) {
    if (node.closest('[translate="no"], script, style')) continue;
    if (node.nodeName === "TEMPLATE") translatePage(node.content);
    for (const name of ATTRIBUTES) {
      const value = node.getAttribute(name);
      if (value && HAS_LETTERS.test(value)) node.setAttribute(name, i18next.t(value));
    }
    if (node.hasAttribute("data-i18n-rich")) {
      translateRich(node);
      continue;
    }
    if (node.closest("[data-i18n-rich]")) continue;
    for (const child of node.childNodes) {
      if (child.nodeType !== 3 || !HAS_LETTERS.test(child.data)) continue;
      const [, before, text, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(child.data);
      child.data = before + i18next.t(text.replace(/\s+/g, " ")) + after;
    }
  }
}

/** Load the language the page was opened in and put its markup in it. Never rejects. */
export async function initI18n() {
  const root = document.documentElement;
  const language = LANGUAGES.find((l) => l.id === root.lang)?.id ?? "en";
  try {
    if (language === "en") return;
    // The inline script has already asked for the file, so it loads beside the modules.
    const texts = await (globalThis.__locale ??
      fetch(new URL(`../../data/locales/${language}.json`, import.meta.url), {
        cache: "no-cache",
        signal: AbortSignal.timeout(LOAD_TIMEOUT_MS),
      }).then((response) => (response.ok ? response.json() : null)));
    if (!texts) throw new Error("not available");
    i18next.addResourceBundle(language, "translation", texts);
    await i18next.changeLanguage(language);
    useLocale(language);
    translatePage(document.body);
  } catch (error) {
    console.warn(`Language ${language} could not be loaded, using English:`, error);
    root.lang = "en";
  } finally {
    // The page is held back until now, so the English does not flash first.
    delete root.dataset.langLoading;
  }
}
