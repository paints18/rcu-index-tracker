/**
 * Leaderboard places: which tier of a pet each place on its leaderboard gets.
 *
 * A leaderboard pet's `source` is the board ("Total Acorns") and its `ranks` are the
 * places, best first, as { top, tier?, shiny? }: { top: 10, tier: "golden" } is a Golden
 * for the top 10. A place with no tier is one whose tier is not recorded. No DOM in
 * here, so it can be run under Node.
 */

import { t } from "./i18n.js";

const TIER_IDS = new Set(["normal", "golden", "toxic", "galaxy"]);

/** The usable `ranks` of a pet in the data, always an array. */
export function ranksOf(pet) {
  if (!Array.isArray(pet.ranks)) return [];
  return pet.ranks
    .filter((rank) => Number.isSafeInteger(rank?.top) && rank.top > 0)
    .map((rank) => ({ top: rank.top, tier: TIER_IDS.has(rank.tier) ? rank.tier : null, shiny: rank.shiny === true }));
}

/** "Top 10", or "Top 10 clans" on a board that ranks clans (its name says so). */
export function placeText(pet, rank) {
  return /\bClan\b/i.test(pet.source ?? "") ? t("Top {{count}} clans", { count: rank.top }) : t("Top {{place}}", { place: rank.top });
}

/** "Golden", "Shiny Golden", or "" for a place whose tier is not recorded. Tier names stay in English. */
export function prizeText(rank, variants) {
  if (!rank.tier) return "";
  const label = variants.find((v) => v.id === rank.tier)?.label ?? rank.tier;
  return rank.shiny ? `Shiny ${label}` : label;
}

/** What the hover card says for one tier: "Top 10 · Shiny: Top 3", or "" when no place gives it. */
export function tierPlaces(pet, tierId) {
  const base = pet.ranks.filter((rank) => !rank.shiny && (rank.tier === tierId || !rank.tier)).map((rank) => placeText(pet, rank));
  const shiny = pet.ranks.filter((rank) => rank.shiny && rank.tier === tierId).map((rank) => `Shiny: ${placeText(pet, rank)}`);
  return [...base, ...shiny].join(" · ");
}

/** The ranks and the note, one per line, for the list's tooltip. "" for a pet with neither. */
export function detailLines(pet, variants) {
  const lines = pet.ranks.map((rank) => [placeText(pet, rank), prizeText(rank, variants)].filter(Boolean).join(": "));
  return [...lines, pet.note].filter(Boolean).join("\n");
}

/** "Top 25 Total Acorns": the board with its last place, in English, for exported lists. */
export function rankedSource(pet) {
  const last = Math.max(0, ...pet.ranks.map((rank) => rank.top));
  return last ? `Top ${last} ${pet.source}` : pet.source;
}

/** What a search can find the pet by besides its name and sources: "top 10 total acorns", "500k robux". */
export function detailSearchText(pet) {
  return [...pet.ranks.map((rank) => `Top ${rank.top} ${pet.source}`), pet.note].filter(Boolean).join(" ");
}
