/**
 * How many of each pet variant exist in the game, for the grid's hover card and
 * the list's Exists column.
 *
 * The proxy's /exist route serves a copy its cron refreshes once a day. The
 * game keeps a counter only for Legendary and rarer pets, so most pets, and a
 * few variants nobody owns, have no count. A variant has two counters, normal
 * and shiny; the list and the hover card show their sum. Loaded on first use,
 * once per page.
 */

import { PROXY_URL } from "./api-import.js";
import { loadSettings, saveSettings } from "./settings-store.js";

/** { [slug]: { [variant]: count } } once loaded: the normal counters, and the shiny ones. */
let counts = null;
let shinyCounts = {};
/** Pets with at least one real count; see existCount. */
let tracked = new Set();
let loading = null;
let failed = false;

/** Fetch the counts once (past the browser's copy: they change all day, and the response is about 20 KB). Resolves to true when they are available; never rejects. */
export function loadExistCounts() {
  loading ??= fetch(`${PROXY_URL}/exist`, { headers: { Accept: "application/json" }, cache: "no-cache" })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => {
      if (body?.counts && typeof body.counts === "object") {
        counts = body.counts;
        shinyCounts = body.shiny && typeof body.shiny === "object" ? body.shiny : {};
        tracked = new Set(
          [...Object.entries(counts), ...Object.entries(shinyCounts)]
            .filter(([, byVariant]) => Object.values(byVariant ?? {}).some((count) => count > 0))
            .map(([slug]) => slug),
        );
      }
      failed = counts == null;
      return counts != null;
    })
    .catch(() => {
      failed = true;
      return false;
    });
  return loading;
}

/** Whether the counts have arrived, so "no count" can be told apart from "not loaded". */
export function existCountsLoaded() {
  return counts != null;
}

/** Whether loading the counts was tried and did not work (it is not tried again this visit). */
export function existCountsFailed() {
  return failed;
}

const valid = (count) => (Number.isSafeInteger(count) && count >= 0 ? count : null);

/**
 * The count for one pet variant, or null when there is none (or not loaded yet).
 * `kind` is "total" (normal and shiny together, the default), "normal" or "shiny".
 * A total counts a missing half as none, so it is null only when neither exists.
 *
 * The Worker saves a counter the game has no entry for as 0, and leaves out one it has
 * not checked yet (null here). A pet with nothing above 0 anywhere is also null: its
 * zeros may only mean the game's name for it was not matched.
 */
export function existCount(slug, variant, kind = "total") {
  if (!tracked.has(slug)) return null;
  const normal = valid(counts?.[slug]?.[variant]);
  const shiny = valid(shinyCounts?.[slug]?.[variant]);
  if (kind === "normal") return normal;
  if (kind === "shiny") return shiny;
  return normal == null && shiny == null ? null : (normal ?? 0) + (shiny ?? 0);
}

/* ---------- Hide 0 exists ---------- */

/**
 * One site-wide option, read by the list, the grid and Export pet list.
 * A variant is gone when its counter reads 0; a variant with no counter at all is never
 * gone (see existCount), so this can only hide what the game reports as 0.
 */
const HIDE_EVENT = "rcu:hide-zero-exists";

/** Whether the visitor asked for gone variants to be left out. */
export function hidesZeroExists() {
  return loadSettings().hideZeroExists === true;
}

/** Turn the option on or off, and tell every view that shows it. */
export function setHideZeroExists(value) {
  saveSettings({ hideZeroExists: Boolean(value) });
  window.dispatchEvent?.(new Event(HIDE_EVENT));
}

/** Run `handler` whenever setHideZeroExists is called on this page. */
export function onHideZeroExistsChange(handler) {
  window.addEventListener(HIDE_EVENT, handler);
}

/** Whether the game counts none of this variant. False while the counts are not loaded. */
export function isGone(slug, variant) {
  return existCount(slug, variant) === 0;
}

/**
 * What the option means right now, for a caller that builds a list.
 *
 * `gone` is the predicate to filter with, or null when there is nothing to filter by:
 * the option is off, or the counts have not arrived (`state` "loading", and `onSettled`
 * is called when they do) or never will ("unavailable").
 *
 * @param {() => void} [onSettled]
 * @returns {{ state: "off" | "on" | "loading" | "unavailable", gone: ((slug: string, variant: string) => boolean) | null }}
 */
export function hideZeroState(onSettled) {
  if (!hidesZeroExists()) return { state: "off", gone: null };
  if (existCountsLoaded()) return { state: "on", gone: isGone };
  if (failed) return { state: "unavailable", gone: null };
  loadExistCounts().then(() => onSettled?.());
  return { state: "loading", gone: null };
}
