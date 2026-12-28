/** Pure rendering helpers. These build DOM; main.js owns state and events. */

import { t, formatNumber, formatDate } from "./i18n.js";
import { moreSourcesText } from "./data.js";
import { detailLines } from "./ranks.js";
import { existCount, existCountsLoaded } from "./exist-counts.js";

/**
 * Tag an element with the variant it represents. The stylesheet maps
 * `[data-variant="golden"]` to the right colour, so palette names live in CSS
 * only — this file previously hardcoded `var(--v-golden)`, which silently broke
 * every variant colour the moment those variables were renamed.
 */
function tagVariant(node, variantId) {
  node.dataset.variant = variantId;
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function percent(done, total) {
  if (!total) return 0;
  return Math.round((done / total) * 100);
}

/**
 * A tier's share to one decimal, never rounded up to 100 while pets are still
 * missing (1522 of 1523 reads 99.9%, not 100%).
 */
export function tierPercent(done, total) {
  if (!total) return 0;
  return Math.floor((done / total) * 1000) / 10;
}

/**
 * How long ago a linked profile was last imported or refreshed, coarse on
 * purpose: "Refreshed 3 min ago", "Refreshed 2 hours ago", "Refreshed yesterday".
 * Empty for a profile that has never been refreshed.
 */
export function syncedAgo(iso, now = Date.now()) {
  const time = Date.parse(iso ?? "");
  if (!Number.isFinite(time)) return "";
  const minutes = Math.max(0, Math.floor((now - time) / 60000));
  if (minutes < 1) return t("Refreshed just now");
  if (minutes < 60) return t("Refreshed {{minutes}} min ago", { minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("Refreshed {{count}} hours ago", { count: hours });
  const days = Math.floor(hours / 24);
  if (days === 1) return t("Refreshed yesterday");
  if (days < 30) return t("Refreshed {{count}} days ago", { count: days });
  return t("Refreshed {{date}}", { date: formatDate(new Date(time), {}) });
}

/* ---------- fitting text to a fixed column ---------- */

/**
 * How far a value is allowed to shrink, as a fraction of the body type.
 *
 * A value past this is wider than its column no matter what, so the column gives
 * way instead — an unreadable name is a worse outcome than a wide column, and at
 * this point the value is so far over the cap that the cap itself is what wants
 * revisiting (see WIDTH_CAP in data.js).
 */
const MIN_FIT = 0.7;

/**
 * Which columns are set in something other than the plain body cell type, and
 * the modifier that reproduces it on their ruler. A ruler in a different type
 * from the column it is measuring for would quietly hand back the wrong number,
 * so Pet (larger and heavier) and Clicks (tabular figures, which are a different
 * width from the proportional ones) each measure in their own.
 */
const RULER_TYPE = { name: " is-name", clicks: " is-clicks" };

/** Off-screen rulers, one per column type. Built on demand, kept for the page. */
const rulers = new Map();
const measured = new Map();

/**
 * Measure a string in the exact type of the body cells it will be drawn in.
 *
 * The ruler is a real element in the real font rather than a canvas or a `ch`
 * estimate, for the same reason the column sizers are (see textHead): these are
 * proportional faces, and nothing but the browser knows what a given string
 * actually measures in one. The stylesheet gives .fit-probe the same rules as
 * the sizers, so the two cannot drift apart.
 *
 * Widths are cached forever, keyed by column and string, which is what keeps
 * this off the path of a filter keystroke: every value is measured once and
 * re-rendered from cache after that. Nothing that would change a width changes
 * while the page is open, and browser zoom scales the ruler and the value together, so the RATIO these
 * are used for survives it either way.
 */
function measure(text, column) {
  const type = RULER_TYPE[column] ?? "";
  const key = `${type}\n${text}`;
  const hit = measured.get(key);
  if (hit !== undefined) return hit;

  let ruler = rulers.get(type);
  if (!ruler) {
    ruler = el("span", `fit-probe${type}`);
    document.body.append(ruler);
    rulers.set(type, ruler);
  }

  ruler.textContent = text;
  const width = ruler.getBoundingClientRect().width;
  measured.set(key, width);
  return width;
}

/**
 * Shrink a value that is wider than the space its column reserves.
 *
 * The columns are held to a fixed width by samples that exclude outliers, so a
 * value longer than every sample would otherwise push its column wider — in
 * every category, not just the one the long pet is in, since the samples are
 * dataset-wide. Scaling the type down instead keeps the value fully readable and
 * the column exactly where it was.
 *
 * The scale is measured against the very samples that set the width, so a fitted
 * value lands at the column's own width by construction; it does not depend on
 * the viewport or how much slack the table happens to have.
 * Rounded down, since text width tracks font size closely but not exactly, and
 * the rounding has to fall on the safe side of the column edge.
 *
 * @param {string} text The value about to be drawn.
 * @param {string[]} samples The column's width samples (see widestValues).
 * @param {string} column Which column it is being drawn in.
 * @returns {number|null} A font size as a fraction of the body type, or null if
 *   the value already fits and should be left alone.
 */
function fitScale(text, samples, column) {
  if (!text || !samples?.length) return null;

  const room = Math.max(...samples.map((sample) => measure(sample, column)));
  const needed = measure(text, column);
  if (!room || needed <= room) return null;

  return Math.max(MIN_FIT, Math.floor((room / needed) * 100) / 100);
}

/**
 * A body cell whose text is shrunk rather than allowed to widen its column.
 *
 * The scale goes on a span inside the cell, not on the cell itself: `em` there
 * resolves against the column's own type, so one number works for the Pet column
 * and the smaller three alike, and the cell keeps its padding at full size. The
 * span carries no styling of its own — .fit is a marker, there to make a shrunk
 * value obvious in the inspector, and the size is inline because it is a
 * different number for every value.
 */
/**
 * The Source cell: the main source, then "+N" for a pet with more (hover for the full
 * list, and for a leaderboard's places or the note). The sizer rows are measured with the "+N" included, so it fits like the name.
 */
function sourceCell(pet, samples, variants) {
  const main = pet.source && pet.source !== "-" ? pet.source : "—";
  const more = moreSourcesText(pet);
  const cell = textCell("source", more ? `${main} ${more}` : main, samples);
  cell.title = [more && pet.sources.join(", "), detailLines(pet, variants)].filter(Boolean).join("\n");
  if (!cell.title) cell.removeAttribute("title");
  return cell;
}

function textCell(column, value, samples) {
  const cell = el("td", `col-${column}`);
  const scale = fitScale(value, samples, column);

  if (scale == null) {
    cell.textContent = value;
  } else {
    const fitted = el("span", "fit", value);
    fitted.style.fontSize = `${scale}em`;
    cell.append(fitted);
  }
  return cell;
}

/**
 * The small pet picture at the start of a name cell. Lazy, so a long category
 * only fetches the icons scrolled into view.
 */
function petIcon(src) {
  if (!src) return el("span", "pet-icon");
  const img = el("img", "pet-icon");
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  img.draggable = false;
  img.src = src;
  return img;
}

/* ---------- category nav ---------- */

export function renderCategoryNav(index, perCategory, activeId) {
  const fragment = document.createDocumentFragment();

  for (const cat of index.categories) {
    const button = el("button", "cat-pill");
    button.type = "button";
    button.dataset.categoryId = cat.id;
    button.append(cat.label);

    if (cat.totalTicks === 0) {
      // Categories with no pets yet (event eggs awaiting data) stay visible but
      // muted, so it is obvious they exist and are simply not filled in.
      button.classList.add("is-empty");
      button.append(el("span", "pill-count", t("pending")));
    } else {
      const done = perCategory.get(cat.id) ?? 0;
      button.append(el("span", "pill-count", `${formatNumber(done)}/${formatNumber(cat.totalTicks)}`));
    }

    if (cat.id === activeId) {
      button.classList.add("is-active");
      button.setAttribute("aria-current", "true");
    }
    fragment.append(button);
  }
  return fragment;
}

/* ---------- summary ---------- */

export function renderVariantSummary(variants, doneByVariant, totalByVariant) {
  const fragment = document.createDocumentFragment();

  for (const variant of variants) {
    const total = totalByVariant.get(variant.id) ?? 0;
    const done = doneByVariant.get(variant.id) ?? 0;

    const item = tagVariant(el("li"), variant.id);
    item.append(el("div", "vs-label", variant.label));
    item.append(el("div", "vs-value", `${formatNumber(done)} / ${formatNumber(total)}`));
    // How far through the tier, and what is left of it.
    const missing = total - done;
    item.append(el("div", "vs-meta", missing > 0
      ? `${formatNumber(tierPercent(done, total))}% \u00b7 ${t("{{count}} missing", { count: missing })}`
      : t("Complete", { context: "tier" })));
    fragment.append(item);
  }
  return fragment;
}

/* ---------- table ---------- */

/**
 * @typedef {object} HeadCounts Everything the head says, measured over the rows
 *   currently on screen.
 * @property {Map<string, number>} done Boxes caught, per variant.
 * @property {Map<string, number>} total Boxes that exist, per variant.
 */

/**
 * The string every column's count is sized to hold, drawn once and hidden.
 *
 * Read it as a width, not as a number — the two halves are different lengths
 * because the total is the only thing that has to fit and the rest is chosen for
 * looks. This string IS the width of a variant column, and it is deliberately wider
 * than any count can be: nine digits is orders of magnitude past what the data
 * can reach (the whole index is 2,498 boxes, and one column of one category is a
 * fraction of that), so no count can outgrow it and start resizing its column
 * again. The slack left over is the point rather than a side effect — it is what
 * the label sits in, and the reason it is not crammed against the checkbox.
 * Give or take a digit is a spacing decision, not a correctness one.
 *
 * Fixed rather than each column's own widest value, so every variant column
 * reserves the same width and they stay uniform with each other.
 */
const COUNT_WIDTH = "0000/00000";

/** Boxes only display what the game says: out of the tab order, not editable. */
function readOnly(input) {
  input.tabIndex = -1;
  input.setAttribute("aria-readonly", "true");
  input.addEventListener("click", (event) => event.preventDefault());
}

/**
 * Build a variant's header cell: its name and the count of pets shown.
 *
 * @param {string} columnId The variant id.
 */
function headCell(className, columnId, label, variantId) {
  const cell = el("th", className);
  cell.scope = "col";

  const wrap = el("span", "vhead");
  if (variantId) tagVariant(wrap, variantId);

  wrap.dataset.column = columnId;

  const text = el("span", "vhead-text");
  text.append(el("span", "vhead-name", label));

  // Two counts stacked in one grid cell: an invisible four-digit pair that holds
  // the width open and the live one drawn over it. See setCount.
  const count = el("span", "vhead-count");
  count.append(el("span", "vhead-count-max", COUNT_WIDTH));
  count.append(el("span", "vhead-count-now"));
  text.append(count);

  wrap.append(text);
  cell.append(wrap);
  return cell;
}

/**
 * A plain text column's header, carrying the width of the whole dataset.
 *
 * The label and every width sample land in one grid cell, stacked on top of each
 * other: the column ends up as wide as the widest of them and no taller than the
 * label, because the samples are drawn at zero height. Without this a column is
 * only as wide as the category it is showing, so switching worlds shifted every
 * column beside it — the pet names in World 1 are nothing like the pet names in
 * World 12.
 *
 * The samples are hidden with `visibility`, not skipped, precisely because
 * hidden content still takes up space. They must be measured in the body's type,
 * not the header's, since it is the body cells they are standing in for — hence
 * .col-sizer's own font rules.
 *
 * @param {string[]} samples Candidates for the widest value (see widestValues).
 * @param {string} [sortKey] Makes the label a button that sets Sort by to this column
 *   (see main.js). Its arrow is drawn outside the label's box (see .sort-btn), so a
 *   sortable header is exactly as wide as a plain one.
 */
function textHead(className, label, samples = [], sortKey = null) {
  const cell = el("th", className);
  cell.scope = "col";

  const stack = el("span", "head-stack");
  if (sortKey) {
    const button = el("button", "sort-btn", label);
    button.type = "button";
    button.dataset.sort = sortKey;
    stack.append(button);
  } else {
    stack.append(el("span", null, label));
  }
  for (const sample of samples) stack.append(el("span", "col-sizer", sample));

  cell.append(stack);
  return cell;
}

/** The short names over the Exists counts, one per tier column and then Rainbow. */
const TIER_ABBREVIATIONS = { normal: "N", golden: "G", toxic: "T", galaxy: "GAL", rainbow: "R" };

/**
 * The Exists header: its name, and under it a short label over each count (N G T GAL R),
 * laid out on the same grid as the counts in the rows. The name sorts by the total of every
 * count and each label by its own tier (see the Sort by menu); the label of the tier the
 * list is sorted by is marked (see syncSortHeads).
 *
 * @param {{id: string, label: string}[]} tiers The category's tier columns.
 */
function existsHead(tiers) {
  const cell = el("th", "col-exists");
  cell.scope = "col";
  const wrap = el("span", "exists-head");
  const name = el("button", "sort-btn", t("Exists"));
  name.type = "button";
  name.dataset.sort = "total";
  wrap.append(name);
  const labels = el("span", "exists-slots exists-heads");
  labels.style.setProperty("--slots", tiers.length);
  for (const tier of [...tiers, { id: "rainbow", label: "Rainbow" }]) {
    const slot = tagVariant(el("button", "sort-btn", TIER_ABBREVIATIONS[tier.id] ?? tier.label.slice(0, 1)), tier.id);
    slot.type = "button";
    slot.dataset.sort = tier.id;
    labels.append(slot);
  }
  wrap.append(labels);
  cell.append(wrap);
  return cell;
}

/** The first and last tier columns carry the side room and the divider; see .col-tiers-start. */
function tierColumnClass(i, count) {
  return `col-variant${i === 0 ? " col-tiers-start" : ""}${i === count - 1 ? " col-tiers-end" : ""}`;
}

export function renderTableHead(variants, category, counts, widest = {}) {
  const row = el("tr");
  row.append(textHead("col-name", t("Pet Name"), widest.name, "name"));
  row.append(textHead("col-source", t("Source"), widest.source, "source"));
  row.append(textHead("col-rarity", t("Rarity"), widest.rarity, "rarity"));
  row.append(textHead("col-clicks", t("Clicks"), widest.clicks, "clicks"));

  // Only show variant columns that at least one pet in this category has. Note
  // this is the CATEGORY, not the filtered scope: columns appearing and
  // vanishing as you type in the search box would be far more disorienting than
  // a column that is briefly empty.
  const used = usedVariants(variants, category);
  row.append(existsHead(used));

  used.forEach((variant, i) => {
    row.append(headCell(tierColumnClass(i, used.length), variant.id, variant.label, variant.id));
  });

  const head = document.createDocumentFragment();
  head.append(row);
  syncTableHead(row, used, counts);
  return { head, used };
}

/**
 * Bring an already-rendered head in line with the current scope.
 *
 * Updated in place rather than rebuilt, for the same reason rows are (see syncRow).
 */
export function syncTableHead(headRow, used, counts) {
  const cellFor = (columnId) => headRow.querySelector(`.vhead[data-column="${columnId}"]`);

  /**
   * Write a count that cannot resize its own column.
   *
   * "0/138" is narrower than "138/138", and these columns are sized by their
   * content, so a count left to its own width would drag the table sideways as
   * the filters change.
   *
   * Only the live half is written here. The width is held open by COUNT_WIDTH,
   * hidden in the same grid cell and already in place, which measures the space
   * in the real font — `ch` units could not, since the slash is not a digit.
   */
  const setCount = (wrap, done, total) => {
    wrap.querySelector(".vhead-count-now").textContent = `${done}/${total}`;
  };

  for (const variant of used) {
    const wrap = cellFor(variant.id);
    if (!wrap) continue;
    setCount(wrap, counts.done.get(variant.id) ?? 0, counts.total.get(variant.id) ?? 0);
  }
}

/**
 * The pet's variants, less any that `gone` names (Hide 0 exists; see exist-counts.js).
 * Everything that counts, filters or draws a pet's tiers goes through this, so the
 * option cannot apply in one place and not another.
 */
export function liveVariants(pet, gone = null) {
  return gone ? pet.variants.filter((v) => !gone(pet.slug, v)) : pet.variants;
}

export function usedVariants(variants, category) {
  const present = new Set();
  for (const pet of category.pets) {
    for (const variantId of pet.variants) present.add(variantId);
  }
  return variants.filter((v) => present.has(v.id));
}

/* ---------- Exists column ---------- */

const shortCount = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
/** Rarities the game keeps no exist counter for. */
const NO_COUNTER_RARITIES = new Set(["Common", "Uncommon", "Rare", "Epic"]);

/**
 * Fill a pet's Exists cell from the loaded counts (see exist-counts.js).
 *
 * Empty until the counts have loaded, and always for a pet below Legendary (the
 * game keeps no counter for it). After that, "—" for a pet with no counts yet;
 * otherwise one slot per tier column the category shows plus one for Rainbow, so
 * the counts line up from row to row: a
 * short count tinted like the tier, "—" for a tier the pet has but the game keeps
 * no count for, and blank for a tier the pet does not have. A count is the normal
 * and the shiny pets together.
 *
 * With Hide 0 exists on (`gone`, see renderRows) a tier the game counts none of is
 * blank, the same as a tier the pet does not have, so a 0 is never drawn.
 *
 * @param {{id: string, label: string}[]} tiers The category's tier columns (see usedVariants).
 * @param {((slug: string, variant: string) => boolean) | null} [gone]
 */
export function fillExistsCell(cell, pet, tiers, gone = null) {
  cell.replaceChildren();
  if (!existCountsLoaded()) return;
  // The game keeps no counter below Legendary, so those cells stay blank, not "—".
  if (NO_COUNTER_RARITIES.has(pet.rarity)) return;

  // Rainbow is not a column of the table (it cannot be indexed), but it has a count.
  // Every pet gets its slot so the counts line up; only a pet with a Galaxy tier has a
  // Rainbow one, and never a Supreme or Ultimate.
  const rainbow = {
    id: "rainbow",
    label: "Rainbow",
    has: pet.variants.includes("galaxy") && !String(pet.clicks ?? "").trim().endsWith("%") && !gone?.(pet.slug, "rainbow"),
  };
  const shown = [
    ...tiers.map((tier) => ({ ...tier, has: pet.variants.includes(tier.id) && !gone?.(pet.slug, tier.id) })),
    rainbow,
  ];
  const counts = shown.map((tier) => (tier.has ? existCount(pet.slug, tier.id) : null));
  if (counts.every((count) => count == null)) {
    cell.textContent = "—";
    return;
  }

  const slots = el("span", "exists-slots");
  // The tier slots have a fixed width; the Rainbow one after them is as wide as its content.
  slots.style.setProperty("--slots", tiers.length);
  shown.forEach((tier, i) => {
    const count = counts[i];
    slots.append(tagVariant(el("span", null, !tier.has ? "" : count == null ? "—" : shortCount.format(count)), tier.id));
  });
  cell.append(slots);
}

/** Fill every Exists cell already in the table, once the counts arrive. */
export function fillExistsCells(tbody, lookup, tiers, gone = null) {
  for (const row of tbody.querySelectorAll("tr[data-slug]")) {
    const pet = lookup(row.dataset.slug);
    const cell = row.querySelector("td.col-exists");
    if (pet && cell) fillExistsCell(cell, pet, tiers, gone);
  }
}

/**
 * @param {object} [widest] The per-column width samples (see widestValues). The
 *   rows are measured against the same samples the head is sized by, so a value
 *   too long for its column shrinks instead of widening it.
 * @param {(pet: object) => string|null} [iconFor] A pet's icon URL, drawn left of
 *   its name. A pet with none keeps an empty slot, so the names stay in line.
 * @param {((slug: string, variant: string) => boolean) | null} [gone] Hide 0 exists: a
 *   tier it names is drawn like a tier the pet does not have.
 */
export function renderRows(pets, progress, usedVariantList, widest = {}, iconFor = () => null, gone = null) {
  const fragment = document.createDocumentFragment();

  for (const pet of pets) {
    const caught = new Set(progress[pet.slug] ?? []);
    const row = el("tr");
    row.dataset.slug = pet.slug;

    const name = textCell("name", pet.name, widest.name);
    name.prepend(petIcon(iconFor(pet)));
    row.append(name);
    row.append(sourceCell(pet, widest.source, usedVariantList));
    row.append(textCell("rarity", pet.rarity ?? "—", widest.rarity));
    row.append(textCell("clicks", pet.clicks ?? "—", widest.clicks));
    const exists = el("td", "col-exists");
    fillExistsCell(exists, pet, usedVariantList, gone);
    row.append(exists);

    usedVariantList.forEach((variant, i) => {
      const cell = el("td", tierColumnClass(i, usedVariantList.length));

      // A cell is left empty when the variant does not exist for this pet, which
      // is different from an unchecked box ("exists but not caught").
      if (liveVariants(pet, gone).includes(variant.id)) {
        const label = tagVariant(el("label", "tick"), variant.id);

        const input = document.createElement("input");
        input.type = "checkbox";
        input.dataset.slug = pet.slug;
        input.dataset.variant = variant.id;
        input.setAttribute("aria-label", `${variant.label} ${pet.name}`);
        readOnly(input);

        label.append(input);
        cell.append(label);
      }
      row.append(cell);
    });

    // One code path decides what a row looks like, at build time and after every
    // in-place edit, so the two can never drift apart.
    syncRow(row, pet, caught, gone);
    fragment.append(row);
  }
  return fragment;
}

/**
 * Bring an already-rendered row in line with progress: the variant boxes and the
 * completion tint.
 *
 * This is what lets a range fill touch two hundred rows without rebuilding the
 * table under the pointer. It re-asserts every box from stored progress rather
 * than trusting the click that caused it, so a write that fell back to memory on
 * a quota error still leaves the checkbox showing the truth.
 *
 * @param {HTMLTableRowElement} row
 * @param {object} pet
 * @param {Set<string>} caught Variant ids caught for this pet.
 * @param {((slug: string, variant: string) => boolean) | null} [gone] See renderRows.
 */
export function syncRow(row, pet, caught, gone = null) {
  const variants = liveVariants(pet, gone);
  const owned = variants.filter((v) => caught.has(v)).length;
  const complete = variants.length > 0 && owned === variants.length;

  for (const input of row.querySelectorAll("input[data-variant]")) {
    input.checked = caught.has(input.dataset.variant);
  }
  row.classList.toggle("is-complete", complete);
}

/* ---------- selects ---------- */

/**
 * Hold a menu's width open with the longest values in the whole dataset.
 *
 * These menus are refilled from the category on screen, so their natural width
 * is a different number in every world and the filter row shuffles as you switch
 * between them. Written once, from data that does not change while the page is
 * open — the widest samples, plus whatever placeholder sits above them.
 *
 * @param {HTMLElement} sizer
 * @param {string[]} samples
 */
export function fillSizer(sizer, samples = []) {
  if (!sizer) return;
  sizer.replaceChildren(...samples.map((sample) => el("span", null, sample)));
}

/**
 * A drop-down made of a select-looking button and a list that opens under it,
 * drawn by the page instead of the browser so every menu looks the same in
 * every browser. Two kinds:
 *
 *  - single (default): pick one option and the list closes. The first option is
 *    usually the "no filter" entry, e.g. { value: "", label: "All sources" }.
 *  - multiple: a checklist. Nothing ticked means "no filter", so the button
 *    reads as `allLabel`; one tick shows its name, more show `countLabel(n)`.
 *
 * Single options may be `disabled`: shown greyed out and not pickable.
 *
 * A checklist can be searchable: a search box sits at the top of the list, takes
 * focus when the list opens, and narrows the rows as you type (Enter ticks the
 * first match). A row also matches by the heading it sits under. A searchable checklist puts Clear under the search box rather than
 * at the foot, where a long list would bury it. Checklist options may also carry a
 * `group`; the list then shows a heading above each run of options that share one,
 * so the caller has to keep an option's group-mates next to each other. The
 * headings are separators only, and are hidden when a search leaves none of their
 * rows.
 *
 * Inside a dialog the list is placed against the window rather than its menu; see
 * `floating` below for why.
 *
 * Dismissed by a click anywhere else, Escape, or focus leaving it. Arrow keys
 * move between the rows. `setOptions` rebuilds the list, e.g. per category.
 *
 * @param {object} cfg
 * @param {HTMLButtonElement} cfg.button
 * @param {HTMLElement} cfg.panel  Child of the element that wraps the button.
 * @param {boolean} [cfg.multiple]
 * @param {string} [cfg.searchLabel]  multiple only: turns on the search box; used as its placeholder and label.
 * @param {string} [cfg.allLabel]  multiple only: button text while nothing is ticked.
 * @param {(n: number) => string} [cfg.countLabel]  multiple only: text for 2 or more ticked.
 * @param {(value: string | string[]) => void} cfg.onChange
 */
export function mountMenu({ button, panel, multiple = false, searchLabel = "", allLabel = "", countLabel, onChange }) {
  const wrap = panel.parentElement;
  let options = []; // [{ value, label, group? (checklist), disabled? (single) }]
  let selected = multiple ? [] : "";

  panel.setAttribute("role", multiple ? "group" : "listbox");
  // Pressing on part of the list that cannot take focus (a row's blank space, a
  // heading) moves focus to the nearest ancestor that can, which in a dialog is
  // the dialog itself and so reads as focus leaving the menu. Letting the list
  // take it keeps focus inside.
  panel.tabIndex = -1;

  const rows = () => [...panel.querySelectorAll(".menu-row:not(:disabled):not([hidden])")];

  // Built once and kept across renderPanel, so typing is not lost when the rows are rebuilt.
  const search = multiple && searchLabel ? el("input", "menu-search") : null;
  const noMatch = search ? el("div", "menu-empty", t("No matches")) : null;
  if (search) {
    search.type = "text";
    search.placeholder = searchLabel;
    search.autocomplete = "off";
    search.spellcheck = false;
    search.setAttribute("aria-label", searchLabel);
    noMatch.hidden = true;
  }

  /**
   * Show only the rows whose label contains what was typed. A row also matches when
   * the heading it sits under does, so typing a section's name lists all of it.
   */
  const applyFilter = () => {
    if (!search) return;
    const query = search.value.trim().toLowerCase();
    let shown = 0;
    // A section heading stays only while at least one of its rows does.
    let heading = null;
    let headingShown = false;
    let headingText = "";
    const closeHeading = () => {
      if (heading) heading.hidden = !headingShown;
    };
    for (const node of panel.children) {
      if (node.classList.contains("menu-group")) {
        closeHeading();
        heading = node;
        headingShown = false;
        headingText = node.textContent.toLowerCase();
      } else if (node.classList.contains("menu-row") && !node.classList.contains("menu-clear")) {
        const match =
          !query || node.textContent.toLowerCase().includes(query) || headingText.includes(query);
        node.hidden = !match;
        if (match) {
          shown++;
          headingShown = true;
        }
      }
    }
    closeHeading();
    noMatch.hidden = shown > 0;
  };

  // Inside a dialog the list is placed against the window instead of its menu. An
  // absolutely placed list that runs past the foot of a scrolling dialog makes the
  // dialog grow a scrollbar of its own, and a tall list near the bottom would sit
  // half out of view; placed this way it can also flip to open upward.
  // Asked each time rather than once, because a menu can be built before it is in the dialog.
  const floating = () => Boolean(panel.closest("dialog"));

  const place = () => {
    const box = button.getBoundingClientRect();
    const below = innerHeight - box.bottom - 12;
    const above = box.top - 12;
    const up = below < 220 && above > below;
    const room = Math.max(120, Math.min(innerHeight * 0.6, up ? above : below));
    const width = panel.getBoundingClientRect().width;
    Object.assign(panel.style, {
      position: "fixed",
      margin: "0",
      left: `${Math.max(8, Math.min(box.left, innerWidth - width - 8))}px`,
      top: up ? "auto" : `${box.bottom + 4}px`,
      bottom: up ? `${innerHeight - box.top + 4}px` : "auto",
      maxHeight: `${room}px`,
    });
  };

  const setOpen = (open, focusRow = false) => {
    const wasOpen = !panel.hidden;
    // Measured, and taken out of the flow, before the list is shown: an in-flow
    // list can stretch a dialog for an instant, which narrows the button.
    const buttonWidth = button.getBoundingClientRect().width;
    if (open !== wasOpen) {
      panel.style.cssText = "";
      if (open && floating()) panel.style.position = "fixed";
    }
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open !== wasOpen) {
      if (search) {
        search.value = "";
        applyFilter();
      }
      if (open) {
        // At least as wide as the button. `min-w-full` means the window, not the
        // button, once the list is placed against the window.
        panel.style.minWidth = `${buttonWidth}px`;
        if (floating()) place();
        // Hold the full list's width while the rows are narrowed, or the list
        // would shrink and jump about under the cursor as you type.
        if (search) panel.style.minWidth = `${Math.max(buttonWidth, panel.getBoundingClientRect().width)}px`;
        if (floating()) place();
      }
      if (floating()) {
        const method = open ? "addEventListener" : "removeEventListener";
        window[method]("resize", place);
        window[method]("scroll", place, true);
      }
    }
    if (open && focusRow) {
      const list = rows();
      const on = list.find((row) => row.classList.contains("is-on")) ?? list[0];
      (on?.querySelector("input") ?? on)?.focus();
    } else if (open && search) {
      search.focus();
    }
  };

  const labelOf = (value) => options.find((o) => o.value === value)?.label ?? "";

  const renderButton = () => {
    if (!multiple) {
      button.textContent = labelOf(selected);
    } else if (selected.length === 0) {
      button.textContent = allLabel;
    } else {
      button.textContent = selected.length === 1 ? labelOf(selected[0]) : countLabel(selected.length);
    }
  };

  const renderPanel = () => {
    if (!multiple) {
      panel.replaceChildren(
        ...options.map((option) => {
          const row = el("button", "menu-row", option.label);
          row.type = "button";
          row.disabled = Boolean(option.disabled);
          row.setAttribute("role", "option");
          row.setAttribute("aria-selected", String(option.value === selected));
          row.classList.toggle("is-on", option.value === selected);
          row.addEventListener("click", () => {
            const changed = option.value !== selected;
            selected = option.value;
            renderButton();
            renderPanel();
            setOpen(false);
            button.focus();
            if (changed) onChange(selected);
          });
          return row;
        }),
      );
      return;
    }

    const clear = el("button", "menu-row menu-clear", t("Clear"));
    clear.type = "button";
    clear.disabled = selected.length === 0;
    clear.addEventListener("click", () => {
      selected = [];
      for (const input of panel.querySelectorAll("input[type=checkbox]")) {
        input.checked = false;
        input.closest("label").classList.remove("is-on");
      }
      clear.disabled = true;
      renderButton();
      onChange([]);
    });

    let group = null;
    const checks = options.flatMap((option) => {
      const row = el("label", "menu-row");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = option.value;
      input.checked = selected.includes(option.value);
      row.classList.toggle("is-on", input.checked);
      input.addEventListener("change", () => {
        row.classList.toggle("is-on", input.checked);
        // Kept in the list's own order, however the ticks were made.
        selected = options.map((o) => o.value).filter((v) =>
          v === option.value ? input.checked : selected.includes(v),
        );
        clear.disabled = selected.length === 0;
        renderButton();
        onChange([...selected]);
      });
      row.append(input, el("span", null, option.label));
      if (!option.group || option.group === group) return [row];
      group = option.group;
      const heading = el("div", "menu-group", group);
      heading.setAttribute("role", "presentation");
      return [heading, row];
    });
    panel.replaceChildren(...(search ? [search, clear] : []), ...checks, ...(search ? [noMatch] : [clear]));
    applyFilter();
  };

  search?.addEventListener("input", applyFilter);
  search?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const first = rows().find((row) => !row.classList.contains("menu-clear"));
    first?.querySelector("input")?.click();
  });

  button.addEventListener("click", () => setOpen(panel.hidden));
  document.addEventListener("click", (event) => {
    if (!panel.hidden && !wrap.contains(event.target)) setOpen(false);
  });
  wrap.addEventListener("focusout", (event) => {
    if (!panel.hidden && event.relatedTarget && !wrap.contains(event.relatedTarget)) setOpen(false);
  });
  wrap.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      setOpen(false);
      button.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (panel.hidden) return setOpen(true, true);
    const list = [...(search ? [search] : []), ...rows().map((row) => row.querySelector("input") ?? row)];
    const at = list.indexOf(document.activeElement);
    const next = event.key === "ArrowDown" ? at + 1 : at - 1;
    list[(next + list.length) % list.length]?.focus();
  });

  return {
    /** Grey the menu out and shut its list; a disabled menu keeps its text. */
    setDisabled(disabled) {
      button.disabled = disabled;
      if (disabled) setOpen(false);
    },

    /**
     * Replace the choices. `value` is the current pick: a string, or for a
     * multiple menu an array. Anything no longer on offer falls back to the
     * first option (single) or is dropped (multiple).
     *
     * @param {(string | { value: string, label: string })[]} next
     * @param {string | string[]} [value]
     */
    setOptions(next, value) {
      options = next.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
      if (multiple) {
        selected = options.map((o) => o.value).filter((v) => (value ?? []).includes(v));
      } else {
        selected = options.some((o) => o.value === value) ? value : (options[0]?.value ?? "");
      }
      renderButton();
      renderPanel();
    },
  };
}

/**
 * A drop-down built from nothing, for places with no markup to mount onto (the
 * dialogs): the button, the width sizer and the list, inside a `.select-wrap`, then
 * mounted with mountMenu. The sizer holds the width open at the widest option, as
 * the page's own menus do, so the menu does not change size as its options do.
 *
 * Takes mountMenu's options, plus:
 *
 * @param {object} cfg
 * @param {string} cfg.id  The button's id.
 * @param {string} [cfg.labelledBy]  Id of the element that labels it.
 * @param {string} [cfg.ariaLabel]  Label to use when there is no such element.
 * @param {string} [cfg.className]  Extra classes for the wrapper, e.g. a minimum width.
 * @param {boolean} [cfg.fill]  The menu takes the width of whatever holds it (a grid
 *   column, say) instead of the width of its widest option. There is then no sizer: a
 *   sizer wider than the column would spill into the next one.
 * @returns {{ element: HTMLElement, button: HTMLButtonElement, setOptions: Function, setDisabled: Function }}
 */
export function createMenu({ id, labelledBy, ariaLabel, className = "", fill = false, ...config }) {
  const element = el("div", `select-wrap menu${fill ? " w-full min-w-0" : ""}${className ? ` ${className}` : ""}`);
  const button = el("button", "select-btn");
  button.type = "button";
  button.id = id;
  if (labelledBy) button.setAttribute("aria-labelledby", `${labelledBy} ${id}`);
  else if (ariaLabel) button.setAttribute("aria-label", ariaLabel);
  button.setAttribute("aria-haspopup", config.multiple ? "true" : "listbox");
  button.setAttribute("aria-expanded", "false");
  const sizer = el("span", "select-sizer");
  const panel = el("div", "menu-panel");
  panel.hidden = true;
  element.append(button, ...(fill ? [] : [sizer]), panel);

  const menu = mountMenu({ button, panel, ...config });
  return {
    element,
    button,
    setDisabled: menu.setDisabled,
    setOptions(next, value) {
      menu.setOptions(next, value);
      const labels = next.map((o) => (typeof o === "string" ? o : o.label));
      fillSizer(sizer, config.multiple ? [...labels, config.allLabel ?? ""] : labels);
    },
  };
}
