/**
 * What the pet card shows that is worked out rather than stored: the clicks of a
 * tier or a shiny, and which update a pet came in with. No DOM in here, so it can
 * be run under Node.
 *
 * The tracker keeps one clicks value per pet (the normal tier's, as the game
 * displays it). The other tiers are that value times a fixed factor.
 */

/** Clicks factor of each tier, against the normal one. */
export const TIER_FACTORS = { normal: 1, golden: 2, toxic: 4, galaxy: 8 };

/** The rainbow tier (the game'"'"'s tier 5) is double the galaxy one. It is not one of the index'"'"'s variants. */
export const RAINBOW_FACTOR = 16;

/** A shiny is this many times its tier. */
export const SHINY_FACTOR = 1.5;

/** The game's number suffixes, smallest first; the index is the power of a thousand. */
const SUFFIXES = ["", "K", "M", "B", "T", "Qd", "Qn", "Sx", "Sp", "O", "N", "De", "Ud", "DD", "tdD", "qdD", "QnD", "sxD", "SpD", "OcD", "NvD", "Vgn", "UVg", "DVg", "TVg", "qtV", "QnV", "SeV", "SPG", "OVG"];

/** "110%": a Supreme or Ultimate pet, whose clicks are a percentage and do not scale by tier. */
export const isPercent = (clicks) => String(clicks ?? "").trim().endsWith("%");

/** "1.15N" -> { hundredths: 115, power: 10 }; null for a percentage, a blank or anything unreadable. */
export function parseClicks(clicks) {
  const match = /^(\d+(?:\.\d+)?)\s*([A-Za-z]*)$/.exec(String(clicks ?? "").trim());
  if (!match) return null;
  const power = SUFFIXES.indexOf(match[2]);
  if (power < 0) return null;
  return { hundredths: Math.round(Number(match[1]) * 100), power };
}

/**
 * A clicks value times a factor, written the way the game writes it: the next
 * suffix up once it reaches 1000, and cut off after two decimals, never rounded
 * (see "Clicks" in DEVELOPMENT.md). Past the last suffix it falls back to
 * "1.2e36" rather than guessing a name.
 *
 * Integer arithmetic on halves, so a factor of 1.5 does not drift.
 *
 * @param {string} clicks The pet's listed clicks, e.g. "1.5K".
 * @param {number} factor A multiple of 0.5.
 * @returns {string|null} Null when the clicks are not a plain number.
 */
export function scaleClicks(clicks, factor) {
  const parsed = parseClicks(clicks);
  if (!parsed) return null;

  let halves = parsed.hundredths * Math.round(factor * 2); // value x 200
  let power = parsed.power;
  while (halves >= 200000) {
    halves /= 1000;
    power += 1;
  }
  const hundredths = Math.floor(halves / 2 + 1e-9);
  const text = String(hundredths / 100);
  return power < SUFFIXES.length ? `${text}${SUFFIXES[power]}` : `${text}e${power * 3}`;
}

/**
 * A Supreme or Ultimate pet lists a percentage, and its tiers scale it far less than
 * the clicks of other pets: golden x1.1, toxic x1.25, galaxy x1.5, and a shiny x1.25 on
 * top, rounded down. As read off pets in game; the same numbers the wa-officer-hub
 * bot uses. Each factor is a [numerator, denominator] pair so the maths stays exact.
 */
export const PERCENT_TIER_FACTORS = { normal: [1, 1], golden: [11, 10], toxic: [5, 4], galaxy: [3, 2] };
export const PERCENT_SHINY_FACTOR = [5, 4];

/**
 * "110%" for a tier, or for its shiny, as the game shows it (cut off to a whole number).
 *
 * @param {string} percent The pet's listed percentage, e.g. "110%".
 * @param {string} tierId A key of PERCENT_TIER_FACTORS.
 * @param {boolean} [shiny]
 * @returns {string|null} Null for a value that is not a percentage or a tier that has no factor.
 */
export function scalePercent(percent, tierId, shiny = false) {
  const match = /^(\d+(?:\.\d+)?)\s*%$/.exec(String(percent ?? "").trim());
  const factor = PERCENT_TIER_FACTORS[tierId];
  if (!match || !factor) return null;
  const [sn, sd] = shiny ? PERCENT_SHINY_FACTOR : [1, 1];
  const hundredths = Math.round(Number(match[1]) * 100);
  return `${Math.floor((hundredths * factor[0] * sn) / (factor[1] * sd * 100))}%`;
}

/**
 * The clicks and the event currency a pet gives on one tier, base or shiny. A
 * percentage scales its own way (see scalePercent); a currency follows the tier and
 * shiny factors even on a Supreme or Ultimate, whose clicks are a percentage.
 *
 * @param {{clicks?: string, currency?: {name: string, amount: string}|null}} pet
 * @param {string} tierId A key of TIER_FACTORS, or "rainbow".
 * @param {boolean} [shiny]
 * @returns {{clicks: string|null, currency: string|null}} Null for a figure the pet has none of.
 */
export function tierFigures(pet, tierId, shiny = false) {
  const factor = tierId === "rainbow" ? RAINBOW_FACTOR : TIER_FACTORS[tierId];
  const times = shiny ? SHINY_FACTOR : 1;
  const scale = (value) => (value && factor ? scaleClicks(value, factor * times) : null);
  return {
    clicks: isPercent(pet.clicks) ? scalePercent(pet.clicks, tierId, shiny) : scale(pet.clicks),
    currency: scale(pet.currency?.amount),
  };
}

/**
 * Whether a search for `needle` finds a pet by its listed clicks or percentage.
 *
 * The number has to be whole, so "10" finds 10, 10K and 10% but not 100, and "1.5"
 * finds 1.5K but not 1.55K. A suffix may be half typed ("10q" finds 10Qd). "%" on
 * its own finds every percentage pet.
 *
 * @param {string|null} clicks The pet's listed clicks, e.g. "1.5K" or "110%".
 * @param {string} needle The search text, trimmed and lower-cased.
 */
export function matchesClicks(clicks, needle) {
  const value = String(clicks ?? "").trim().toLowerCase();
  if (needle === "%") return value.endsWith("%");
  if (!/^\d+(\.\d+)?([a-z]{1,3}|%)?$/.test(needle) || !value.startsWith(needle)) return false;
  return !/^[\d.]/.test(value.slice(needle.length));
}

/** The clicks as listed ("2.4K", "110%"), "—" for nothing. */
export function clicksLabel(text) {
  return text == null || text === "" ? "—" : String(text);
}

const normalize = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Which update each pet was added in, read out of the changelog. Only the tool that
 * backfills `added` in data/pets.json uses this (local/sources/build-added.mjs); the
 * card reads the field.
 *
 * Update entries list the pets they added ("Elf Egg: Elf Dog, Elf Cat."), so a
 * pet's name appearing as one item of an "Update N" entry means that update added
 * it. The earliest such entry wins. Pets from before the changelog started have no
 * entry; the card says so rather than guessing.
 *
 * @param {{entries?: object[]}} doc data/updates.json
 * @returns {Map<string, {title: string, date: string}>} normalized pet name -> entry
 */
export function buildAddedIndex(doc) {
  const added = new Map();
  const entries = (Array.isArray(doc?.entries) ? doc.entries : [])
    .filter((entry) => /^update\b/i.test(entry?.title ?? ""))
    .sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));

  const lines = (items) =>
    (items ?? []).flatMap((item) => (typeof item === "string" ? [item] : [item?.text ?? "", ...lines(item?.items)]));

  for (const entry of entries) {
    const found = { title: entry.title, date: entry.date ?? "" };
    for (const line of [...lines(entry.items), entry.body ?? ""]) {
      // The parenthesised part is the egg or shop, not a pet.
      for (const piece of line.replace(/\([^)]*\)/g, ",").split(/[,;:]|\.(?=\s|$)/)) {
        const key = normalize(piece);
        if (key && !added.has(key)) added.set(key, found);
      }
    }
  }
  return added;
}

/** The update a pet came in with, or null when the changelog never mentions it. */
export const addedIn = (added, pet) => added.get(normalize(pet.name)) ?? null;

/**
 * What the card shows for "Added in" and "Date added", from a pet's `added` and the
 * `releases` table in data/pets.json.
 *
 * A pet comes out in exactly one update. The date is the day that update was released
 * (7pm UTC), or null when it has no recorded date, in which case the card shows a dash.
 *
 * @param {Record<string, {date?: string, title?: string, label?: string}>|null|undefined} releases
 * @param {number|string|null|undefined} key The pet's `added`.
 * @returns {{label: string, date: string|null}|null} Null when the pet has no `added`.
 */
export function addedInfo(releases, key) {
  if (key == null || key === "") return null;
  const release = releases?.[key] ?? {};
  // A release that is not a numbered update ("Launch", "City Update") carries its own label.
  const label = release.label ?? `Update ${key}${release.title ? `: ${release.title}` : ""}`;
  return { label, date: release.date ?? null };
}
