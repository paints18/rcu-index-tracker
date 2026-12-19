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

/** { [slug]: { [variant]: count } } once loaded: the normal counters, and the shiny ones. */
let counts = null;
let shinyCounts = {};
/** Pets with at least one real count; see existCount. */
let tracked = new Set();
let loading = null;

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
      return counts != null;
    })
    .catch(() => false);
  return loading;
}

/** Whether the counts have arrived, so "no count" can be told apart from "not loaded". */
export function existCountsLoaded() {
  return counts != null;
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
