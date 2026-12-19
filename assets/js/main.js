/**
 * App controller: wiring, state, and event handling.
 *
 * The dependency direction is deliberate — main.js talks to store.js, and
 * store.js is local-only: everything here works fully offline.
 */

import { loadSettings, saveSettings, applySettings } from "./settings-store.js";
import { mountHelpModal } from "./help-modal.js";
import { mountSettingsModal } from "./settings-modal.js";
import { mountScreenshotModal } from "./screenshot-modal.js";
import { mountUpdatesModal } from "./updates-modal.js";
import { maybeShowWhatsNew } from "./whats-new.js";
import { mountAboutModal } from "./about-modal.js";
import { mountExportModal } from "./export-modal.js";
import { mountLeaderboard, refreshLeaderboardPlayers } from "./leaderboard.js";
import { loadIndex, countProgress, totalsByVariant, sourceOptions } from "./data.js";
import { Store, normalizeName, PROBE_KEY } from "./store.js";
import { fetchPlayerIndex, entriesToProgress, ApiImportError } from "./api-import.js";
import {
  renderGrid,
  clearGrid,
  loadPetImages,
  petIconUrl,
  attachHoverCard,
  attachGridWindow,
} from "./grid-view.js";
import {
  renderCategoryNav,
  renderVariantSummary,
  renderTableHead,
  renderRows,
  fillExistsCells,
  fillSizer,
  mountMenu,
  usedVariants,
  percent,
  syncedAgo,
} from "./ui.js";
import { existCount, existCountsLoaded, loadExistCounts } from "./exist-counts.js";
import { DEFAULT_SORT, SORT_OPTIONS, cleanSort, isExistKey, sortPets as sortList } from "./list-sort.js";
import { mountPetCard } from "./pet-card.js";
import { iconLabel } from "./icons.js";

const $ = (id) => document.getElementById(id);

const dom = {
  siteHeader: $("site-header"),
  onboardDialog: $("onboard-dialog"),
  onboardIntro: $("onboard-intro"),
  onboardAdd: $("onboard-add"),
  onboardApiForm: $("onboard-api-form"),

  statusProgress: document.querySelector(".status-progress"),
  profileName: $("profile-name"),
  profilePlayer: $("profile-player"),
  profileAvatar: $("profile-avatar"),
  profileSwitch: $("profile-switch"),
  profileDelete: $("profile-delete"),

  summaryValue: $("summary-value"),
  summaryTotal: $("summary-total"),
  summaryBar: $("summary-bar"),
  summaryBarWrap: $("summary-bar-wrap"),
  variantSummary: $("variant-summary"),

  catNav: $("cat-nav"),
  catTitle: $("cat-title"),
  catCount: $("cat-count"),

  filterSearch: $("filter-search"),
  sourceSizer: $("source-sizer"),
  raritySizer: $("rarity-sizer"),
  statusSizer: $("status-sizer"),
  missingSizer: $("missing-sizer"),
  sortSizer: $("sort-sizer"),
  sortDir: $("sort-dir"),
  sortGroup: $("sort-group"),
  filterReset: $("filter-reset"),


  thead: $("pet-thead"),
  tbody: $("pet-tbody"),
  emptyState: $("empty-state"),

  listView: $("list-view"),
  gridView: $("grid-view"),
  viewButtons: [...document.querySelectorAll("[data-view]")],
  gridVariants: $("gv-variants"),
  gridCount: $("gv-count"),
  grid: $("gv-grid"),
  gridEmpty: $("gv-empty"),

  switchDialog: $("switch-dialog"),
  switchList: $("switch-list"),
  switchAdd: $("switch-add"),


  deleteDialog: $("delete-dialog"),
  deleteDialogBody: $("delete-dialog-body"),
  deleteDialogConfirm: $("delete-dialog-confirm"),

  dialog: $("game-sync-dialog"),
  panelApi: $("panel-api"),
  apiRefresh: $("api-refresh"),
  summaryPct: $("summary-pct"),
  syncDialog: $("sync-dialog"),
  syncApiForm: $("sync-api-form"),

  toast: $("toast"),
  toastText: $("toast-text"),
};

const store = new Store();

const state = {
  index: null,
  profileId: null,
  progress: {},
  categoryId: null,
  filters: { search: "", sources: [], rarities: [], status: "all", missing: [] },
  /** How the list is ordered: Clicks, lowest first, is the data's own order. */
  sort: { ...DEFAULT_SORT },

  /** "list" (the list table, the default) or "grid" (the in-game index layout). */
  view: "list",
  /** Variant the grid is showing; falls back per category (see gridVariant). */
  gridVariantId: "normal",
  /** slug -> asset ids, loaded the first time the grid is opened. */
  petImages: {},


};

/**
 * The "no filter" option at the top of each menu. Named here because the
 * Source/Rarity menus' width sizers have to account for it too — "All rarities"
 * is longer than every rarity there is, so a sizer built from the data alone
 * would leave the menu too narrow to show its own placeholder.
 *
 * Missing breaks the "All ___" pattern on purpose: "Missing" is a state verb,
 * so "Missing: All variants" reads as "missing every variant" — a real,
 * different status (see "Not indexed") — rather than "not filtering by this
 * at all". "No filter" doesn't parse as a variant name, so it can't be
 * misread that way, even though it costs the visual parallel with Source/Rarity.
 */
const FILTER_ALL = { source: "All sources", rarity: "All rarities", missing: "No filter" };

const STATUS_OPTIONS = [
  { value: "all", label: "All pets" },
  { value: "incomplete", label: "Incomplete" },
  { value: "complete", label: "Complete" },
  { value: "untouched", label: "Not indexed" },
  { value: "missing", label: "Missing" },
];

/**
 * Status choices for the view on screen. The grid shows one variant at a time, so
 * "incomplete", "complete" and "not indexed" (judged across every variant of a
 * pet) have nothing to say there. It gets "missing" instead: pets you have not
 * indexed for the variant on show, so it follows the Normal/Golden/Toxic/Galaxy
 * buttons. The list has no use for that one, its Missing menu does the job.
 */
function statusOptions() {
  const grid = state.view === "grid";
  return STATUS_OPTIONS.filter((o) => o.value === "all" || (o.value === "missing") === grid);
}

/** The variants this category has. */
function missingOptions(variants = usedVariants(state.index.variants, activeCategory())) {
  return variants.map((v) => ({ value: v.id, label: v.label }));
}

/** The filter menus. Source, rarity and missing take several values, so they are multi-selects. */
const menus = {
  source: mountMenu({
    button: $("filter-source"),
    panel: $("source-panel"),
    searchLabel: "Search sources or categories",
    multiple: true,
    allLabel: FILTER_ALL.source,
    countLabel: (n) => `${n} sources`,
    onChange: (value) => {
      state.filters.sources = value;
      saveFilters();
      renderBody();
    },
  }),
  rarity: mountMenu({
    button: $("filter-rarity"),
    panel: $("rarity-panel"),
    multiple: true,
    allLabel: FILTER_ALL.rarity,
    countLabel: (n) => `${n} rarities`,
    onChange: (value) => {
      state.filters.rarities = value;
      saveFilters();
      renderBody();
    },
  }),
  status: mountMenu({
    button: $("filter-status"),
    panel: $("status-panel"),
    onChange: (value) => {
      state.filters.status = value;
      saveFilters();
      renderBody();
    },
  }),
  sort: mountMenu({
    button: $("filter-sort"),
    panel: $("sort-panel"),
    onChange: (value) => setSort({ key: value, dir: state.sort.dir }),
  }),
  missing: mountMenu({
    button: $("filter-missing"),
    panel: $("missing-panel"),
    multiple: true,
    allLabel: FILTER_ALL.missing,
    countLabel: (n) => `${n} tiers`,
    onChange: (value) => {
      state.filters.missing = value;
      saveFilters();
      renderBody();
    },
  }),
};

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

/**
 * Publish the site header's real height as --header-h.
 *
 * The table's sticky <thead> parks itself directly below the sticky site header.
 * A hardcoded offset gets this wrong the moment the header wraps to two lines —
 * on narrow screens, or once the profile bar appears — leaving a gap that table
 * rows scroll through and appear on top of. Measuring keeps the two locked
 * together at every width.
 */
function measureHeader() {
  if (!dom.siteHeader) return;
  const height = Math.ceil(dom.siteHeader.getBoundingClientRect().height);
  document.documentElement.style.setProperty("--header-h", `${height}px`);
}

function trackHeaderHeight() {
  if (!dom.siteHeader) return;

  // Measured synchronously wherever the header can change (see renderProfiles),
  // so the offset is never wrong at first paint. ResizeObserver and the resize
  // listener below only catch what synchronous calls cannot predict — font
  // swaps, zoom, and window resizes.
  measureHeader();

  if (typeof ResizeObserver === "function") {
    // border-box: padding and the bottom border count toward where the table
    // header has to sit.
    new ResizeObserver(measureHeader).observe(dom.siteHeader, { box: "border-box" });
  }
  window.addEventListener("resize", measureHeader);
  document.fonts?.ready?.then(measureHeader).catch(() => {});
}

let toastTimer = null;

/**
 * Say something that has nowhere else to appear — a deleted profile, storage
 * being unavailable.
 *
 * @param {string} message
 */
function toast(message) {
  // Unhide first, then write: `hidden` takes the live region out of the
  // accessibility tree, and a change made while it is out of the tree may never
  // be announced at all.
  dom.toast.hidden = false;
  dom.toastText.textContent = message;

  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 2600);
}

function hideToast() {
  dom.toast.hidden = true;
}

function activeCategory() {
  return state.index.categories.find((c) => c.id === state.categoryId) ?? state.index.categories[0];
}

/**
 * The category a profile opens on: the one it was last on, or else the first that
 * actually has pets.
 */
function profileCategoryId(profileId) {
  const { categories } = state.index;
  const saved = store.getCategory(profileId);
  if (saved && categories.some((c) => c.id === saved && c.pets.length)) return saved;

  return (categories.find((c) => c.pets.length) ?? categories[0]).id;
}

/** Page load only: an explicit ?category= link wins over what the profile last had. */
function initialCategoryId(profileId) {
  const fromQuery = new URLSearchParams(location.search).get("category");
  if (fromQuery && state.index.categories.some((c) => c.id === fromQuery)) return fromQuery;
  return profileCategoryId(profileId);
}

/* ------------------------------------------------------------------ */
/* rendering                                                           */
/* ------------------------------------------------------------------ */

const BASE_TITLE = document.title;

/**
 * The linked player's username when it is not what the profile is called, else "".
 * A profile named after its player needs no second label.
 */
function otherPlayer(profile) {
  const player = store.getPlayerName(profile.id);
  return player && player.toLowerCase() !== profile.name.toLowerCase() ? player : "";
}

/**
 * The line under the profile name: the linked player when the profile is not named
 * after them, and when it last synced. Redrawn each minute so the
 * age stays true while the page sits open.
 */
function renderProfileMeta() {
  const profile = state.profileId ? store.getProfile(state.profileId) : null;
  const link = profile ? store.getLink(profile.id) : null;
  const synced = syncedAgo(link?.syncedAt);
  const parts = profile ? [otherPlayer(profile), synced].filter(Boolean) : [];
  dom.profilePlayer.textContent = parts.join(" \u00b7 ");
  dom.profilePlayer.title = synced ? `Last synced ${new Date(link.syncedAt).toLocaleString()}` : "";
  dom.profilePlayer.hidden = !parts.length;
}

/** Every profile's linked Roblox user ID, for the leaderboard's highlight and "Your rank". */
function linkedPlayers() {
  const activeId = store.getActiveProfileId();
  return store.listProfiles().map((profile) => ({
    userId: store.getLink(profile.id)?.userId ?? null,
    name: profile.name,
    active: profile.id === activeId,
  }));
}

/** The linked player's avatar beside the profile name; hidden when there is none or it fails to load. */
function showAvatar(url) {
  const img = dom.profileAvatar;
  // A cached older page has no avatar slot: nothing to do there.
  if (!img) return;
  if (!url) {
    img.hidden = true;
    img.removeAttribute("src");
    return;
  }
  if (img.getAttribute("src") !== url) {
    img.onerror = () => { img.hidden = true; };
    img.src = url;
  }
  img.hidden = false;
}

function renderProfiles() {
  refreshLeaderboardPlayers();
  const profiles = store.listProfiles();
  const hasProfiles = profiles.length > 0;

  // With no profile the page still works (Search, Export pet list, Scan
  // screenshot); the first-run dialog is how a profile gets made.
  const guest = !hasProfiles;

  // A guest's button is the call to import; once there are profiles it opens them.
  if (guest) dom.profileSwitch.textContent = "Import from game";
  else iconLabel(dom.profileSwitch, "users", "Profiles");
  dom.profileSwitch.classList.toggle("btn-primary", guest);
  dom.profileSwitch.classList.toggle("btn-quiet", !guest);
  dom.profileSwitch.closest(".status-bar").classList.toggle("is-guest", guest);
  dom.profileSwitch.removeAttribute("aria-haspopup");
  if (hasProfiles) dom.profileSwitch.setAttribute("aria-haspopup", "dialog");
  dom.statusProgress.hidden = guest;

  if (!hasProfiles) {
    state.profileId = null;
    // The last profile may have been a linked one: its username and token must
    // not linger in the first-run form.
    for (const form of apiForms) {
      form.user.value = "";
      form.token.value = "";
      setApiStatus(form, "");
    }
    renderApiLink();
    dom.profileName.textContent = guest ? "No profile" : "\u2014";
    dom.profileName.title = "";
    dom.profilePlayer.hidden = true;
    showAvatar(null);
    document.title = BASE_TITLE;
    measureHeader();
    return;
  }

  const active = store.getProfile(state.profileId) ?? profiles[0];
  document.title = loadSettings().profileInTitle
    ? `${active.name} | ${BASE_TITLE}`
    : BASE_TITLE;
  dom.profileName.textContent = active.name;
  // Truncated names lose their tail; the tooltip is where the rest of it lives.
  dom.profileName.title = active.name;
  renderProfileMeta();
  showAvatar(store.getLink(active.id)?.avatar ?? null);
  renderApiLink();

  // Showing the profile bar grows the header, and the sticky table header has
  // to follow it. Measuring here rather than in a rAF keeps the two in step on
  // the very first paint.
  measureHeader();
}

/**
 * The rows in the switch dialog: one per profile, newest state each time it
 * opens rather than kept in sync, since nothing can change them while it is up.
 *
 * Each row carries its own pet count. Two profiles called "main" and "main2"
 * are otherwise indistinguishable, and picking the wrong one is only obvious
 * several clicks later.
 */
function renderSwitchList() {
  const profiles = store.listProfiles();
  const rows = document.createDocumentFragment();

  for (const profile of profiles) {
    const ticks = Object.values(store.getProgress(profile.id)).reduce(
      (sum, v) => sum + v.length,
      0,
    );

    const button = document.createElement("button");
    button.type = "button";
    button.className = "profile-row";
    button.dataset.profileId = profile.id;

    const name = document.createElement("span");
    name.className = "profile-row-name";
    name.textContent = profile.name;

    const count = document.createElement("span");
    count.className = "profile-row-count";
    count.textContent = `${ticks.toLocaleString()} / ${state.index.totalTicks.toLocaleString()}`;

    // A profile that is linked to the game shows its player beside the name,
    // unless the name already is the player.
    const player = otherPlayer(profile);
    if (player) {
      const handle = document.createElement("span");
      handle.className = "profile-row-user";
      handle.textContent = ` (${player})`;
      name.append(handle);
    }

    button.append(name, count);

    if (profile.id === state.profileId) {
      button.classList.add("is-active");
      button.setAttribute("aria-current", "true");
    }

    const item = document.createElement("li");
    item.append(button);
    rows.append(item);
  }

  dom.switchList.replaceChildren(rows);
}

function renderCounts() {
  const { index } = state;
  const counts = countProgress(index, state.progress);
  const category = activeCategory();

  // Overall
  dom.summaryValue.textContent = counts.total.toLocaleString();
  dom.summaryTotal.textContent = `/ ${index.totalTicks.toLocaleString()}`;
  const pct = percent(counts.total, index.totalTicks);
  dom.summaryBar.style.width = `${pct}%`;
  dom.summaryPct.textContent = `${pct}%`;
  dom.summaryBarWrap.setAttribute(
    "aria-label",
    `${counts.total} of ${index.totalTicks} indexed, ${pct} percent`,
  );

  dom.variantSummary.replaceChildren(
    renderVariantSummary(index.variants, counts.perVariant, totalsByVariant(index)),
  );

  // Category nav
  dom.catNav.replaceChildren(renderCategoryNav(index, counts.perCategory, category.id));

  // Current category header
  const catDone = counts.perCategory.get(category.id) ?? 0;
  dom.catTitle.textContent = category.label;
  dom.catCount.textContent = category.totalTicks
    ? `${catDone.toLocaleString()} / ${category.totalTicks.toLocaleString()} pets`
    : "No pets listed in this category yet";

  return counts;
}

function visiblePets(category) {
  const { search, missing } = state.filters;
  // Source and rarity picks carry over between categories; the ones this category
  // does not list simply do not apply here.
  const sources = state.filters.sources.filter((s) => category.sources.includes(s));
  const rarities = state.filters.rarities.filter((r) => category.rarities.includes(r));
  // A status the grid does not offer (say, Incomplete carried over from the
  // list) is set aside there rather than filtering with no way to see it.
  const status = statusOptions().some((o) => o.value === state.filters.status)
    ? state.filters.status
    : "all";
  const needle = search.trim().toLowerCase();

  return category.pets.filter((pet) => {
    if (sources.length && !pet.sources.some((s) => sources.includes(s))) return false;
    if (rarities.length && !rarities.includes(pet.rarity)) return false;

    if (needle) {
      const haystack = `${pet.name} ${pet.sources.join(" ")}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }

    const caught = state.progress[pet.slug] ?? [];

    if (status === "missing") {
      const variantId = gridVariant()?.id;
      if (!pet.variants.includes(variantId) || caught.includes(variantId)) return false;
    } else if (status !== "all") {
      const owned = pet.variants.filter((v) => caught.includes(v)).length;
      if (status === "complete" && owned !== pet.variants.length) return false;
      if (status === "incomplete" && owned === pet.variants.length) return false;
      if (status === "untouched" && owned !== 0) return false;
    }

    // A pet matches while it is missing any picked variant. A pet without a
    // variant at all isn't "missing" it — there is nothing to index — so that
    // variant never makes it a match.
    if (missing.length && !missing.some((v) => pet.variants.includes(v) && !caught.includes(v))) return false;
    return true;
  });
}

/**
 * Everything the table head reports, measured over a given set of pets.
 *
 * The head is scoped to what is on screen rather than to the whole category, so
 * that its counts describe what you can see. With no filter active — the common
 * case — the scope is the category and nothing looks different.
 *
 * @param {object[]} pets
 * @returns {import("./ui.js").HeadCounts}
 */
function headCounts(pets) {
  const done = new Map(state.index.variants.map((v) => [v.id, 0]));
  const total = new Map(state.index.variants.map((v) => [v.id, 0]));

  for (const pet of pets) {
    const caught = state.progress[pet.slug] ?? [];
    for (const variantId of pet.variants) {
      total.set(variantId, total.get(variantId) + 1);
      if (caught.includes(variantId)) {
        done.set(variantId, done.get(variantId) + 1);
      }
    }
  }
  return { done, total };
}

/** Rebuild the head from scratch — only when the column set can have changed. */
function renderTableHeadFor(category, scopePets) {
  const result = renderTableHead(
    state.index.variants,
    category,
    headCounts(scopePets),
    state.index.widest,
  );
  dom.thead.replaceChildren(result.head);
  return result.used;
}

/** Where each source first appears in the category's own list, the in-game order. */
function sourceRanks(category) {
  const rank = new Map();
  for (const pet of category.pets) {
    if (pet.source && pet.source !== "-" && !rank.has(pet.source)) rank.set(pet.source, rank.size);
  }
  return rank;
}

/** Where each rarity first appears across the whole index, the game's order (Common up). */
function rarityRanks() {
  const rank = new Map();
  for (const pet of state.index.bySlug.values()) {
    if (pet.rarity && !rank.has(pet.rarity)) rank.set(pet.rarity, rank.size);
  }
  return rank;
}

/**
 * The pets in the order chosen in Sort by. Sources are not alphabetical but in the
 * category's own order, so every source's pets come together; see list-sort.js for the
 * rest. The grid never sorts: it keeps the in-game order.
 */
function sortPets(pets, category) {
  return sortList(pets, state.sort, {
    sourceRank: sourceRanks(category),
    rarityRank: rarityRanks(),
    countOf: (pet, tierId) => existCount(pet.slug, tierId),
  });
}

/** Mark the sorted column's header, for the arrow and for screen readers. */
function syncSortHeads() {
  const { key, dir } = state.sort;
  const column = { name: "name", source: "source", rarity: "rarity", clicks: "clicks" }[key] ?? (isExistKey(key) ? "exists" : null);
  for (const th of dom.thead.querySelectorAll("th[aria-sort]")) th.removeAttribute("aria-sort");
  const th = column && dom.thead.querySelector(`th.col-${column}`);
  // Clicks, lowest first, is just the list's own order, so it is not marked.
  if (th && !(key === "clicks" && dir === "asc")) th.setAttribute("aria-sort", dir === "desc" ? "descending" : "ascending");
  for (const slot of dom.thead.querySelectorAll(".exists-heads [data-variant]")) {
    slot.classList.toggle("is-sorted", slot.dataset.variant === key);
  }
}

/** Sync the Sort by menu and its direction button to the current sort. */
function syncSortControls() {
  menus.sort.setOptions(SORT_OPTIONS, state.sort.key);
  const desc = state.sort.dir === "desc";
  dom.sortDir.classList.toggle("is-desc", desc);
}

function setSort(sort) {
  state.sort = cleanSort(sort);
  syncSortControls();
  saveFilters();
  renderBody();
}

function renderTable() {
  const category = activeCategory();
  const pets = sortPets(visiblePets(category), category);

  // Head after rows would be tidier, but the head owns the column set the rows
  // are built against, so it has to come first; it is handed the pet list
  // directly rather than reading the DOM it is about to precede.
  const used = renderTableHeadFor(category, pets);
  syncSortHeads();

  dom.tbody.replaceChildren(
    renderRows(pets, state.progress, used, state.index.widest, (pet) => petIconUrl(state.petImages, pet)),
  );
  // The Exists column is drawn empty until the counts arrive (once per page).
  if (!existCountsLoaded()) {
    loadExistCounts().then((loaded) => {
      if (!loaded) return;
      // A sort by an Exists count has nothing to go on until the counts are here.
      if (isExistKey(state.sort.key) && state.view === "list") renderBody();
      else fillExistsCells(dom.tbody, (slug) => state.index.bySlug.get(slug), used);
    });
  }
  dom.emptyState.hidden = pets.length > 0 || category.pets.length === 0;

  if (category.pets.length === 0) {
    dom.emptyState.hidden = false;
    dom.emptyState.textContent =
      "No pets listed in this category yet.";
  } else {
    dom.emptyState.textContent = "No pets match the current filters.";
  }
}

/**
 * Filters, and the sort saved beside them, are remembered per profile, so a
 * profile comes back the way it was left. Search text is not: it is a one-off
 * lookup, and a stale search that hides most of the list on the next visit reads
 * as the page being broken.
 */
function defaultFilters() {
  return { search: "", sources: [], rarities: [], status: "all", missing: [] };
}

function saveFilters() {
  if (!state.profileId) return;
  const { sources, rarities, status, missing } = state.filters;
  // The grid has no Missing menu and drops the choice from state (see applyView),
  // so a list-view pick is kept in storage rather than overwritten with nothing.
  const kept = state.view === "grid" ? (store.getFilters(state.profileId)?.missing ?? []) : missing;
  store.setFilters(state.profileId, {
    sources,
    rarities,
    status,
    missing: kept,
    sort: state.sort,
  });
}

/** Swap in the current profile's saved filters and sort, or the defaults if it has none. */
function loadFilters() {
  const { sort = DEFAULT_SORT, ...saved } = store.getFilters(state.profileId) ?? {};
  state.filters = { ...defaultFilters(), ...saved };
  state.sort = cleanSort(sort);

  if (state.view === "grid") {
    state.filters.missing = [];
  } else if (state.categoryId) {
    const variantIds = usedVariants(state.index.variants, activeCategory()).map((v) => v.id);
    state.filters.missing = state.filters.missing.filter((id) => variantIds.includes(id));
  }
}

function renderFilters() {
  const category = activeCategory();
  menus.source.setOptions(sourceOptions(state.index, category), state.filters.sources);
  menus.rarity.setOptions(category.rarities, state.filters.rarities);
  // Same variant set the variant columns show for this category (see
  // renderTableHead) — never an option guaranteed to match nothing.
  const variants = usedVariants(state.index.variants, category);
  menus.missing.setOptions(missingOptions(variants), state.filters.missing);
  menus.status.setOptions(statusOptions(), state.filters.status);
  dom.filterSearch.value = state.filters.search;
  syncSortControls();
}

function renderAll() {
  renderCounts();
  renderFilters();
  renderBody();
}

/* ---------- grid view ---------- */

const VIEW_KEY = "rcu:v1:view";

function initialView() {
  const fromQuery = new URLSearchParams(location.search).get("view");
  if (fromQuery === "grid" || fromQuery === "list") return fromQuery;
  try {
    // List unless the visitor has picked the grid.
    return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "list";
  } catch {
    return "list";
  }
}

/** The grid shows one variant at a time; use the chosen one if this category has it. */
function gridVariant() {
  const used = usedVariants(state.index.variants, activeCategory());
  return used.find((v) => v.id === state.gridVariantId) ?? used[0] ?? null;
}

/** Whichever of the two views is showing; the table is not built while hidden. */
function renderBody() {
  if (state.view === "grid") renderGridView();
  else renderTable();
}

function renderGridView() {
  const category = activeCategory();
  const variant = gridVariant();
  const pets = visiblePets(category);

  dom.gridVariants.replaceChildren(
    ...usedVariants(state.index.variants, category).map((v) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-sm btn-toggle";
      button.dataset.gridVariant = v.id;
      button.dataset.variant = v.id;
      button.textContent = v.label;
      button.setAttribute("aria-pressed", String(v.id === variant?.id));
      return button;
    }),
  );

  if (!variant) {
    clearGrid(dom.grid);
    dom.gridCount.textContent = "";
    dom.gridEmpty.textContent = "No pets listed in this category yet.";
    dom.gridEmpty.hidden = false;
    return;
  }
  dom.gridEmpty.textContent = "No pets match the current filters.";

  // Progress is passed as a function: tiles are drawn as you scroll, and state.progress
  // is replaced on every edit.
  const { done, total } = renderGrid(dom.grid, pets, () => state.progress, variant, state.petImages);
  dom.gridCount.textContent = `${variant.label} indexed (${done}/${total})`;
  dom.gridEmpty.hidden = total > 0;
}

/** Show another variant in the grid. */
function setGridVariant(variantId) {
  state.gridVariantId = variantId;
  renderGridView();
}

/**
 * The grid has a row of variant buttons above its panel and the list has not, so the
 * list's window is made that much taller and both views end at the same bottom edge.
 * The row's height is not fixed — it wraps onto two lines on a phone — and it cannot
 * be measured while the grid is hidden, so an invisible copy in the page is measured
 * instead (see #gv-bar-twin) and published as --gv-bar-h for grid-view.css.
 */
function syncListHeight() {
  const twin = $("gv-bar-twin");
  const views = twin?.parentElement;
  if (!twin || !views) return;
  const publish = () => {
    const margin = parseFloat(getComputedStyle(twin).marginBottom) || 0;
    views.style.setProperty("--gv-bar-h", `${twin.getBoundingClientRect().height + margin}px`);
  };
  publish();
  if (typeof ResizeObserver === "function") new ResizeObserver(publish).observe(twin);
  document.fonts?.ready?.then(publish).catch(() => {});
}

function applyView() {
  const grid = state.view === "grid";
  dom.listView.hidden = grid;
  dom.gridView.hidden = !grid;
  for (const button of dom.viewButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.view === state.view));
  }
  // The grid already shows one variant at a time, so its Missing menu is turned
  // off and cleared; a Missing choice made in the list does not come back.
  if (grid) state.filters.missing = [];
  menus.status.setOptions(statusOptions(), state.filters.status);
  menus.missing.setOptions(missingOptions(), state.filters.missing);
  menus.missing.setDisabled(grid);
  // The grid keeps the in-game order, so there is nothing to sort there.
  menus.sort.setDisabled(grid);
  dom.sortGroup.hidden = grid;
}

async function setView(view) {
  if (view === state.view) return;
  state.view = view;
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Not persisted in private mode; the choice still holds for this visit.
  }
  // Hold the page at its current height while the views swap. For a moment the one
  // coming in is empty or stale, a shorter page clamps the scroll position, and you
  // would be thrown back to the top and stay there.
  const views = dom.listView.parentElement;
  views.style.minHeight = `${views.offsetHeight}px`;
  try {
    applyView();
    state.petImages = await loadPetImages();
    if (state.index) renderBody();
  } finally {
    views.style.minHeight = "";
  }
}

/* ------------------------------------------------------------------ */
/* actions                                                             */
/* ------------------------------------------------------------------ */

function switchProfile(profileId) {
  state.profileId = profileId;
  store.setActiveProfileId(profileId);
  state.progress = store.getProgress(profileId);
  state.categoryId = profileCategoryId(profileId);
  loadFilters();
  renderProfiles();
  renderAll();
}

/**
 * The settings dialog can delete a profile or erase everything while the page
 * behind it is still showing the old one, so re-check what we are displaying
 * rather than assume it survived.
 */
function onSettingsChanged() {
  if (!state.index) return;

  if (state.profileId && !store.getProfile(state.profileId)) {
    state.profileId = store.getActiveProfileId();
    state.categoryId = profileCategoryId(state.profileId);
    loadFilters();
  }
  state.progress = store.getProgress(state.profileId);

  renderProfiles();
  renderAll();
}

function selectCategory(categoryId) {
  const switching = categoryId !== state.categoryId;

  state.categoryId = categoryId;
  store.setCategory(state.profileId, categoryId);

  // Filters follow you from category to category. Source and rarity picks are kept
  // even where a category lacks them (visiblePets and the menus skip what is not
  // there, so they are back when you return). A variant id means the same thing
  // everywhere, but it is dropped if the category you landed in does not have
  // that variant, which would otherwise leave the filter applying to a menu
  // that does not show it.
  const variantIds = usedVariants(state.index.variants, activeCategory()).map((v) => v.id);
  const missing = state.filters.missing.filter((id) => variantIds.includes(id));
  if (missing.length !== state.filters.missing.length) {
    state.filters.missing = missing;
    saveFilters();
  }

  renderAll();
}

/* ---------- profile dialogs ---------- */

function openSwitchDialog() {
  renderSwitchList();
  dom.switchDialog.showModal();

  // Focus the active row: switching is the common errand here, and arrow keys
  // then walk the list.
  const current = dom.switchList.querySelector(".profile-row.is-active");
  (current ?? dom.switchAdd).focus();
}

function openDeleteDialog() {
  const profile = store.getProfile(state.profileId);
  if (!profile) return;

  const ticks = Object.values(state.progress).reduce((sum, v) => sum + v.length, 0);
  dom.deleteDialogBody.textContent =
    `"${profile.name}" has ${ticks.toLocaleString()} ${ticks === 1 ? "pet" : "pets"} indexed.`;

  dom.deleteDialog.showModal();
  // Focus Cancel, not Delete — this dialog is destructive and a stray Enter
  // should not confirm it.
  dom.deleteDialog.querySelector("[data-close-dialog]")?.focus();
}

function confirmDelete() {
  const profile = store.getProfile(state.profileId);
  if (!profile) return;

  store.deleteProfile(profile.id);
  const next = store.getActiveProfileId();
  state.profileId = next;
  state.progress = store.getProgress(next);
  state.categoryId = profileCategoryId(next);
  loadFilters();

  dom.deleteDialog.close();
  renderProfiles();
  renderAll();
  toast(`Deleted "${profile.name}".`);
}

/* ---------- game sync dialog ---------- */

/** First run, or (with profiles already) the same form for adding another one. */
function openOnboardDialog() {
  const adding = store.listProfiles().length > 0;
  dom.onboardIntro.hidden = adding;
  dom.onboardAdd.hidden = !adding;
  onboardForm.dismiss.textContent = adding ? "Cancel" : "Skip for now";
  onboardForm.connect.textContent = adding ? "Add profile" : "Import from game";
  fillApiForms();
  if (!dom.onboardDialog.open) dom.onboardDialog.showModal();
  apiForms[0].user.focus();
}

function openSyncDialog() {
  fillApiForms();
  dom.dialog.showModal();
}

/* ---------- API import ---------- */

let apiBusy = false;
let onboardForm = null;

/**
 * The API form appears twice — in the first-run dialog and in the game sync dialog —
 * cloned from one template. Every instance is kept here so state changes reach
 * both.
 */
const apiForms = [];

function mountApiForm(host, { creates = false, onSuccess = null, dismissLabel = "" } = {}) {
  const root = document.getElementById("api-form-template").content.cloneNode(true);
  const field = (name) => root.querySelector(`[data-api="${name}"]`);
  const form = {
    user: field("user"),
    token: field("token"),
    connect: field("connect"),
    status: field("status"),
    target: field("target"),
    currentName: field("current-name"),
    currentPlayer: field("current-player"),
    onSuccess,
    // A form that always makes a new profile, instead of importing into the active one.
    creates,
    dismiss: null,
  };

  // A button after the import ones that just closes the dialog the form sits in.
  if (dismissLabel) {
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "btn btn-quiet";
    dismiss.textContent = dismissLabel;
    dismiss.setAttribute("data-close-dialog", "");
    field("actions").append(dismiss);
    form.dismiss = dismiss;
  }

  form.connect.addEventListener("click", () => runApiConnect(form));
  // The fields are not in a <form>, so Enter would otherwise do nothing.
  for (const input of [form.user, form.token]) {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") runApiConnect(form);
    });
  }

  host.append(root);
  apiForms.push(form);
  return form;
}

function setApiStatus(form, message, kind) {
  form.status.textContent = message;
  form.status.className = `text-[13px] empty:hidden import-status${kind ? ` is-${kind}` : ""}`;
}

/** Show or hide the controls that only make sense for a linked profile. */
function renderApiLink() {
  const link = state.profileId ? store.getLink(state.profileId) : null;
  const profile = state.profileId ? store.getProfile(state.profileId) : null;
  // One button for both states: refresh when linked, the connect form when not.
  dom.apiRefresh.hidden = !profile;
  for (const form of apiForms) {
    // With no profile yet there is nothing to choose: the import makes one.
    form.target.hidden = !profile || form.creates;
    form.currentName.textContent = profile?.name ?? "";
    const player = profile ? otherPlayer(profile) : "";
    form.currentPlayer.textContent = player ? ` (${player})` : "";
  }
}

function fillApiForms() {
  const link = state.profileId ? store.getLink(state.profileId) : null;
  for (const form of apiForms) {
    // A form that makes new profiles starts blank, whichever profile is active.
    form.user.value = form.creates ? "" : link?.user ?? "";
    form.token.value = form.creates ? "" : link?.token ?? "";
    setApiStatus(form, "");
  }
  renderApiLink();
}

function setApiBusy(busy) {
  apiBusy = busy;
  for (const form of apiForms) form.connect.disabled = busy;
  dom.apiRefresh.disabled = busy;
  // An icon button: the label lives in aria-label/title, and the arrows spin while busy.
  const label = busy ? "Refreshing from game…" : "Refresh from game";
  dom.apiRefresh.setAttribute("aria-label", label);
  dom.apiRefresh.title = label;
  dom.apiRefresh.setAttribute("aria-busy", String(busy));
  dom.apiRefresh.querySelector("svg").classList.toggle("animate-spin", busy);
}

const countTicks = (progress) => Object.values(progress).reduce((sum, v) => sum + v.length, 0);

/**
 * Work out what importing an API response would do to a profile, without doing it.
 *
 * The in-game index is the source of truth: the profile's pets become exactly
 * what the API reports, so a pet that is not in the game is removed. An empty
 * result for a profile that has pets is refused instead — a failed or partial
 * API response must never be able to wipe a profile.
 */
function planApiIndex(profileId, body) {
  const { progress, unmatched, unsupported } = entriesToProgress(body.index, state.index);
  const current = store.getProgress(profileId);

  let added = 0;
  let removed = 0;
  for (const [slug, variants] of Object.entries(progress)) {
    const had = new Set(current[slug] ?? []);
    for (const v of variants) if (!had.has(v)) added += 1;
  }
  for (const [slug, variants] of Object.entries(current)) {
    const wanted = new Set(progress[slug] ?? []);
    for (const v of variants) if (!wanted.has(v)) removed += 1;
  }

  if (countTicks(progress) === 0 && countTicks(current) > 0) {
    throw new ApiImportError("The API reported no pets for this player, so nothing was changed.");
  }
  return { progress, added, removed, unmatched, unsupported };
}

/** Replace a profile's pets with a plan from planApiIndex and record the link. */
function applyApiIndex(profileId, link, plan) {
  const { progress, added, removed, unmatched, unsupported } = plan;

  store.setProgress(profileId, progress);
  store.setLink(profileId, { ...link, syncedAt: new Date().toISOString() });

  if (profileId === state.profileId) {
    state.progress = store.getProgress(profileId);
    renderAll();
  }
  if (unmatched.length) console.warn("API entries with no matching pet:", unmatched);
  return { added, removed, unmatched, unsupported };
}

function describeSync({ added, removed, unmatched, unsupported }) {
  const ticks = (n) => `${n.toLocaleString()} ${n === 1 ? "pet" : "pets"}`;
  let message = added ? `Imported ${ticks(added)}.` : removed ? "" : "No new pets imported.";
  if (removed) message += ` Removed ${ticks(removed)} not in your index.`;
  message = message.trim();
  if (unmatched.length) {
    // Names come from the API squashed together ("nuclearcow"), which is still
    // enough to recognise the pet.
    const shown = unmatched.slice(0, 5).join(", ");
    const more = unmatched.length > 5 ? `, and ${unmatched.length - 5} more` : "";
    message += ` Not in the tracker yet: ${shown}${more}.`;
  }
  if (unsupported) {
    message += ` ${unsupported.toLocaleString()} ${unsupported === 1 ? "entry" : "entries"} skipped.`;
  }
  return message;
}

async function runApiConnect(form) {
  if (apiBusy) return;

  const link = { user: form.user.value.trim(), token: form.token.value.trim(), syncedAt: null };
  if (!link.user || !link.token) {
    setApiStatus(form, "Enter your Roblox username and access token.", "error");
    return;
  }

  setApiBusy(true);
  setApiStatus(form, "Importing…");
  try {
    const body = await fetchPlayerIndex(link);
    link.userId = body.userId;
    link.username = typeof body.name === "string" ? body.name : null;
    link.displayName = typeof body.displayName === "string" ? body.displayName : null;
    link.avatar = typeof body.avatar === "string" ? body.avatar : null;

    // First run creates the profile, named after the player's display name, else
    // their username. Anywhere else the import goes into the active profile.
    let profile = form.creates || !state.profileId ? null : store.getProfile(state.profileId);
    let created = !profile;
    if (created) {
      const made = store.createProfile(normalizeName(link.displayName || body.name || link.user));
      profile = made.profile;
      // A name that is already taken gives back that profile: treat it as an
      // existing one, so replacing its pets still asks first.
      created = made.created;
      switchProfile(profile.id);
    }

    // Never quietly point a profile at a different player: their pets would be
    // merged into this profile and every later refresh would add more.
    const existing = store.getLink(profile.id);
    if (existing?.userId && existing.userId !== body.userId) {
      setApiStatus(
        form,
        `"${profile.name}" is linked to a different player. Switch to another profile.`,
        "error",
      );
      return;
    }

    const plan = planApiIndex(profile.id, body);
    // Linking a profile that already has pets replaces them, which
    // cannot be undone; say so before doing it. Refreshes of a linked profile
    // already agreed to this when it was linked.
    if (!created && !existing && plan.removed > 0) {
      const ok = confirm(
        `Importing will remove ${plan.removed.toLocaleString()} ${plan.removed === 1 ? "pet" : "pets"} ` +
          `from "${profile.name}" that are not in your index. Continue?`,
      );
      if (!ok) {
        setApiStatus(form, "Import cancelled. Nothing was changed.");
        return;
      }
    }
    const result = applyApiIndex(profile.id, link, plan);
    // The link now holds the player's username, which the profile card shows.
    renderProfiles();
    fillApiForms();
    setApiStatus(form, `${describeSync(result)} Profile: "${profile.name}".`, "ok");
    toast(created ? `Created "${profile.name}" from the game.` : `Imported into "${profile.name}".`);
    form.onSuccess?.();
  } catch (error) {
    setApiStatus(form, error instanceof ApiImportError ? error.message : "Something went wrong importing.", "error");
  } finally {
    setApiBusy(false);
  }
}

async function runApiRefresh({ quiet = false } = {}) {
  const profileId = state.profileId;
  const link = profileId ? store.getLink(profileId) : null;
  if (!link || apiBusy) return;

  setApiBusy(true);
  try {
    // A link with a saved user ID is fetched by that ID, so a rename or a name
    // taken by someone else cannot point it at a different player.
    const body = await fetchPlayerIndex(link);
    // Pin links saved without an ID to the player just found.
    const result = applyApiIndex(
      profileId,
      {
        ...link,
        userId: link.userId ?? body.userId,
        username: typeof body.name === "string" && body.name ? body.name : link.username,
        // A refresh that could not reach Roblox keeps the last ones it had.
        displayName: typeof body.displayName === "string" && body.displayName ? body.displayName : link.displayName,
        avatar: typeof body.avatar === "string" && body.avatar ? body.avatar : link.avatar,
      },
      planApiIndex(profileId, body),
    );
    if (!quiet) toast(describeSync(result));
    else if (result.added || result.removed) {
      toast(`Refreshed from the game. ${describeSync(result)}`);
    }
  } catch (error) {
    // A silent refresh on page load should not nag; an explicit one should.
    if (!quiet) toast(error instanceof ApiImportError ? error.message : "Could not refresh from the game.");
    else console.warn("API refresh failed:", error.message);
  } finally {
    setApiBusy(false);
  }
}

/* ------------------------------------------------------------------ */
/* wiring                                                              */
/* ------------------------------------------------------------------ */

function wireEvents() {
  dom.switchAdd.addEventListener("click", () => {
    dom.switchDialog.close();
    openOnboardDialog();
  });

  dom.profileSwitch.addEventListener("click", () => {
    if (store.listProfiles().length) return openSwitchDialog();
    // Browsing without a profile: this button is the way back to the import.
    openOnboardDialog();
  });
  dom.profileDelete.addEventListener("click", () => {
    dom.switchDialog.close();
    openDeleteDialog();
  });

  dom.switchList.addEventListener("click", (event) => {
    const row = event.target.closest("[data-profile-id]");
    if (!row) return;
    dom.switchDialog.close();
    // Picking the one already active is a no-op, but closing on it is still the
    // right answer — the dialog did what it was opened to do.
    if (row.dataset.profileId !== state.profileId) switchProfile(row.dataset.profileId);
  });

  dom.deleteDialogConfirm.addEventListener("click", confirmDelete);

  // Any button marked data-close-dialog closes the dialog it sits in.
  document.addEventListener("click", (event) => {
    const closer = event.target.closest("[data-close-dialog]");
    if (closer) closer.closest("dialog")?.close();
  });

  dom.apiRefresh.addEventListener("click", () => {
    if (state.profileId && store.getLink(state.profileId)) runApiRefresh();
    else openSyncDialog();
  });

  for (const button of dom.viewButtons) {
    button.addEventListener("click", () => setView(button.dataset.view));
  }
  dom.gridVariants.addEventListener("click", (event) => {
    const button = event.target.closest("[data-grid-variant]");
    if (!button) return;
    setGridVariant(button.dataset.gridVariant);
  });
  attachHoverCard(dom.grid, dom.grid.parentElement, (slug) => state.index.bySlug.get(slug));
  attachGridWindow(dom.grid, dom.grid.parentElement);

  // A click on a pet, in either view, opens its card (on the tier that was clicked).
  const openPetCard = mountPetCard({
    getIndex: () => state.index,
    getImages: () => state.petImages,
    getProgress: () => state.progress,
  });
  dom.tbody.addEventListener("click", (event) => {
    const row = event.target.closest("tr[data-slug]");
    if (!row || getSelection()?.toString()) return; // dragging to copy text is not a click
    const variant = event.target.closest("input[data-variant]")?.dataset.variant ?? event.target.closest("label")?.querySelector("input")?.dataset.variant;
    openPetCard(row.dataset.slug, variant);
  });
  dom.grid.addEventListener("click", (event) => {
    const tile = event.target.closest(".gv-tile");
    if (tile) openPetCard(tile.dataset.slug, tile.dataset.variant);
  });
  // "/" jumps to Search. It stands down while typing in a field, and while a
  // dialog is open.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.defaultPrevented || event.isComposing) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (document.querySelector("dialog[open]")) return;
    const target = event.target;
    if (target instanceof Element && (target.isContentEditable || target.closest("input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select"))) return;
    event.preventDefault();
    dom.filterSearch.focus();
    dom.filterSearch.select();
  });

  dom.catNav.addEventListener("click", (event) => {
    const pill = event.target.closest("[data-category-id]");
    if (pill) selectCategory(pill.dataset.categoryId);
  });

  // The sortable headers are shortcuts for the Sort by menu: a click sorts by that column,
  // and a click on the column the list is already sorted by reverses the order.
  dom.thead.addEventListener("click", (event) => {
    const key = event.target.closest(".sort-btn")?.dataset.sort;
    if (!key) return;
    const dir = state.sort.key === key && state.sort.dir === "asc" ? "desc" : "asc";
    setSort({ key, dir });
    // The head was rebuilt, so the button that had focus is gone.
    dom.thead.querySelector(`.sort-btn[data-sort="${key}"]`)?.focus();
  });
  dom.sortDir.addEventListener("click", () => {
    setSort({ key: state.sort.key, dir: state.sort.dir === "desc" ? "asc" : "desc" });
  });

  let searchTimer = null;
  dom.filterSearch.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.filters.search = dom.filterSearch.value;
      renderBody();
    }, 120);
  });

  dom.filterReset.addEventListener("click", () => {
    state.filters = defaultFilters();
    // Written directly, not through saveFilters(), which in the grid would keep a
    // saved list-view Missing choice. The sort is not a filter and stays.
    store.setFilters(state.profileId, { ...state.filters, sort: state.sort });
    renderFilters();
    renderBody();
  });

  // Another tab edited the same profile — pick up its changes.
  window.addEventListener("storage", (event) => {
    if (!event.key || !event.key.startsWith("rcu:v1:") || event.key === PROBE_KEY) return;
    state.progress = store.getProgress(state.profileId);
    renderProfiles();
    renderAll();
  });
}

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

async function boot() {
  // Mounted before the data load so the nav still works if the pet list fails.
  // Settings and About get our index so neither fetches pets.json a second time.
  mountHelpModal();
  mountSettingsModal({ getIndex: () => state.index, onChange: onSettingsChanged });
  mountUpdatesModal();
  mountAboutModal({ getIndex: () => state.index });
  mountScreenshotModal({ getIndex: () => state.index });
  mountExportModal({
    getIndex: () => state.index,
    getProgress: () => state.progress,
    getActiveCategory: () => (state.index ? activeCategory() : null),
    getFilters: () => state.filters,
    filterPets: (category) => visiblePets(category),
  });
  // Fetched alongside the pet list; the shares fill in once the list is loaded.
  mountLeaderboard({ getIndex: () => state.index, getLinkedPlayers: linkedPlayers });
  store.onChange((event) => {
    if (event.type === "profiles" || event.type === "activeProfile" || event.type === "link") refreshLeaderboardPlayers();
    // A refresh can bring a new avatar without anything else on the card changing.
    if (event.type === "link" && state.profileId) {
      showAvatar(store.getLink(state.profileId)?.avatar ?? null);
      renderProfileMeta();
    }
  });
  setInterval(renderProfileMeta, 60000);

  try {
    state.index = await loadIndex();
  } catch (error) {
    document.querySelector("main").innerHTML =
      `<p class="card" style="margin:40px 0">Could not load the pet list. ${error.message}</p>`;
    return;
  }

  // The inline snippet in <head> applies only the settings that would flash if
  // they arrived late (theme, columns); this is idempotent with it.
  applySettings(loadSettings());

  // Once, not per render: the samples come from the whole dataset, which cannot
  // change while the page is open.
  fillSizer(dom.sourceSizer, [...state.index.widest.source, FILTER_ALL.source]);
  fillSizer(dom.raritySizer, [...state.index.widest.rarity, FILTER_ALL.rarity]);
  fillSizer(dom.statusSizer, STATUS_OPTIONS.map((o) => o.label));
  fillSizer(dom.sortSizer, SORT_OPTIONS.map((o) => o.label));
  fillSizer(dom.missingSizer, [...state.index.variants.map((v) => v.label), FILTER_ALL.missing, `${state.index.variants.length} tiers`]);

  state.profileId = store.getActiveProfileId();
  state.categoryId = initialCategoryId(state.profileId);
  state.progress = store.getProgress(state.profileId);

  if (!store.storageAvailable) {
    toast("Local storage is blocked. Progress will not be saved.");
  }

  state.view = initialView();
  loadFilters();
  applyView();
  // Both views draw pet icons: the grid as tiles, the list beside each name.
  state.petImages = await loadPetImages();

  trackHeaderHeight();
  syncListHeight();
  onboardForm = mountApiForm(dom.onboardApiForm, {
    creates: true,
    onSuccess: () => dom.onboardDialog.close(),
    dismissLabel: "Skip for now",
  });
  mountApiForm(dom.panelApi);
  mountApiForm(dom.syncApiForm, { onSuccess: () => dom.syncDialog.close(), dismissLabel: "Not now" });
  wireEvents();
  renderProfiles();
  renderAll();
  if (!store.listProfiles().length) openOnboardDialog();

  // A profile linked to the API refreshes itself on every load.
  renderApiLink();
  runApiRefresh({ quiet: true });
  registerIconCache();
  showStartupPrompts().catch((error) => console.warn("Startup prompts failed:", error));
}

/**
 * What a returning visitor is told on load, at most one popup per visit.
 *
 * The "What's new" popup goes first. The sync dialog is for a visitor who has
 * profiles but none synced with the game; it waits for a visit with no new entry
 * rather than stacking on top of one. Both stay up across refreshes until
 * they are closed. Anyone who skips the sync dialog still has the refresh icon
 * next to the profile name, which opens the same form.
 */
async function showStartupPrompts() {
  const profiles = store.listProfiles();
  const hasProfiles = profiles.length > 0;

  if (await maybeShowWhatsNew({ hasProfiles })) return;
  if (!hasProfiles || loadSettings().syncPromptSeen) return;
  if (profiles.some((profile) => store.getLink(profile.id))) return;

  // Seen once it is closed (x, Not now, Escape, a click outside, or a finished
  // import), not when it opens, so a refresh brings it back.
  dom.syncDialog.addEventListener("close", () => saveSettings({ syncPromptSeen: true }), { once: true });
  dom.syncDialog.showModal();
}

/**
 * Pet icons are cached for good by sw.js (GitHub Pages only allows ten minutes).
 * Registered after the page has settled so it never competes with first paint, and
 * optional: without it, or over plain http, icons load exactly as before.
 */
function registerIconCache() {
  if (!("serviceWorker" in navigator)) return;
  const register = () => navigator.serviceWorker.register("sw.js").catch(() => {});
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

boot();
