/**
 * Grid view: the in-game index layout as an alternative to the list table.
 *
 * Rendering only. State and persistence stay in main.js; this module builds tiles
 * from a pet list and a progress object and exposes syncTile so a click can
 * update one tile in place instead of rebuilding the grid.
 *
 * Only the rows near the scroll position exist in the page. The "All" category is
 * well over a thousand pets, and a thousand image elements (each with a CSS filter
 * for a not-indexed pet) is what makes scrolling it crawl. The rest of the height is
 * padding on the grid, so the scrollbar still spans the whole list, and tiles are
 * added and removed as it scrolls.
 *
 * Icons come from data/pet-images.json (slug -> one asset id per variant, in
 * VARIANT_ORDER) and live at assets/pets/<id>.webp. Regenerate both with
 * tools/add_new_pets.py. A pet with no image for a variant gets a text tile.
 */

import { t } from "./i18n.js";
import { sourceKind } from "./source-kinds.js";
import { existCount, loadExistCounts } from "./exist-counts.js";
import { tierFigures } from "./pet-card-model.js";
import { tierPlaces } from "./ranks.js";

const IMAGES_URL = "data/pet-images.json";
const IMAGE_DIR = "assets/pets";

/** The order of the ids in each pet-images.json entry. */
const VARIANT_ORDER = ["normal", "golden", "toxic", "galaxy"];

/** Rows kept above and below the visible window, so scrolling never shows a blank. */
const BUFFER_ROWS = 3;

/** Used while the grid is hidden and cannot be measured; corrected once it is shown. */
const FALLBACK = { cols: 7, rowStep: 80, viewRows: 8 };

let imagesPromise = null;

/** Fetched once, on first use. Resolves to {} if the file is missing, so the grid still works. */
export function loadPetImages() {
  imagesPromise ??= fetch(IMAGES_URL, { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  return imagesPromise;
}

/** The icon of one pet variant, or null when there is none (also used by the pet card). */
export function imageUrl(images, slug, variantId) {
  const id = images[slug]?.[VARIANT_ORDER.indexOf(variantId)];
  return id ? `${IMAGE_DIR}/${id}.webp` : null;
}

/** A pet's icon for the list view: its normal image, or its first variant that has one. */
export function petIconUrl(images, pet) {
  const order = pet.variants.includes("normal") ? ["normal", ...pet.variants] : pet.variants;
  for (const variantId of order) {
    const src = imageUrl(images, pet.slug, variantId);
    if (src) return src;
  }
  return null;
}

function tileLabel(pet, variant, caught) {
  const names = { pet: pet.name, tier: variant.label };
  return caught ? t("{{pet}} — {{tier}}, indexed", names) : t("{{pet}} — {{tier}}, not indexed", names);
}

/** The one grid on the page, as last drawn by renderGrid. */
const grid = {
  host: null,
  scroller: null,
  /** Pets that have the chosen variant, in display order. */
  items: [],
  /** slug -> position in items. */
  position: new Map(),
  variant: null,
  images: {},
  getProgress: () => ({}),
  cols: FALLBACK.cols,
  /** Height of one row including the gap below it. */
  rowStep: FALLBACK.rowStep,
  /** Rendered range of items: [from, to). */
  from: 0,
  to: 0,
};

function buildTile(position) {
  const { variant, images } = grid;
  const pet = grid.items[position];
  const caught = (grid.getProgress()[pet.slug] ?? []).includes(variant.id);

  const tile = document.createElement("div");
  tile.className = "gv-tile";
  tile.setAttribute("role", "img");
  tile.dataset.position = String(position);
  tile.dataset.slug = pet.slug;
  tile.dataset.variant = variant.id;
  tile.dataset.variantLabel = variant.label;
  tile.dataset.rarity = (pet.rarity ?? "").toLowerCase();
  tile.dataset.name = pet.name;

  const src = imageUrl(images, pet.slug, variant.id);
  if (src) {
    const img = new Image();
    img.src = src;
    img.alt = "";
    img.draggable = false;
    img.decoding = "async";
    tile.append(img);
  } else {
    const fallback = document.createElement("span");
    fallback.className = "gv-fallback";
    fallback.textContent = pet.name;
    tile.append(fallback);
  }

  syncTile(tile, caught, pet, variant);
  return tile;
}

/** Put one tile in line with whether the pet is indexed. */
export function syncTile(tile, caught, pet, variant) {
  tile.classList.toggle("is-caught", caught);
  const label = tileLabel(
    pet ?? { name: tile.dataset.name },
    variant ?? { label: tile.dataset.variantLabel },
    caught,
  );
  tile.setAttribute("aria-label", label);
}

/** Take a tile out; an icon still loading is told to stop, so scrolling fast does not queue them up. */
function removeTile(tile) {
  const img = tile.firstElementChild;
  if (img?.tagName === "IMG" && !img.complete) img.removeAttribute("src");
  tile.remove();
}

/** Column count and row height from the grid's real width, or the fallback while hidden. */
function measure() {
  const { host } = grid;
  const width = host.getBoundingClientRect().width;
  if (!width) {
    grid.cols = FALLBACK.cols;
    grid.rowStep = FALLBACK.rowStep;
    return;
  }
  const style = getComputedStyle(host);
  const cols = style.gridTemplateColumns.split(" ").filter(Boolean).length || FALLBACK.cols;
  const gap = parseFloat(style.columnGap) || 0;
  grid.cols = cols;
  // Tiles are square, so a row is as tall as a column is wide.
  grid.rowStep = (width - (cols - 1) * gap) / cols + gap;
}

function windowRows() {
  const { scroller, cols, rowStep, items } = grid;
  const totalRows = Math.ceil(items.length / cols);
  const viewHeight = scroller.clientHeight || rowStep * FALLBACK.viewRows;
  const first = Math.max(0, Math.floor(scroller.scrollTop / rowStep) - BUFFER_ROWS);
  const last = Math.min(totalRows - 1, Math.ceil((scroller.scrollTop + viewHeight) / rowStep) + BUFFER_ROWS);
  return { totalRows, first, last };
}

/**
 * Bring the rendered tiles in line with the scroll position. Cheap when nothing
 * moved a whole row, so it can run on every scroll event.
 *
 * @param {boolean} force Rebuild every tile instead of keeping the ones in range.
 */
function renderWindow(force = false) {
  const { host, items, cols, rowStep } = grid;
  if (!items.length) return;

  const { totalRows, first, last } = windowRows();
  const from = first * cols;
  const to = Math.min(items.length, (last + 1) * cols);
  if (!force && from === grid.from && to === grid.to && host.firstElementChild) return;

  host.style.paddingTop = `${first * rowStep}px`;
  host.style.paddingBottom = `${(totalRows - 1 - last) * rowStep}px`;

  const range = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => buildTile(a + i));
  const kept = [];
  for (const tile of [...host.children]) {
    const position = Number(tile.dataset.position);
    if (!force && position >= from && position < to) kept.push(tile);
    else removeTile(tile);
  }

  if (!kept.length) {
    host.replaceChildren(...range(from, to));
  } else {
    // Added at either end rather than rebuilt, so a focused tile keeps its focus.
    host.prepend(...range(from, Number(kept[0].dataset.position)));
    host.append(...range(Number(kept.at(-1).dataset.position) + 1, to));
  }
  grid.from = from;
  grid.to = to;
}

/**
 * @param {HTMLElement} host The grid container.
 * @param {object[]} pets Already filtered; pets without this variant are skipped here.
 * @param {() => Record<string, string[]>} getProgress slug -> caught variant ids. A
 *   function, because tiles are made as you scroll and progress is replaced on each edit.
 * @param {{id: string, label: string}} variant
 * @param {Record<string, string[]>} images
 * @returns {{ done: number, total: number }} Counts over the pets shown.
 */
export function renderGrid(host, pets, getProgress, variant, images) {
  grid.host = host;
  grid.scroller = host.parentElement;
  grid.variant = variant;
  grid.images = images;
  grid.getProgress = getProgress;
  grid.items = pets.filter((pet) => pet.variants.includes(variant.id));
  grid.position = new Map(grid.items.map((pet, i) => [pet.slug, i]));
  grid.from = 0;
  grid.to = 0;

  // A new category, variant or filter starts at the top. Nothing is emptied first:
  // measuring an empty grid forces a layout with the page a grid shorter, which clamps
  // the page's own scroll position, and it does not come back when the tiles do. So the
  // old tiles stay until renderWindow swaps in the new ones in a single step.
  grid.scroller.scrollTop = 0;
  measure();
  renderWindow(true);
  return countGrid();
}

/** Empty the grid, for a category with no pets. */
export function clearGrid(host) {
  grid.items = [];
  grid.position = new Map();
  grid.from = 0;
  grid.to = 0;
  host.replaceChildren();
  host.style.paddingTop = "";
  host.style.paddingBottom = "";
}

/** Caught and total over every pet in the grid, rendered or not. */
export function countGrid() {
  const progress = grid.getProgress();
  let done = 0;
  for (const pet of grid.items) {
    if ((progress[pet.slug] ?? []).includes(grid.variant.id)) done += 1;
  }
  return { done, total: grid.items.length };
}

/**
 * Keep the rendered tiles following the scroll position and the grid's width.
 *
 * @param {HTMLElement} host The grid container.
 * @param {HTMLElement} scroller The grid's scroll window.
 */
export function attachGridWindow(host, scroller) {
  scroller.addEventListener("scroll", () => renderWindow(), { passive: true });

  if (typeof ResizeObserver !== "function") return;
  new ResizeObserver(() => {
    if (!grid.items.length || grid.host !== host) return;
    const before = `${grid.cols}/${grid.rowStep}`;
    measure();
    renderWindow(before !== `${grid.cols}/${grid.rowStep}`);
  }).observe(scroller);
}

/* ---------- hover card ---------- */

const ICON_CLICK =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 3l14 8-6.2 1.6L10 19z" fill="#5aa9f0" stroke="#1d5fa8" stroke-width="1.5" stroke-linejoin="round"/></svg>';
const icon = (inner) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">${inner}</svg>`;

const ICON_EGG = icon(
  '<path d="M12 2.5c-3.6 0-6.5 5.4-6.5 10.2A6.5 6.5 0 0 0 12 19.2a6.5 6.5 0 0 0 6.5-6.5C18.5 7.9 15.6 2.5 12 2.5z" fill="#e7c98e" stroke="#8a6a2f"/>',
);
const ICON_TROPHY = icon(
  '<path d="M7 5.5H4.5c0 2.5 1 3.8 2.8 4.2M17 5.5h2.5c0 2.5-1 3.8-2.8 4.2" fill="none" stroke="#a9791c"/>' +
    '<path d="M7 3.5h10v5.5a5 5 0 0 1-10 0z" fill="#f2c14e" stroke="#a9791c"/>' +
    '<path d="M12 14v3.5M8 20.5h8l-1-3H9z" fill="#f2c14e" stroke="#a9791c"/>',
);
const ICON_PACK = icon(
  '<rect x="4" y="10" width="16" height="10" rx="1.5" fill="#e0675f" stroke="#8f2e2a"/>' +
    '<rect x="3" y="7" width="18" height="3.5" rx="1" fill="#ec7d75" stroke="#8f2e2a"/>' +
    '<path d="M12 7v13" stroke="#f6d36a" stroke-width="3" stroke-linecap="butt"/>' +
    '<path d="M12 7C10 3.5 6.5 4 7.5 6.5 8.2 7.4 10 7 12 7zM12 7c2-3.5 5.5-3 4.5-.5-.7.9-2.5.5-4.5.5z" fill="none" stroke="#8f2e2a"/>',
);
const ICON_SHOP = icon(
  '<path d="M9 8V7a3 3 0 0 1 6 0v1" fill="none" stroke="#2f7a52"/>' +
    '<path d="M5 8h14l-1 12H6z" fill="#6fbf8e" stroke="#2f7a52"/>',
);
const ICON_CHEST = icon(
  '<path d="M3.5 11h17v8.5h-17z" fill="#b9824a" stroke="#6b4421"/>' +
    '<path d="M3.5 11V9a5 5 0 0 1 5-5h7a5 5 0 0 1 5 5v2z" fill="#cf9a5e" stroke="#6b4421"/>' +
    '<rect x="10.5" y="10" width="3" height="4.5" rx=".6" fill="#f2c14e" stroke="#a9791c"/>',
);
const ICON_GAME = icon(
  '<path d="M7 8h10a4.5 4.5 0 0 1 4.4 5.4l-.7 3.4a2.4 2.4 0 0 1-4 1.3L14.5 16h-5l-2.2 2.1a2.4 2.4 0 0 1-4-1.3l-.7-3.4A4.5 4.5 0 0 1 7 8z" fill="#9a8cf0" stroke="#4b3fa6"/>' +
    '<path d="M8 10.5v3M6.5 12h3" fill="none" stroke="#fff"/>' +
    '<circle cx="15.5" cy="11" r=".9" fill="#fff" stroke="none"/><circle cx="17.5" cy="13" r=".9" fill="#fff" stroke="none"/>',
);
const ICON_STAR = icon(
  '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" fill="#f2c14e" stroke="#a9791c"/>',
);
const ICON_GLOBE = icon(
  '<circle cx="12" cy="12" r="8.5" fill="#6fbf8e" stroke="#2f7a52"/>' +
    '<path d="M3.5 12h17M12 3.5c2.6 2.6 2.6 14.4 0 17M12 3.5c-2.6 2.6-2.6 14.4 0 17" fill="none" stroke="#2f7a52"/>',
);

const ICON_COIN = icon(
  '<circle cx="12" cy="12" r="8.5" fill="#f2c14e" stroke="#a9791c"/>' +
    '<circle cx="12" cy="12" r="5" fill="none" stroke="#a9791c"/>',
);

/** The hover card's icon for a source, by its kind (see source-kinds.js). */
const KIND_ICONS = {
  egg: ICON_EGG,
  leaderboard: ICON_TROPHY,
  pack: ICON_PACK,
  shop: ICON_SHOP,
  chest: ICON_CHEST,
  minigame: ICON_GAME,
  other: ICON_STAR,
};

function sourceIcon(source, ranked) {
  return KIND_ICONS[sourceKind(source, ranked).id] ?? ICON_STAR;
}

/** "150" and "1.5K" read as a multiplier; a percentage is shown as it is. */
function clicksText(clicks) {
  if (clicks == null || clicks === "") return null;
  return t("{{clicks}} Clicks", { clicks: String(clicks).endsWith("%") ? clicks : `x${clicks}` });
}

function row(icon, text) {
  const line = document.createElement("div");
  line.className = "gv-tip-row";
  line.innerHTML = icon;
  const label = document.createElement("span");
  label.textContent = text;
  line.append(label);
  return line;
}

/** "1,370 exists". */
const existText = (count) => t("{{count}} exists", { count });

/**
 * A card that follows the tile under the pointer: name, rarity,
 * clicks, source, and how many of that variant exist (Legendary and rarer
 * only; see exist-counts.js). One element, reused for every tile.
 *
 * @param {HTMLElement} host The grid container (listeners are delegated to it).
 * @param {HTMLElement} scroller The grid's scroll window, so scrolling hides the card.
 * @param {(slug: string) => object | undefined} lookup slug -> pet
 */
export function attachHoverCard(host, scroller, lookup) {
  const card = document.createElement("div");
  card.className = "gv-tip";
  card.translate = false;
  card.setAttribute("aria-hidden", "true"); // the tile's aria-label already says what it is
  card.hidden = true;
  document.body.append(card);

  let current = null;

  function hide() {
    current = null;
    card.hidden = true;
  }

  function place(tile) {
    const gap = 8;
    const box = tile.getBoundingClientRect();
    const c = card.getBoundingClientRect();
    let top = box.top - c.height - gap;
    if (top < 4) top = box.bottom + gap; // no room above: go below
    const left = Math.min(Math.max(4, box.left + box.width / 2 - c.width / 2), innerWidth - c.width - 4);
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }

  function show(tile) {
    if (tile === current) return;
    const pet = lookup(tile.dataset.slug);
    if (!pet) return hide();
    current = tile;

    const name = document.createElement("div");
    name.className = "gv-tip-name";
    name.textContent = pet.name;

    const rarity = document.createElement("div");
    rarity.className = "gv-tip-rarity";
    rarity.textContent = pet.rarity ?? "";
    rarity.dataset.rarity = tile.dataset.rarity ?? "";
    rarity.style.setProperty("--rc", getComputedStyle(tile).getPropertyValue("--rc"));

    const parts = [name, rarity];
    // The figures of the tile's own tier: Golden, Toxic and Galaxy multiply the listed ones.
    const figures = tierFigures(pet, tile.dataset.variant);
    const clicks = clicksText(figures.clicks ?? pet.clicks);
    const currency = pet.currency && (figures.currency ?? pet.currency.amount);
    if (clicks || currency) parts.push(Object.assign(document.createElement("hr"), { className: "gv-tip-rule" }));
    if (clicks) parts.push(row(ICON_CLICK, clicks));
    if (currency) parts.push(row(ICON_COIN, `x${currency} ${pet.currency.name}`));
    const sources = pet.sources.filter((s) => s !== "-");
    if (sources.length) {
      parts.push(Object.assign(document.createElement("hr"), { className: "gv-tip-rule" }));
      for (const source of sources) parts.push(row(sourceIcon(source, pet.ranks.length > 0 && source === pet.source), source));
      // Under the source: the places that get this tile's tier, and the note.
      for (const text of [tierPlaces(pet, tile.dataset.variant), pet.note]) {
        if (text) parts.push(Object.assign(document.createElement("div"), { className: "gv-tip-detail", textContent: text }));
      }
    }
    const exist = existCount(pet.slug, tile.dataset.variant);
    if (exist != null) {
      parts.push(Object.assign(document.createElement("hr"), { className: "gv-tip-rule" }), row(ICON_GLOBE, existText(exist)));
    }

    card.replaceChildren(...parts);
    card.hidden = false;
    place(tile);
  }

  const tileOf = (event) => event.target.closest?.(".gv-tile") ?? null;

  host.addEventListener("mouseover", (event) => {
    const tile = tileOf(event);
    if (!tile) return;
    show(tile);
    // The counts are fetched on the first hover; the open card is redrawn once they arrive.
    loadExistCounts().then((loaded) => {
      if (loaded && current === tile) {
        current = null;
        show(tile);
      }
    });
  });
  host.addEventListener("mouseout", (event) => {
    const tile = tileOf(event);
    // Moving between a tile and its own icon is not leaving it.
    if (tile && event.relatedTarget?.closest?.(".gv-tile") !== tile) hide();
  });
  // Scrolling hides the card.
  scroller.addEventListener("scroll", hide, { passive: true });
  addEventListener("scroll", hide, { passive: true });
  addEventListener("resize", hide);
  // Scrolling adds and removes tiles; the card only has to go if its own tile did.
  new MutationObserver(() => {
    if (current && !current.isConnected) hide();
  }).observe(host, { childList: true });
}
