/**
 * The pet card: everything the index knows about one pet, in a dialog.
 *
 * Opened by clicking a row in the list or a tile in the grid. It shows what the
 * list's columns show (source, rarity, clicks, how many exist per tier, which
 * tiers you have), plus what they have no room for: every extra source, the
 * update and date the pet was added, the clicks of each tier and of its shiny, and
 * a slideshow of the tier icons.
 *
 * Built once, on first open, and refilled for each pet. The dialog is read-only
 * and holds no state of its own beyond which pet and which slide it is on.
 */

import { createDialog, showDialog } from "./modal.js";
import { imageUrl } from "./grid-view.js";
import { existCount, existCountsLoaded, loadExistCounts } from "./exist-counts.js";
import {
  TIER_FACTORS,
  RAINBOW_FACTOR,
  SHINY_FACTOR,
  isPercent,
  tierFigures,
  PERCENT_SHINY_FACTOR,
  clicksLabel,
  addedInfo,
} from "./pet-card-model.js";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const count = new Intl.NumberFormat("en-US");

const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" });
const day = (iso) => new Date(`${iso}T00:00:00`);

/** "September 4, 2026". */
const dateText = (iso) => dayFormat.format(day(iso));

/**
 * @param {object} deps
 * @param {() => object} deps.getIndex The loaded index (see data.js).
 * @param {() => Record<string, string>} deps.getImages pet-images.json.
 * @param {() => Record<string, string[]>} deps.getProgress slug -> caught variant ids.
 * @returns {(slug: string, variantId?: string) => void} Opens the card for a pet, on one of its tiers.
 */
export function mountPetCard({ getIndex, getImages, getProgress }) {
  let dialog = null;
  let parts = null;
  let pet = null;
  let slide = 0;
  /** Whether the tier table shows the shiny figures instead of the base ones. */
  let showShiny = false;

  const tiersOf = () => getIndex().variants.filter((v) => pet.variants.includes(v.id));

  function build() {
    dialog = createDialog("Pet details", "pet-card");

    const stage = el("div", "pc-stage");
    const frame = el("div", "pc-frame");
    const caption = el("div", "pc-caption");
    caption.setAttribute("aria-live", "polite");
    const thumbs = el("div", "pc-thumbs");
    thumbs.setAttribute("role", "group");
    thumbs.setAttribute("aria-label", "Tiers");
    stage.append(frame);

    const head = el("div", "pc-head");
    const name = el("h2", "pc-name");
    const rarity = el("span", "pc-rarity");
    const world = el("span", "pc-world");
    head.append(name, el("div", "pc-tags", null));
    head.lastChild.append(rarity, world);

    const facts = el("dl", "pc-facts");
    const table = el("table", "pc-tiers");
    const toggle = el("div", "pc-toggle");
    toggle.setAttribute("role", "group");
    toggle.setAttribute("aria-label", "Figures shown");
    for (const [key, label] of [["base", "Base"], ["shiny", "Shiny"]]) {
      const button = el("button", "pc-toggle-btn", label);
      button.type = "button";
      button.dataset.mode = key;
      // The shiny multiplier rides on the button as a chip, like the tier multipliers in the table.
      if (key === "shiny") button.append(el("span", "pc-chip"));
      toggle.append(button);
    }
    const controls = el("div", "pc-controls");
    controls.append(toggle);
    toggle.addEventListener("click", (event) => {
      const button = event.target.closest("[data-mode]");
      if (!button) return;
      showShiny = button.dataset.mode === "shiny";
      renderTiers();
    });

    const left = el("div", "pc-left");
    left.append(stage, caption, thumbs);
    const right = el("div", "pc-right");
    right.append(head, facts, controls, table);
    const body = el("div", "pc-body");
    body.append(left, right);
    dialog.append(body);

    parts = { frame, caption, thumbs, name, rarity, world, facts, table, toggle };

    thumbs.addEventListener("click", (event) => {
      const button = event.target.closest("[data-slide]");
      if (button) select(Number(button.dataset.slide));
    });
    table.addEventListener("click", (event) => {
      const row = event.target.closest("[data-slide]");
      if (row) select(Number(row.dataset.slide));
    });
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft") go(-1);
      else if (event.key === "ArrowRight") go(1);
      else return;
      event.preventDefault();
    });
  }

  function go(step) {
    const total = tiersOf().length;
    if (total > 1) select((slide + step + total) % total);
  }

  function select(position) {
    slide = position;
    renderSlides();
    renderTiers();
  }

  /* ---------- slideshow ---------- */

  function renderSlides() {
    const tiers = tiersOf();
    const tier = tiers[slide];
    const { frame, caption, thumbs } = parts;

    const src = imageUrl(getImages(), pet.slug, tier.id);
    let shown;
    if (src) {
      shown = new Image();
      shown.src = src;
      shown.alt = `${tier.label} ${pet.name}`;
      shown.draggable = false;
    } else {
      shown = el("span", "pc-noimg", pet.name);
    }
    frame.replaceChildren(shown);
    frame.dataset.tier = tier.id;
    caption.textContent = `${tier.label}${tiers.length > 1 ? ` · ${slide + 1} / ${tiers.length}` : ""}`;

    thumbs.replaceChildren(
      ...tiers.map((t, i) => {
        const button = el("button", "pc-thumb");
        button.type = "button";
        button.dataset.slide = String(i);
        button.dataset.tier = t.id;
        button.setAttribute("aria-label", t.label);
        button.setAttribute("aria-pressed", String(i === slide));
        const thumb = imageUrl(getImages(), pet.slug, t.id);
        if (thumb) {
          const img = new Image();
          img.src = thumb;
          img.alt = "";
          img.draggable = false;
          button.append(img);
        } else {
          button.append(el("span", null, t.label[0]));
        }
        return button;
      }),
    );
    thumbs.hidden = tiers.length < 2;
  }

  /* ---------- details ---------- */

  /** A label and its value; `dim` greys a value that is a placeholder, not a fact. */
  function fact(label, value, dim = false) {
    const dt = el("dt", null, label);
    const dd = el("dd", dim ? "pc-dim" : null);
    if (value instanceof Node) dd.append(value);
    else dd.textContent = value;
    return [dt, dd];
  }

  function addedFacts() {
    const info = addedInfo(getIndex().releases, pet.added);
    if (!info) return [...fact("Added in", "-", true), ...fact("Date added", "-", true)];
    return [
      ...fact("Added in", info.label),
      ...(info.date ? fact("Date added", dateText(info.date)) : fact("Date added", "-", true)),
    ];
  }

  function renderFacts() {
    const { facts } = parts;
    const index = getIndex();
    const category = index.categories.find((c) => c.id === pet.categoryId);
    // The main source first, then the others, in one line.
    const sources = pet.sources.filter((s) => s !== "-");
    facts.replaceChildren(
      ...fact(sources.length > 1 ? "Sources" : "Source", sources.length ? sources.join(", ") : "Unknown", !sources.length),
      ...fact("Clicks", clicksLabel(pet.clicks)),
      ...addedFacts(),
    );
    parts.world.textContent = category?.label ?? "";
  }

  function renderTiers() {
    const { table } = parts;
    const tiers = tiersOf();
    const percent = isPercent(pet.clicks);
    const caught = new Set(getProgress()[pet.slug] ?? []);
    const loaded = existCountsLoaded();
    // Rainbow is a tier the index does not track: it has no icon of its own and no
    // checkbox, so it is a row of figures only. Only a pet with a Galaxy tier has one, and never a
    // Supreme or Ultimate.
    const rainbow = !percent && pet.variants.includes("galaxy");
    const anyExist =
      loaded && [...tiers.map((t) => t.id), ...(rainbow ? ["rainbow"] : [])].some((id) => existCount(pet.slug, id) != null);
    // (either counter counts: the column stays when the switch moves to the other one)

    const currency = pet.currency;
    const { toggle } = parts;
    for (const button of toggle.children) button.setAttribute("aria-pressed", String((button.dataset.mode === "shiny") === showShiny));
    // A percentage scales by less than the clicks of other pets, and its currency by the usual 1.5.
    const shinyButton = toggle.querySelector('[data-mode="shiny"]');
    shinyButton.querySelector(".pc-chip").textContent = `×${percent ? PERCENT_SHINY_FACTOR[0] / PERCENT_SHINY_FACTOR[1] : SHINY_FACTOR}`;
    shinyButton.title = percent && currency ? `${currency.name} ×${SHINY_FACTOR}` : "";

    /** The figures of one tier, base or shiny as chosen: clicks and the event currency. */
    const figures = (tierId) => tierFigures(pet, tierId, showShiny);

    const cell = (text, className) => el("td", className, clicksLabel(text));
    const existCell = (tierId) => {
      // The Base/Shiny switch picks which of the two counters is shown.
      const exist = existCount(pet.slug, tierId, showShiny ? "shiny" : "normal");
      // 0 is a count the game has no entry for; a dash is one not filled in yet.
      return el("td", exist == null ? "pc-none" : null, exist == null ? "—" : count.format(exist));
    };
    /** The tier's name and, where it differs from 1, its multiplier. */
    const tierCell = (tierId, name) => {
      const th = el("th", "pc-tier");
      th.scope = "row";
      th.append(el("span", "pc-tier-name", name));
      const factor = tierId === "rainbow" ? RAINBOW_FACTOR : TIER_FACTORS[tierId];
      if (!percent && factor > 1) th.append(el("span", "pc-chip", `×${factor}`));
      return th;
    };

    const thead = el("thead");
    const head = el("tr");
    for (const label of ["Tier", "Clicks", ...(currency ? [currency.name] : []), ...(anyExist ? ["Exist"] : []), "Indexed"]) {
      head.append(el("th", null, label));
    }
    thead.append(head);

    const rows = tiers.map((tier, i) => {
      const row = el("tr");
      row.dataset.slide = String(i);
      row.dataset.tier = tier.id;
      if (i === slide) row.classList.add("is-current");
      const f = figures(tier.id);
      row.append(tierCell(tier.id, tier.label), cell(f.clicks));
      if (currency) row.append(cell(f.currency));
      if (anyExist) row.append(existCell(tier.id));
      // The same box the list view uses, so the two read alike.
      const done = el("td", "pc-done");
      const box = el("label", "tick");
      box.dataset.variant = tier.id;
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = caught.has(tier.id);
      input.tabIndex = -1;
      input.setAttribute("aria-readonly", "true");
      input.setAttribute("aria-label", `${tier.label} ${pet.name}`);
      input.addEventListener("click", (event) => event.preventDefault());
      box.append(input);
      done.append(box);
      row.append(done);
      return row;
    });

    if (rainbow) {
      const row = el("tr");
      row.dataset.tier = "rainbow";
      row.classList.add("pc-extra");
      const f = figures("rainbow");
      row.append(tierCell("rainbow", "Rainbow"), cell(f.clicks));
      if (currency) row.append(cell(f.currency));
      if (anyExist) row.append(existCell("rainbow"));
      row.append(el("td", "pc-done"));
      rows.push(row);
    }

    const tbody = el("tbody");
    tbody.append(...rows);
    table.replaceChildren(thead, tbody);
  }

  function renderAll() {
    parts.name.textContent = pet.name;
    parts.rarity.textContent = pet.rarity ?? "";
    dialog.dataset.rarity = (pet.rarity ?? "").toLowerCase();
    renderFacts();
    renderSlides();
    renderTiers();
  }

  /** Open the card for a pet, on the slide for one of its tiers. */
  function open(slug, variantId) {
    const found = getIndex().bySlug.get(slug);
    if (!found) return;
    if (!dialog) build();
    pet = found;
    const tiers = tiersOf();
    slide = Math.max(0, tiers.findIndex((t) => t.id === variantId));
    renderAll();
    showDialog(dialog);

    // The exist counts arrive late; redraw what they fill in, but only if the card is
    // still showing the same pet.
    const shown = pet;
    loadExistCounts().then((loaded) => {
      if (loaded && pet === shown && dialog.open) renderTiers();
    });
  }

  return open;
}
