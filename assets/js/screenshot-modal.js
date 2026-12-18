/**
 * Turn a screenshot of the in-game pet panel into a list of pet names.
 *
 * Pick, drop or paste one or more screenshots. A model in this browser finds each
 * pet tile and guesses its pet and variant (see screenshot-model.js). The guesses
 * become a list in the same format as Export pets, ready to copy or download,
 * with each tile shown beside the icon it was matched to so a wrong match is easy
 * to spot, remove or change. Nothing is ticked and nothing is uploaded: this
 * never touches a profile.
 *
 * The model files are large, so they are fetched on the first screenshot, not
 * when the dialog opens. Built on first open; `index.html?screenshot` opens it.
 */

import { createDialog, showDialog, mountTrigger } from "./modal.js";
import { el } from "./prose-dialog.js";
import { buildExport, SEPARATORS } from "./export-format.js";
import { createMenu } from "./ui.js";
import { getListStyle, setListStyle } from "./export-modal.js";

const OPEN_PARAM = "screenshot";

/** A guess below this is marked "Not sure" so it gets a look. */
const SURE = 0.6;
const MAX_SEARCH_RESULTS = 8;
const MAX_ALTERNATIVES = 5;
const MAX_FILES = 12;

const TIPS = [
  "Take a screenshot of the in-game Pets panel with the tiles in view. A photo of a screen reads less well than a screenshot.",
  "Leave a little space around the outer tiles. A tile cut off at the edge of the image can be missed.",
  "Keep each whole tile visible, picture and percentage.",
  "Use sharp, full-size images. Small, blurry or heavily compressed ones are more likely to be misread.",
  "Check each match against its tile before copying the list. Cards marked \"Not sure\" need the most care.",
  "Pets the tracker leaves out are shown as \"Not in the index\" and are not added to the list.",
];

/** Options from mountScreenshotModal(): `getIndex` returns the loaded pet index. */
let host = {};
let ui = null;
let model = null; // the loaded screenshot-model.js module
let models = null; // what loadModels() resolved to, for the pet list
let cards = [];
let shots = []; // the uploaded screenshots, for the preview
let nextId = 0;
let busy = false;

/* ------------------------------------------------------------------ */
/* what a guess means                                                  */
/* ------------------------------------------------------------------ */

/**
 * `ignored` is a pet the tracker deliberately leaves out; `missing` one the model
 * knows that this tracker has no box for; `ok` one that can go in the list.
 */
function resolve(guess) {
  if (guess.key.startsWith("ignored:")) return { status: "ignored" };
  const [slug, variant] = guess.key.split("|");
  const pet = host.getIndex?.()?.bySlug.get(slug);
  if (!pet || !pet.variants.includes(variant)) return { status: "missing" };
  return { status: "ok", slug, variant };
}

function variantLabel(id) {
  return host.getIndex?.()?.variants.find((v) => v.id === id)?.label ?? id;
}

/* ------------------------------------------------------------------ */
/* dialog                                                              */
/* ------------------------------------------------------------------ */

function checkbox(label, checked) {
  const row = el("label", "text-sm flex gap-1.5 items-center");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  row.append(input, document.createTextNode(label));
  return { row, input };
}

function buildDialog() {
  const dialog = createDialog("Pets from screenshot", "shot-dialog");
  dialog.append(el("h2", null, "Pets from screenshot"));
  dialog.append(
    el(
      "p",
      "text-muted text-[13px]",
      "Add screenshots of your in-game pet panel to get a list of the pets in them. " +
        "They are read in this browser and never uploaded.",
    ),
  );

  const drop = el("label", "shot-drop");
  const input = el("input");
  input.type = "file";
  input.accept = "image/*";
  input.multiple = true;
  input.className = "sr-only";
  const dropText = el("span", "shot-drop-text");
  dropText.append(
    el("strong", null, "Choose screenshots"),
    " or drop them here. You can also paste with ",
    el("kbd", null, "Ctrl+V"),
    ".",
  );
  drop.append(input, dropText);

  const tips = el("div", "shot-tips");
  tips.append(el("strong", null, "Tips for best results"));
  const tipList = el("ul");
  for (const tip of TIPS) tipList.append(el("li", null, tip));
  tips.append(tipList);

  const status = el("p", "shot-status text-[13px]");
  status.setAttribute("role", "status");

  // The list built from the matches. It sits beside them, so it stays in view while they scroll.
  const result = el("div", "shot-result");
  const resultTitle = el("h3", "section-title", "Your list");
  const options = el("div", "flex flex-wrap items-center gap-x-4 gap-y-1");
  // These three are Export pets' own settings, kept in step with it.
  const category = checkbox("Group by category", true);
  const abbreviate = checkbox("Use abbreviations (N, G, T, Gal)", false);
  const separator = createMenu({ id: "shot-separator", ariaLabel: "Separator between variants", onChange: (value) => {
    setListStyle("separator", value);
    renderList();
  } });
  const separatorLabel = el("span", "text-muted text-[13px]", "Separator");
  const separatorRow = el("div", "flex items-center gap-2");
  separatorRow.append(separatorLabel, separator.element);
  options.append(category.row, abbreviate.row, separatorRow);
  const textarea = document.createElement("textarea");
  textarea.rows = 10;
  textarea.spellcheck = false;
  textarea.className = "mt-2";
  textarea.placeholder = "The list appears here once a screenshot is read.";
  textarea.setAttribute("aria-label", "Pet list (editable)");
  const actions = el("div", "flex flex-wrap items-center gap-2 mt-3");
  const copy = el("button", "btn btn-primary", "Copy to clipboard");
  copy.type = "button";
  const download = el("button", "btn", "Download");
  download.type = "button";
  const clear = el("button", "linkish text-[13px] ml-auto", "Start over");
  clear.type = "button";
  actions.append(copy, download, clear);
  result.append(resultTitle, options, textarea, actions);

  const matchesTitle = el("h3", "section-title shot-matches-title");
  matchesTitle.hidden = true;
  const matchesHelp = el(
    "p",
    "text-muted text-[13px] shot-matches-help",
    "Each tile from your screenshot is shown next to the pet it was matched to. " +
      "If they differ, press Change. Untick a tile to leave it out of the list. Pets that are not in the index are shown but cannot be in it.",
  );
  matchesHelp.hidden = true;
  const list = el("div", "shot-list");

  // The tiles come first so they can be checked before the list is copied.
  // What was uploaded, with the tiles that were found outlined.
  const previews = el("div", "shot-previews");
  previews.hidden = true;

  const layout = el("div", "shot-layout");
  const left = el("div", "shot-left");
  left.append(drop, tips, status, previews, matchesTitle, matchesHelp, list);
  const right = el("div", "shot-right");
  right.append(result);
  layout.append(left, right);
  dialog.append(layout);

  dialog.addEventListener("click", (event) => {
    if (!event.target.closest(".shot-card.is-open")) closePicker();
  });

  input.addEventListener("change", () => {
    handleFiles([...input.files]);
    input.value = "";
  });
  for (const type of ["dragenter", "dragover"]) {
    dialog.addEventListener(type, (event) => {
      if (!event.dataTransfer?.types?.includes("Files")) return;
      event.preventDefault();
      drop.classList.add("is-over");
    });
  }
  dialog.addEventListener("dragleave", (event) => {
    if (!dialog.contains(event.relatedTarget)) drop.classList.remove("is-over");
  });
  dialog.addEventListener("drop", (event) => {
    if (!event.dataTransfer?.files?.length) return;
    event.preventDefault();
    drop.classList.remove("is-over");
    handleFiles([...event.dataTransfer.files]);
  });
  document.addEventListener("paste", (event) => {
    if (!dialog.open) return;
    const files = [...(event.clipboardData?.files ?? [])];
    if (!files.length) return;
    event.preventDefault();
    handleFiles(files);
  });

  category.input.addEventListener("change", () => {
    setListStyle("showCategory", category.input.checked);
    renderList();
  });
  abbreviate.input.addEventListener("change", () => {
    setListStyle("abbreviate", abbreviate.input.checked);
    renderList();
  });
  copy.addEventListener("click", copyList);
  download.addEventListener("click", downloadList);
  clear.addEventListener("click", reset);
  dialog.addEventListener("close", reset);

  return {
    dialog, left, drop, status, previews, result, textarea, copy, download, matchesTitle, matchesHelp, list,
    category: category.input, abbreviate: abbreviate.input, separator,
  };
}

function setStatus(text, kind = "") {
  ui.status.textContent = text;
  ui.status.dataset.kind = kind;
}

function reset() {
  cards = [];
  for (const shot of shots) URL.revokeObjectURL(shot.url);
  shots = [];
  renderPreviews();
  render();
  setStatus("");
}

/* ------------------------------------------------------------------ */
/* reading screenshots                                                 */
/* ------------------------------------------------------------------ */

async function handleFiles(files) {
  if (busy) return;
  const images = files.filter((file) => file.type.startsWith("image/"));
  if (!images.length) {
    setStatus("That is not an image. Use a PNG, JPEG or WebP screenshot.", "error");
    return;
  }

  busy = true;
  ui.drop.classList.add("is-busy");
  try {
    if (!model) {
      setStatus("Loading the screenshot reader (about 24 MB the first time)…");
      model = await import("./screenshot-model.js");
      models = await model.loadModels();
    }
    const used = images.slice(0, MAX_FILES);
    let found = 0;
    for (let i = 0; i < used.length; i += 1) {
      setStatus(`Reading screenshot ${i + 1} of ${used.length}…`);
      // Let the status paint: reading blocks the page for a second or two.
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const { tiles, width, height } = await model.readScreenshot(used[i]);
      found += tiles.length;
      const shot = { url: URL.createObjectURL(used[i]), name: used[i].name || `screenshot ${i + 1}`, width, height, boxes: new Map() };
      shots.push(shot);
      for (const tile of tiles) cards.push(newCard(tile, shot));
      renderPreviews();
      render();
    }
    const skipped = images.length - used.length;
    setStatus(
      found
        ? `Found ${found} ${found === 1 ? "tile" : "tiles"}.${skipped ? ` Only the first ${MAX_FILES} screenshots were read.` : ""}`
        : "No pet tiles found. Use a screenshot of the pet panel with the tiles in view.",
      found ? "" : "error",
    );
  } catch (error) {
    console.warn("Screenshot reading failed:", error);
    model = null;
    models = null;
    setStatus("Could not load the screenshot reader. Check your connection and try again.", "error");
  } finally {
    busy = false;
    ui.drop.classList.remove("is-busy");
  }
}

/** A tile starts ticked, so it is in the list, when its pet can be in the list. */
function newCard(tile, shot) {
  const guess = tile.guesses[0];
  return { id: nextId++, tile, shot, guess, open: false, checked: resolve(guess).status === "ok" };
}

/* ------------------------------------------------------------------ */
/* the list                                                            */
/* ------------------------------------------------------------------ */

/** The text, built by the same code as Export pets so the two read alike. */
function listText() {
  const index = host.getIndex?.();
  if (!index) return "";
  const progress = {};
  for (const card of cards) {
    const verdict = resolve(card.guess);
    if (!card.checked || verdict.status !== "ok") continue;
    const have = (progress[verdict.slug] ??= []);
    if (!have.includes(verdict.variant)) have.push(verdict.variant);
  }
  const style = getListStyle();
  const prefs = {
    format: "text",
    mode: "have",
    matchPage: false,
    categories: [],
    sources: [],
    rarities: [],
    excludedVariants: [],
    showCategory: style.showCategory,
    showSource: false,
    showRarity: false,
    sheetLayout: "single",
    separator: style.separator,
    abbreviate: style.abbreviate,
  };
  return buildExport({ index, progress, prefs, pagePets: null }).text;
}

function render() {
  renderList();
  renderCards();
  for (const card of cards) syncBox(card);
}

function renderList() {
  const text = listText();
  ui.textarea.value = text;
  ui.copy.disabled = !text;
  ui.download.disabled = !text;
}

async function copyList() {
  const text = ui.textarea.value;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    ui.copy.textContent = "Copied";
  } catch {
    // The Clipboard API needs a secure context; selecting the text is the fallback.
    ui.textarea.select();
    ui.copy.textContent = "Press Ctrl+C";
  }
  setTimeout(() => {
    ui.copy.textContent = "Copy to clipboard";
  }, 1800);
}

function downloadList() {
  const text = ui.textarea.value;
  if (!text) return;
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = el("a");
  link.href = url;
  link.download = "rcu-screenshot-pets.txt";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ------------------------------------------------------------------ */
/* the matches                                                         */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* the screenshot previews                                             */
/* ------------------------------------------------------------------ */

/** Each uploaded screenshot with a box over every tile that was found. */
function renderPreviews() {
  ui.previews.hidden = shots.length === 0;
  ui.previews.replaceChildren(
    ...shots.map((shot) => {
      const frame = el("figure", "shot-preview");
      const image = el("img");
      image.src = shot.url;
      image.alt = `Uploaded screenshot ${shot.name}`;
      const layer = el("div", "shot-boxes");
      for (const card of cards.filter((c) => c.shot === shot)) {
        const [x, y, size] = card.tile.box;
        const box = el("span", "shot-box");
        box.style.cssText =
          `left:${(x / shot.width) * 100}%;top:${(y / shot.height) * 100}%;` +
          `width:${(size / shot.width) * 100}%;height:${(size / shot.height) * 100}%`;
        shot.boxes.set(card.id, box);
        layer.append(box);
      }
      // The boxes are positioned against the image alone, not the caption under it.
      const picture = el("div", "shot-frame");
      picture.append(image, layer);
      const drop = el("button", "shot-remove-shot", "×");
      drop.type = "button";
      drop.title = "Remove this screenshot and its tiles";
      drop.setAttribute("aria-label", `Remove screenshot ${shot.name}`);
      drop.addEventListener("click", () => removeShot(shot));
      picture.append(drop);
      frame.append(picture, el("figcaption", null, `${shot.name} - ${cards.filter((c) => c.shot === shot).length} tiles`));
      return frame;
    }),
  );
}

/** Take one screenshot out, with the tiles read from it; the others stay. */
function removeShot(shot) {
  cards = cards.filter((card) => card.shot !== shot);
  shots = shots.filter((other) => other !== shot);
  URL.revokeObjectURL(shot.url);
  renderPreviews();
  render();
  if (!shots.length) return setStatus("");
  const tiles = cards.length;
  setStatus(`${tiles} ${tiles === 1 ? "tile" : "tiles"} from ${shots.length} ${shots.length === 1 ? "screenshot" : "screenshots"}.`);
}

/** A box matches its card: dimmed when the tile is not in the list. */
function syncBox(card) {
  const box = card.shot?.boxes.get(card.id);
  if (!box) return;
  box.classList.toggle("is-off", !(card.checked && resolve(card.guess).status === "ok"));
}

function highlightBox(card, on) {
  card.shot?.boxes.get(card.id)?.classList.toggle("is-active", on);
}

function renderCards() {
  ui.list.replaceChildren(...cards.map(renderCard));
  ui.matchesTitle.hidden = ui.matchesHelp.hidden = cards.length === 0;
  ui.matchesTitle.textContent = `Matches (${cards.length})`;
}

function renderCard(card) {
  const verdict = resolve(card.guess);
  const row = el("div", "shot-card");
  if (card.guess.p < SURE) row.classList.add("is-unsure");

  const crop = card.tile.crop;
  crop.className = "shot-crop";
  crop.setAttribute("aria-hidden", "true");
  const pair = el("div", "shot-pair");
  pair.append(crop);
  if (card.guess.icon) {
    const icon = el("img", "shot-icon");
    icon.src = card.guess.icon;
    icon.alt = `${card.guess.name}, ${variantLabel(card.guess.variant)}`;
    icon.title = "The pet this was matched to";
    pair.append(icon);
  }

  const main = el("div", "shot-main");
  const title = el("div", "shot-title");
  const ignored = verdict.status === "ignored";
  title.append(el("span", "shot-name", ignored ? card.guess.name.replace(/ \(ignored\)$/, "") : card.guess.name));
  if (!ignored) title.append(el("span", `shot-variant v-${card.guess.variant}`, variantLabel(card.guess.variant)));
  main.append(title);
  // Pets the tracker has no box for are shown so a wrong match is still visible,
  // but they never reach the list.
  if (verdict.status !== "ok") {
    row.classList.add("is-left-out");
    main.append(el("span", "shot-left-out", "Not in the index, so it is not in the list."));
  }
  if (card.guess.p < SURE) main.append(el("span", "shot-unsure", "Not sure - compare the two pictures"));

  const change = el("button", "linkish shot-change-button");
  change.type = "button";
  change.textContent = card.open ? "Done" : "Change";
  change.setAttribute("aria-expanded", String(card.open));
  change.addEventListener("click", (event) => {
    event.stopPropagation(); // the card is rebuilt below, so the dialog could not tell it was inside
    const opening = !card.open;
    // One picker at a time, and it floats over the grid so nothing below it moves.
    for (const other of cards) other.open = false;
    card.open = opening;
    const box = scroller();
    const at = box.scrollTop;
    renderCards();
    box.scrollTop = at;
    if (opening) showPicker(card);
  });
  main.append(change);
  if (card.open) {
    row.classList.add("is-open");
    row.append(renderChange(card));
  }

  // Ticked tiles are in the list. A pet that is not in the index cannot be.
  const pick = el("input", "shot-check");
  pick.type = "checkbox";
  pick.checked = card.checked && verdict.status === "ok";
  pick.disabled = verdict.status !== "ok";
  pick.setAttribute("aria-label", `Include ${card.guess.name} in the list`);
  pick.addEventListener("change", () => {
    card.checked = pick.checked;
    renderList();
    syncBox(card);
  });
  row.addEventListener("mouseenter", () => highlightBox(card, true));
  row.addEventListener("mouseleave", () => highlightBox(card, false));
  row.addEventListener("focusin", () => highlightBox(card, true));
  row.addEventListener("focusout", () => highlightBox(card, false));

  row.append(pick, pair, main);
  return row;
}

/** Other likely pets for this tile, plus a name search for when it is not among them. */
function renderChange(card) {
  const panel = el("div", "shot-change");

  const alternatives = el("div", "shot-alts");
  const options = card.tile.guesses.filter((option) => !option.key.startsWith("ignored:"));
  for (const option of options.slice(0, MAX_ALTERNATIVES)) alternatives.append(optionButton(card, option));
  panel.append(alternatives);

  const search = el("input", "shot-search");
  search.type = "search";
  search.placeholder = "Or search by name";
  search.setAttribute("aria-label", "Search for the right pet");
  search.autocomplete = "off";
  search.spellcheck = false;
  const results = el("div", "shot-alts");
  search.addEventListener("input", () => {
    const query = search.value.trim().toLowerCase();
    results.replaceChildren();
    if (query.length < 2) return;
    const matches = models.pets
      .filter((pet) => !pet.key.startsWith("ignored:") && pet.name.toLowerCase().includes(query))
      .slice(0, MAX_SEARCH_RESULTS);
    for (const pet of matches) results.append(optionButton(card, { ...pet, p: 1 }));
    if (!matches.length) results.append(el("span", "text-muted text-[13px]", "No pet by that name."));
  });
  panel.append(search, results);
  return panel;
}

/** What scrolls the matches: the left pane when it has its own scroll, else the dialog. */
function scroller() {
  return getComputedStyle(ui.left).overflowY === "auto" ? ui.left : ui.dialog;
}

/** Keeps the floating picker inside the dialog, and in view. */
function showPicker(card) {
  const row = [...ui.list.children].find((r) => r.classList.contains("is-open"));
  const panel = row?.querySelector(".shot-change");
  if (!panel) return;
  // Never scroll the page for it: open sideways or upward where the room is instead.
  const dialog = scroller().getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  if (dialog.right - box.right < 12) panel.classList.add("to-left");
  const cardBox = row.getBoundingClientRect();
  if (box.bottom > dialog.bottom - 8 && cardBox.top - dialog.top > box.height + 12) panel.classList.add("to-top");
  panel.querySelector("input")?.focus({ preventScroll: true });
}

function closePicker() {
  if (!cards.some((c) => c.open)) return;
  for (const c of cards) c.open = false;
  const box = scroller();
  const at = box.scrollTop;
  renderCards();
  box.scrollTop = at;
}

function optionButton(card, option) {
  const button = el("button", "shot-alt");
  button.type = "button";
  if (option.icon) {
    const icon = el("img");
    icon.src = option.icon;
    icon.alt = "";
    icon.loading = "lazy";
    button.append(icon);
  }
  button.append(el("span", null, option.name), el("span", `shot-variant v-${option.variant}`, variantLabel(option.variant)));
  button.addEventListener("click", () => {
    card.guess = option;
    card.checked = resolve(option).status === "ok";
    card.open = false;
    render();
  });
  return button;
}

/* ------------------------------------------------------------------ */
/* mounting                                                            */
/* ------------------------------------------------------------------ */

/** Show Export pets' current list options. */
function syncListStyle() {
  const style = getListStyle();
  ui.category.checked = style.showCategory;
  ui.abbreviate.checked = style.abbreviate;
  ui.separator.setOptions(SEPARATORS.map((o) => ({ value: o.id, label: o.label })), style.separator);
}

export function openScreenshotImport() {
  if (!ui) ui = buildDialog();
  syncListStyle();
  reset();
  showDialog(ui.dialog);
}

/** @param {{getIndex: Function}} options `getIndex` returns the loaded pet index. */
export function mountScreenshotModal(options = {}) {
  if (!mountTrigger("data-open-screenshot", OPEN_PARAM, openScreenshotImport)) return;
  host = options;
}
