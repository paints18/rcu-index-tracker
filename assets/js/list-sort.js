/**
 * The list view's sort: which column the pets are ordered by, and which way.
 *
 * Kept free of the page and of the Exists counts (they are handed in) so it can be
 * tested on its own. Every sort is stable, so pets that tie keep the data's own order,
 * which is the in-game one.
 */

import { t } from "./i18n.js";

/** The choices of the Sort by menu, in menu order. Clicks ascending is the data's own order. */
export const SORT_OPTIONS = [
  { value: "clicks", label: t("Clicks") },
  { value: "name", label: t("Pet Name") },
  { value: "source", label: t("Source") },
  { value: "rarity", label: t("Rarity") },
  { value: "total", label: t("Exists: Total") },
  { value: "normal", label: t("Exists: {{tier}}", { tier: "Normal" }) },
  { value: "golden", label: t("Exists: {{tier}}", { tier: "Golden" }) },
  { value: "toxic", label: t("Exists: {{tier}}", { tier: "Toxic" }) },
  { value: "galaxy", label: t("Exists: {{tier}}", { tier: "Galaxy" }) },
  { value: "rainbow", label: t("Exists: {{tier}}", { tier: "Rainbow" }) },
];

export const DEFAULT_SORT = { key: "clicks", dir: "asc" };

const KEYS = new Set(SORT_OPTIONS.map((o) => o.value));

/** A saved or incoming sort, or the default when it is not one this page knows. */
export function cleanSort(sort) {
  if (!sort || typeof sort !== "object") return { ...DEFAULT_SORT };
  return {
    key: KEYS.has(sort.key) ? sort.key : DEFAULT_SORT.key,
    dir: sort.dir === "desc" ? "desc" : "asc",
  };
}

/** Whether a key sorts by an Exists count rather than by a pet's own fields. */
export const isExistKey = (key) => ["total", "normal", "golden", "toxic", "galaxy", "rainbow"].includes(key);

/** Every tier that has an Exists count, in column order. */
const COUNT_TIERS = ["normal", "golden", "toxic", "galaxy", "rainbow"];

/** Whether a pet has that tier. Rainbow is a Galaxy pet's fifth count; a Supreme or Ultimate pet has none. */
function hasTier(pet, tierId) {
  if (tierId === "rainbow") return pet.variants.includes("galaxy") && !String(pet.clicks ?? "").trim().endsWith("%");
  return pet.variants.includes(tierId);
}

/** Magnitude suffixes of the game's number format, smallest first. */
const SUFFIXES = ["K", "M", "B", "T", "Qd", "Qn", "Sx", "Sp", "O", "N", "De", "Ud", "DD", "tdD", "qdD", "QnD", "sxD", "SpD", "OcD", "NvD", "Vgn", "UVg", "DVg", "TVg", "qtV", "QnV", "SeV", "SPG", "OVG"];

/**
 * A clicks value as a sortable number: "1.5K" is 1500, "10Qd" is 1e16. A percentage
 * ("100%", a Supreme or Ultimate pet) is a different kind of number, so it is a
 * different group: { group: 1, value: 100 }. Null for a value that cannot be read.
 *
 * @param {string|null} clicks
 * @returns {{group: 0|1, value: number}|null}
 */
export function parseClicks(clicks) {
  const text = String(clicks ?? "").trim();
  const match = /^(\d+(?:\.\d+)?)(%|[A-Za-z]{1,3})?$/.exec(text);
  if (!match) return null;
  const number = Number(match[1]);
  if (match[2] === "%") return { group: 1, value: number };
  if (!match[2]) return { group: 0, value: number };
  const power = SUFFIXES.indexOf(match[2]);
  return power < 0 ? null : { group: 0, value: number * 10 ** (3 * (power + 1)) };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * The pets in the chosen order (Clicks, lowest first, is the data's own order). A pet with nothing to sort by (no source, a tier it
 * does not have, no count yet) goes last whichever way the sort runs.
 *
 * @param {object[]} pets
 * @param {{key: string, dir: "asc"|"desc"}} sort
 * @param {object} ctx
 * @param {Map<string, number>} ctx.sourceRank Source -> its place in the category's own order.
 * @param {Map<string, number>} ctx.rarityRank Rarity -> its place in the game's order.
 * @param {(pet: object, tierId: string) => number|null} ctx.countOf The Exists count of one tier.
 * @returns {object[]}
 */
export function sortPets(pets, sort, ctx) {
  const sign = sort.dir === "desc" ? -1 : 1;
  const { key } = sort;
  // The default is the data's own order, the in-game one. It is not re-sorted: a few
  // categories list a pet or two slightly out of click order, as the game does.
  if (key === "clicks" && sign === 1) return pets;

  // Each value is { group, value }; the group keeps one kind of value (the percentages
  // after the plain numbers) together whichever way the sort runs.
  const plain = (value) => (value == null ? null : { group: 0, value });
  const valueOf = (pet) => {
    switch (key) {
      case "clicks":
        return parseClicks(pet.clicks);
      case "name":
        return pet.name;
      case "source":
        return plain(pet.source && pet.source !== "-" ? ctx.sourceRank.get(pet.source) ?? null : null);
      case "rarity":
        return plain(ctx.rarityRank.get(pet.rarity) ?? null);
      case "total": {
        // Every count the pet has added up (not a column of its own). Null only when it has none.
        let sum = null;
        for (const tierId of COUNT_TIERS) {
          const count = hasTier(pet, tierId) ? ctx.countOf(pet, tierId) : null;
          if (count != null) sum = (sum ?? 0) + count;
        }
        return plain(sum);
      }
      default:
        return hasTier(pet, key) ? plain(ctx.countOf(pet, key)) : null;
    }
  };

  const keyed = pets.map((pet) => ({ pet, value: valueOf(pet) }));
  keyed.sort((a, b) => {
    if (a.value == null || b.value == null) return (a.value == null) - (b.value == null);
    if (key === "name") return sign * collator.compare(a.value, b.value);
    if (a.value.group !== b.value.group) return a.value.group - b.value.group;
    return sign * (a.value.value - b.value.value);
  });
  return keyed.map((entry) => entry.pet);
}
