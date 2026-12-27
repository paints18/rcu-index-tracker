/**
 * Turn a screenshot of the in-game pet inventory into a list of pet names.
 *
 * Pick, drop or paste one or more screenshots. A model in this browser finds each
 * pet tile and guesses its pet and variant (see screenshot-model.js). The guesses
 * become a list in the same format as Export pet list, ready to copy or download.
 * The matches are grouped by pet, one row each, with a chip per variant read that
 * puts it in the list or takes it out. Opening a row shows its tiles, each beside
 * the icon it was matched to, so a wrong match is easy to spot and change.
 * Nothing is uploaded: this never touches a profile.
 *
 * The model files are large, so they are fetched on the first screenshot, not
 * when the dialog opens. Built on first open; `index.html?screenshot` opens it.
 */

import { t } from "./i18n.js";
import { createDialog, showDialog, mountTrigger } from "./modal.js";
import { el } from "./prose-dialog.js";
import { buildExport } from "./export-format.js";
import { getListStyle, setListStyle, LIST_STYLE_TOGGLES } from "./export-modal.js";
import { icon, iconLabel } from "./icons.js";

const OPEN_PARAM = "screenshot";

/**
 * A guess below this is marked "Not sure" so it gets a look. 0.8 rather than
 * 0.6: a tile cut off at the panel's edge can read 0.7 as the wrong pet, while
 * on clean screenshots only about 1 tile in 90 falls between the two.
 */
const SURE = 0.8;
const BATCH = 30; // picker rows built at a time, more as it is scrolled
const MAX_FILES = 12;
const MIN_PICKER = 220; // px: the search box and a few matches

const TIPS = [
  t("Take a screenshot of the inventory with the pets visible. A photo of a screen is harder to read than a screenshot."),
  t("Leave some space around the outer pets. A pet cut off at the edge of the image can be missed."),
  t("Keep each whole pet visible, picture and percentage."),
  t("Use sharp, full-size images. Small or blurry images are more likely to be misread."),
];

/** Options from mountScreenshotModal(): `getIndex` returns the loaded pet index, `getProgress` the active profile's progress, `hasProfile` whether there is one. */
let host = {};
let ui = null;
let model = null; // the loaded screenshot-model.js module
let models = null; // what loadModels() resolved to, for the pet list
let cards = [];
let shots = []; // the uploaded screenshots, for the preview
let nextId = 0;
let busy = false;
let filter = "all"; // "all", or "check" for the matches that need a look
// Pets whose tiles are shown. A pet with a tile to check is open until it is
// closed by hand, so those are kept apart.
let openPets = new Set();
let closedPets = new Set();
// The order the pets are shown in, by slug. Set when screenshots are added or
// removed (pets to check first); a fixed tile does not move anything, and the
// pet it was changed to goes right after the one it came from.
let groupOrder = [];
let resort = true;
// "close" or "restart" while the note asking to confirm it is showing.
let confirming = null;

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

/** Whether the browser can read the clipboard, for the Paste from clipboard box. */
const CAN_PASTE = Boolean(navigator.clipboard?.read);

/**
 * The drop box's text: full at first, one short line once there is something to
 * work on. Without the Paste from clipboard box, it says about Ctrl+V itself.
 */
function dropContent(compact) {
  const line = compact ? t("**Add more screenshots** or drag & drop") : t("**Choose screenshots** or drag & drop");
  // The parts between ** are the bold ones.
  const text = line.split("**").map((part, i) => (i % 2 ? el("strong", null, part) : part));
  if (!CAN_PASTE) {
    const [before, after] = t("You can also paste with {{keys}}.", { keys: "\u0001" }).split("\u0001");
    text.push(". ", before, el("kbd", null, "Ctrl+V"), after);
  }
  return text;
}

/** An icon for the top of a box; the CSS hides it once the box is one line. */
function boxIcon(name) {
  const svg = icon(name, 24);
  svg.classList.add("shot-drop-icon");
  return svg;
}

function buildDialog() {
  const dialog = createDialog(t("Scan screenshot"), "shot-dialog is-empty");
  // Start over sits up here, away from Copy and Download: it clears everything.
  const head = el("div", "shot-head");
  const clear = el("button", "btn btn-sm btn-quiet");
  clear.type = "button";
  iconLabel(clear, "start-over", t("Start over"));
  clear.hidden = true;
  head.append(el("h2", null, t("Scan screenshot")), clear);
  dialog.append(head);
  dialog.append(
    el(
      "p",
      "text-muted text-[13px]",
      t("Get a list of pet names from screenshots of your pet inventory. Screenshots stay in this browser and are never uploaded."),
    ),
  );

  // Asks before closing or starting over would throw away tiles changed by hand.
  // A note in the dialog rather than a second dialog on top of this one.
  const confirmBar = el("div", "shot-confirm");
  confirmBar.setAttribute("role", "alert");
  confirmBar.hidden = true;
  const confirmText = el("p", "shot-confirm-text");
  const keep = el("button", "btn btn-sm", t("Keep editing"));
  keep.type = "button";
  const discard = el("button", "btn btn-sm btn-danger");
  discard.type = "button";
  const confirmButtons = el("span", "shot-confirm-buttons");
  confirmButtons.append(keep, discard);
  confirmBar.append(confirmText, confirmButtons);
  dialog.append(confirmBar);

  const drop = el("label", "shot-drop");
  const input = el("input");
  input.type = "file";
  input.accept = "image/*";
  input.multiple = true;
  input.className = "sr-only";
  const dropText = el("span", "shot-drop-text");
  dropText.append(...dropContent(false));
  drop.append(input, boxIcon("upload"), dropText);

  // The same as Ctrl+V, for a click or a tap. Not there where the browser cannot
  // read the clipboard.
  const paste = el("button", "shot-drop shot-paste");
  paste.type = "button";
  paste.append(
    boxIcon("clipboard-paste"),
    el("span", "shot-drop-text", null),
  );
  paste.lastChild.append(el("strong", null, t("Paste from clipboard")), " ", el("kbd", null, "Ctrl+V"));
  paste.hidden = !CAN_PASTE;

  // Choose or drop on the left, paste on the right.
  const drops = el("div", "shot-drops");
  drops.append(drop, paste);

  // Open until a screenshot is added, then out of the way.
  const tips = el("details", "shot-tips");
  tips.open = true;
  tips.append(el("summary", null, t("Tips for best results")));
  const tipList = el("ul");
  for (const tip of TIPS) tipList.append(el("li", null, tip));
  tips.append(tipList);

  const status = el("p", "shot-status text-[13px]");
  status.setAttribute("role", "status");

  // The list built from the matches. It sits beside them, so it stays in view while they scroll.
  const result = el("div", "shot-result");
  const resultTitle = el("h3", "section-title", t("Your list"));
  const resultCount = el("span", "shot-count");
  resultTitle.append(resultCount);
  // What the list shows besides the names: the same toggles as Export pet list, and
  // linked to them, so a choice made in either shows in the other.
  const showRow = el("div", "shot-show");
  showRow.append(el("span", "text-muted text-[13px] mr-1", t("Show")));
  const shows = new Map();
  for (const { key, label } of LIST_STYLE_TOGGLES) {
    const pill = el("label", "toggle-pill");
    const box = el("input");
    box.type = "checkbox";
    box.addEventListener("change", () => {
      setListStyle(key, box.checked);
      renderList();
    });
    pill.append(box, document.createTextNode(label));
    shows.set(key, box);
    showRow.append(pill);
  }
  const textarea = document.createElement("textarea");
  textarea.rows = 10;
  textarea.spellcheck = false;
  textarea.setAttribute("aria-label", t("Pet list (editable)"));
  result.append(resultTitle, showRow, textarea);

  // Copy and Download, right under the list. On a narrow screen they stay
  // stuck to the bottom of the dialog while everything above scrolls.
  const actions = el("div", "shot-actions");
  const copy = el("button", "btn btn-primary");
  copy.type = "button";
  const copyLabel = iconLabel(copy, "copy", t("Copy to clipboard"));
  const download = el("button", "btn");
  download.type = "button";
  iconLabel(download, "download", t("Download"));
  const footCount = el("span", "shot-foot-count text-[13px]");
  actions.append(copy, download, footCount);

  // "Matches" with the tile counts across from it, then the filter and
  // select all / none. They stay put; the matches scroll under them.
  const matchesHead = el("div", "shot-matches-head");
  const matchesTitle = el("h3", "section-title shot-matches-title", t("Matches"));
  const summary = el("p", "shot-summary text-[13px]");
  matchesHead.append(matchesTitle, summary);
  const toolbar = el("div", "shot-toolbar");
  const filterAll = el("button", "shot-filter", t("All", { context: "matches" }));
  const filterCheck = el("button", "shot-filter");
  for (const button of [filterAll, filterCheck]) button.type = "button";
  const selectAll = el("button", "btn btn-sm btn-quiet", t("Select all"));
  const selectNone = el("button", "btn btn-sm btn-quiet", t("Select none"));
  // Only the pets in the screenshots that are not yet marked in the tracker. A
  // solid color of its own so it stands apart from the plain select buttons.
  const selectMissing = el("button", "btn btn-sm shot-select-missing");
  selectMissing.title = t("Select only the pets you have not indexed yet");
  for (const button of [selectAll, selectNone, selectMissing]) button.type = "button";
  const selects = el("span", "shot-selects");
  selects.append(selectMissing, selectAll, selectNone);
  toolbar.append(filterAll, filterCheck, selects);

  const list = el("div", "shot-list");
  // Pets the tracker has no box for; shown so a wrong match is still visible.
  const leftOut = el("details", "shot-leftout");
  leftOut.hidden = true;
  const leftOutTitle = el("summary");
  const leftOutNote = el("p", "text-muted text-[13px]", t("These pets are not in the index, so they are not added to the list."));
  const leftOutList = el("div", "shot-list");
  leftOut.append(leftOutTitle, leftOutNote, leftOutList);

  const matchesScroll = el("div", "shot-matches-scroll");
  matchesScroll.append(list, leftOut);
  const matches = el("section", "shot-matches");
  matches.setAttribute("aria-label", t("Matches"));
  matches.append(matchesHead, toolbar, matchesScroll);

  // What was uploaded, with the tiles that were found outlined. In view beside
  // the matches, so hovering a match shows where its tile is.
  const previews = el("div", "shot-previews");
  const previewsBox = el("details", "shot-previews-box");
  previewsBox.open = true;
  const previewsTitle = el("summary");
  previewsBox.append(previewsTitle, previews);
  previewsBox.hidden = true;

  // Screenshots | matches | list. Before anything is read, only the first.
  const layout = el("div", "shot-layout");
  const source = el("div", "shot-source");
  source.append(drops, tips, status, previewsBox);
  const right = el("div", "shot-right");
  right.append(result, actions);
  layout.append(source, matches, right);
  dialog.append(layout);

  dialog.addEventListener("click", (event) => {
    if (!event.target.closest(".shot-tile.is-open")) closePicker();
  });
  // The list box grows with the list; a narrower dialog wraps lines differently.
  textarea.addEventListener("input", fitList);
  window.addEventListener("resize", () => {
    if (dialog.open) fitList();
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

  filterAll.addEventListener("click", () => setFilter("all"));
  filterCheck.addEventListener("click", () => setFilter("check"));
  selectAll.addEventListener("click", () => selectEvery(true));
  selectNone.addEventListener("click", () => selectEvery(false));
  selectMissing.addEventListener("click", selectMissingPets);
  paste.addEventListener("click", pasteFromClipboard);
  copy.addEventListener("click", copyList);
  download.addEventListener("click", downloadList);

  // Closing and Start over clear everything. Screenshots take seconds to read
  // again, so that alone needs no asking; tiles fixed by hand do. Every way out
  // (the x, Escape, a click outside) asks once; doing it again goes ahead.
  clear.addEventListener("click", () => {
    if (!holdFor("restart")) reset();
  });
  dialog.querySelector(".dialog-x")?.addEventListener("click", (event) => {
    if (holdFor("close")) event.preventDefault();
  });
  dialog.addEventListener("cancel", (event) => {
    if (holdFor("close")) event.preventDefault();
  });
  keep.addEventListener("click", hideConfirm);
  discard.addEventListener("click", () => {
    const action = confirming;
    hideConfirm();
    if (action === "close") dialog.close();
    else reset();
  });
  dialog.addEventListener("close", reset);

  return {
    dialog, layout, source, drop, paste, dropText, tips, status, previews, previewsBox, previewsTitle, result, resultCount,
    shows, textarea, copy, copyLabel, download, footCount, clear, matches, matchesScroll, summary, filterAll,
    filterCheck, selectMissing, list, leftOut, leftOutTitle, leftOutList, confirmBar, confirmText, keep, discard,
  };
}

function setStatus(text, kind = "") {
  ui.status.textContent = text;
  ui.status.dataset.kind = kind;
}

/* ------------------------------------------------------------------ */
/* asking before throwing fixes away                                   */
/* ------------------------------------------------------------------ */

/** Tiles changed by hand to another pet. A tile only confirmed as right is not counted: that is one click to redo. */
function fixedCount() {
  return cards.filter(isEdited).length;
}

/**
 * True when `action` has to wait: there are fixes to lose and this is the first
 * try. The note then asks; a second try (or its button) goes ahead.
 */
function holdFor(action) {
  const fixes = fixedCount();
  if (!fixes || confirming === action) {
    hideConfirm();
    return false;
  }
  confirming = action;
  ui.confirmText.textContent =
    action === "close"
      ? t("Closing clears the screenshots and the {{count}} matches you fixed.", { count: fixes })
      : t("Starting over clears the screenshots and the {{count}} matches you fixed.", { count: fixes });
  ui.discard.textContent = action === "close" ? t("Close anyway") : t("Start over");
  ui.confirmBar.hidden = false;
  ui.keep.focus({ preventScroll: true });
  return true;
}

function hideConfirm() {
  confirming = null;
  if (ui) ui.confirmBar.hidden = true;
}

function reset() {
  hideConfirm();
  cards = [];
  filter = "all";
  openPets = new Set();
  closedPets = new Set();
  groupOrder = [];
  resort = true;
  ui.tips.open = true;
  ui.previewsBox.open = true;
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
    setStatus(t("That is not an image. Use a PNG, JPEG or WebP screenshot."), "error");
    return;
  }

  busy = true;
  ui.drop.classList.add("is-busy");
  ui.paste.disabled = true;
  try {
    if (!model) {
      setStatus(t("Loading the screenshot scanner (about 24 MB the first time)…"));
      try {
        model = await import("./screenshot-model.js");
        models = await model.loadModels();
      } catch (error) {
        console.warn("Screenshot reader failed to load:", error);
        model = null;
        models = null;
        setStatus(t("Could not load the screenshot scanner. Check your connection and try again."), "error");
        return;
      }
    }
    const used = images.slice(0, MAX_FILES);
    let found = 0;
    // A file the browser cannot decode is reported by name; the others are still read.
    const unreadable = [];
    for (let i = 0; i < used.length; i += 1) {
      const name = used[i].name || t("screenshot {{number}}", { number: i + 1 });
      setStatus(t("Reading screenshot {{number}} of {{total}}…", { number: i + 1, total: used.length }));
      // Let the status paint: reading blocks the page for a second or two.
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      let read;
      try {
        read = await model.readScreenshot(used[i]);
      } catch (error) {
        console.warn(`Could not read ${name}:`, error);
        unreadable.push(name);
        continue;
      }
      const { tiles, width, height } = read;
      found += tiles.length;
      const shot = { url: URL.createObjectURL(used[i]), name, width, height, boxes: new Map() };
      shots.push(shot);
      for (const tile of tiles) cards.push(newCard(tile, shot));
      resort = true;
      renderPreviews();
      render();
    }
    const skipped = images.length - used.length;
    if (found) ui.tips.open = false;
    if (unreadable.length) {
      setStatus(t("Could not read {{names}}. Use a PNG, JPEG or WebP screenshot.", { names: unreadable.join(", ") }), "error");
    } else {
      setStatus(
        found
          ? skipped ? t("Only the first {{max}} screenshots were read.", { max: MAX_FILES }) : ""
          : t("No pets found. Use a screenshot of the pet inventory with the pets in view."),
        found ? "" : "error",
      );
    }
  } finally {
    busy = false;
    ui.drop.classList.remove("is-busy");
    ui.paste.disabled = false;
  }
}

/** Reads the images on the clipboard, the same as pasting with Ctrl+V. */
async function pasteFromClipboard() {
  if (busy) return;
  let items;
  try {
    items = await navigator.clipboard.read();
  } catch (error) {
    console.warn("Could not read the clipboard:", error);
    setStatus(t("Could not read the clipboard. Allow clipboard access and try again."), "error");
    return;
  }
  const files = [];
  for (const item of items) {
    const type = item.types.find((mime) => mime.startsWith("image/"));
    if (!type) continue;
    const blob = await item.getType(type);
    const extension = type.slice("image/".length).replace("jpeg", "jpg");
    const name = files.length ? t("Pasted screenshot {{number}}", { number: files.length + 1 }) : t("Pasted screenshot");
    files.push(new File([blob], `${name}.${extension}`, { type }));
  }
  if (!files.length) {
    setStatus(t("No image in the clipboard. Copy a screenshot first."), "error");
    return;
  }
  handleFiles(files);
}

/** A tile starts checked, so it is in the list, when its pet can be in the list. */
function newCard(tile, shot) {
  const guess = tile.guesses[0];
  // `original` is what the reader said, for Undo after a fix.
  return { id: nextId++, tile, shot, guess, original: guess, open: false, confirmed: false, checked: resolve(guess).status === "ok" };
}

/* ------------------------------------------------------------------ */
/* the list                                                            */
/* ------------------------------------------------------------------ */

/** The text, built by the same code as Export pet list so the two read alike. */
function listText() {
  const index = host.getIndex?.();
  if (!index) return { text: "", pets: 0 };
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
    showSource: style.showSource,
    showRarity: style.showRarity,
    sheetLayout: "single",
    separator: style.separator,
    abbreviate: style.abbreviate,
  };
  const { text, pets } = buildExport({ index, progress, prefs, pagePets: null });
  return { text, pets: pets ?? 0 };
}

function render() {
  renderList();
  renderCards();
  for (const card of cards) syncBox(card);
}

function renderList() {
  const { text, pets } = listText();
  ui.textarea.value = text;
  ui.copy.disabled = !text;
  ui.download.disabled = !text;
  const count = pets ? t("{{count}} pets", { count: pets }) : "";
  ui.resultCount.textContent = count;
  ui.footCount.textContent = count;
  ui.clear.hidden = !shots.length && !cards.length;
  // Nothing read yet: only the drop zone and tips, in a smaller dialog.
  ui.dialog.classList.toggle("is-empty", !shots.length && !cards.length);
  fitList();
  renderSummary();
}

/** The list box is as tall as the list, up to the room there is; empty, it keeps a few lines. */
function fitList() {
  const area = ui.textarea;
  area.style.height = "auto";
  const border = area.offsetHeight - area.clientHeight;
  area.style.height = `${area.scrollHeight + border}px`;
}

/** A card the reader is not sure about and nobody has confirmed. */
function isUnsure(card) {
  return !card.confirmed && card.guess.p < SURE && resolve(card.guess).status === "ok";
}

/** How many were found, how many are out, how many need a look. */
function renderSummary() {
  const leftOut = cards.filter((c) => resolve(c.guess).status !== "ok").length;
  const check = cards.filter(isUnsure).length;
  const parts = [t("{{count}} found", { count: cards.length })];
  if (leftOut) parts.push(t("{{count}} not in the index", { count: leftOut }));
  if (check) parts.push(t("{{count}} to check", { count: check }));
  ui.summary.textContent = parts.join(" · ");
  ui.filterCheck.textContent = t("Needs checking ({{total}})", { total: check });
  // Nothing to check: the filter would show an empty list, so it is off.
  ui.filterCheck.disabled = check === 0;
  if (!check && filter === "check") filter = "all";
  const fresh = missingPets().size;
  ui.selectMissing.textContent = t("Select missing ({{total}})", { total: fresh });
  ui.selectMissing.disabled = fresh === 0;
  // Without a profile nothing is marked as indexed, so every pet would count as missing.
  ui.selectMissing.hidden = !host.hasProfile?.();
}

/**
 * The pet and variant pairs read from the screenshots that the active profile
 * has not marked as indexed, as "slug|variant". A pair counts once however many
 * tiles show it.
 */
function missingPets() {
  const progress = host.getProgress?.() ?? {};
  const found = new Set();
  for (const card of cards) {
    const verdict = resolve(card.guess);
    if (verdict.status !== "ok") continue;
    if ((progress[verdict.slug] ?? []).includes(verdict.variant)) continue;
    found.add(`${verdict.slug}|${verdict.variant}`);
  }
  return found;
}

/** Only the tiles whose pet and variant are not marked as indexed in the tracker. */
function selectMissingPets() {
  const fresh = missingPets();
  for (const card of cards) {
    const verdict = resolve(card.guess);
    card.checked = verdict.status === "ok" && fresh.has(`${verdict.slug}|${verdict.variant}`);
  }
  render();
}

function setFilter(next) {
  filter = next;
  // Asking for what needs checking shows it, pets closed by hand included.
  if (next === "check") closedPets.clear();
  keepScroll(renderCards);
}

function selectEvery(on) {
  for (const card of cards) card.checked = on && resolve(card.guess).status === "ok";
  render();
}

async function copyList() {
  const text = ui.textarea.value;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    ui.copyLabel.textContent = t("Copied");
  } catch {
    // The Clipboard API needs a secure context; selecting the text is the fallback.
    ui.textarea.select();
    ui.copyLabel.textContent = t("Press Ctrl+C");
  }
  setTimeout(() => {
    ui.copyLabel.textContent = t("Copy to clipboard");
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
  ui.previewsBox.hidden = shots.length === 0;
  ui.previewsTitle.textContent = t("{{count}} screenshots", { count: shots.length });
  ui.drop.classList.toggle("is-compact", shots.length > 0);
  ui.paste.classList.toggle("is-compact", shots.length > 0);
  ui.dropText.replaceChildren(...dropContent(shots.length > 0));
  ui.previews.replaceChildren(
    ...shots.map((shot) => {
      const frame = el("figure", "shot-preview");
      const image = el("img");
      image.src = shot.url;
      image.alt = t("Uploaded screenshot {{name}}", { name: shot.name });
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
      drop.title = t("Remove this screenshot and its matches");
      drop.setAttribute("aria-label", t("Remove screenshot {{name}}", { name: shot.name }));
      drop.addEventListener("click", () => removeShot(shot));
      picture.append(drop);
      const found = cards.filter((c) => c.shot === shot).length;
      frame.append(picture, el("figcaption", null, `${shot.name} - ${t("{{count}} found", { count: found })}`));
      return frame;
    }),
  );
}

/** Take one screenshot out, with the tiles read from it; the others stay. */
function removeShot(shot) {
  cards = cards.filter((card) => card.shot !== shot);
  shots = shots.filter((other) => other !== shot);
  URL.revokeObjectURL(shot.url);
  resort = true;
  renderPreviews();
  render();
  setStatus("");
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

const toggleLabel = ({ name }, open) =>
  open ? t("Hide the matches read as {{name}}", { name }) : t("Show the matches read as {{name}}", { name });

/** The pets in the list, one entry per pet, with the tiles read as it. */
function petGroups(list) {
  const groups = new Map();
  for (const card of list) {
    const { slug } = resolve(card.guess);
    let group = groups.get(slug);
    if (!group) groups.set(slug, (group = { slug, name: card.guess.name, cards: [] }));
    group.cards.push(card);
  }
  return [...groups.values()];
}

function isPetOpen(group) {
  if (group.cards.some((c) => c.open)) return true;
  if (closedPets.has(group.slug)) return false;
  return openPets.has(group.slug) || filter === "check" || group.cards.some(isUnsure);
}

function togglePet(group) {
  const open = isPetOpen(group);
  if (open) {
    openPets.delete(group.slug);
    closedPets.add(group.slug);
  } else {
    closedPets.delete(group.slug);
    openPets.add(group.slug);
  }
  keepScroll(renderCards);
}

/** Re-render without the matches jumping. */
function keepScroll(fn) {
  const box = scroller();
  const at = box.scrollTop;
  fn();
  box.scrollTop = at;
}

function renderCards() {
  const inIndex = cards.filter((c) => resolve(c.guess).status === "ok");
  const notIn = cards.filter((c) => resolve(c.guess).status !== "ok");
  // Pets with a tile to check come first; otherwise the order they were read in.
  // That order is only worked out again when screenshots come or go, so fixing a
  // tile never moves a pet out from under the pointer.
  const groups = petGroups(inIndex);
  if (resort) {
    const pending = (group) => (group.cards.some(isUnsure) ? 0 : 1);
    groupOrder = [...groups].sort((a, b) => pending(a) - pending(b)).map((g) => g.slug);
    resort = false;
  }
  for (const group of groups) if (!groupOrder.includes(group.slug)) groupOrder.push(group.slug);
  const bySlug = new Map(groups.map((g) => [g.slug, g]));
  const shown = groupOrder.map((slug) => bySlug.get(slug)).filter(Boolean);
  const visible = filter === "check" ? shown.filter((g) => g.cards.some(isUnsure)) : shown;

  ui.list.replaceChildren(...visible.map(renderPet));
  ui.leftOut.hidden = notIn.length === 0;
  ui.leftOutTitle.textContent = t("Not in the index ({{total}})", { total: notIn.length });
  ui.leftOutList.replaceChildren(...leftOutGroups(notIn).map(renderLeftOutPet));

  ui.filterAll.classList.toggle("is-active", filter === "all");
  ui.filterCheck.classList.toggle("is-active", filter === "check");
  ui.filterAll.setAttribute("aria-pressed", String(filter === "all"));
  ui.filterCheck.setAttribute("aria-pressed", String(filter === "check"));
  renderSummary();
}

/**
 * One row per pet: its picture and name, a chip per variant read (with how many
 * tiles), and its tiles underneath when opened. A chip puts that variant in the
 * list or takes it out.
 */
function renderPet(group) {
  const index = host.getIndex?.();
  const order = index?.variants.map((v) => v.id) ?? [];
  const byVariant = new Map();
  for (const card of group.cards) {
    const { variant } = resolve(card.guess);
    if (!byVariant.has(variant)) byVariant.set(variant, []);
    byVariant.get(variant).push(card);
  }
  const variants = [...byVariant.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const open = isPetOpen(group);
  const unsure = group.cards.filter(isUnsure).length;

  const row = el("div", "shot-pet");
  row.dataset.pet = group.slug;
  if (unsure) row.classList.add("is-unsure");
  if (open) row.classList.add("is-open");
  // Nothing of this pet in the list: dimmed, so the pets that are in stand out.
  if (!group.cards.some((c) => c.checked)) row.classList.add("is-off");

  const first = byVariant.get(variants[0])[0];
  const picture = el("img", "shot-pet-icon");
  picture.alt = "";
  if (first.guess.icon) picture.src = first.guess.icon;

  const main = el("div", "shot-pet-main");
  const title = el("div", "shot-pet-title");
  title.append(el("span", "shot-name", group.name));
  // A count only when there is more than one tile to count.
  if (group.cards.length > 1) title.append(el("span", "shot-pet-count", t("{{count}} found", { count: group.cards.length })));
  // Open, the tiles' own check and Change buttons already say which need a
  // look; closed, the count says so.
  if (unsure && !open) title.append(el("span", "shot-unsure", t("{{count}} not sure", { count: unsure })));
  const edited = group.cards.filter(isEdited).length;
  if (edited) title.append(el("span", "shot-edited", t("{{count}} fixed", { count: edited })));
  const chips = el("div", "shot-chips");
  for (const variant of variants) {
    const tiles = byVariant.get(variant);
    const on = tiles.some((c) => c.checked);
    const chip = el("button", `shot-chip v-${variant}`);
    chip.type = "button";
    chip.setAttribute("aria-pressed", String(on));
    chip.title = on ? t("In the list. Click to leave it out.") : t("Left out. Click to add it to the list.");
    // A check on a variant that is in the list, so the pill reads as a toggle.
    if (on) chip.append(icon("check", 12));
    chip.append(el("span", null, variantLabel(variant)));
    if (tiles.length > 1) chip.append(el("span", "shot-chip-count", String(tiles.length)));
    chip.addEventListener("click", () => {
      for (const card of tiles) card.checked = !on;
      renderList();
      for (const card of tiles) syncBox(card);
      keepScroll(renderCards);
    });
    chips.append(chip);
  }
  main.append(title, chips);

  const toggle = el("button", "shot-pet-toggle");
  toggle.type = "button";
  toggle.append(icon("chevron-down", 18));
  toggle.setAttribute("aria-expanded", String(open));
  toggle.setAttribute("aria-label", toggleLabel(group, open));
  toggle.addEventListener("click", () => togglePet(group));

  const top = el("div", "shot-pet-top");
  top.append(picture, main, toggle);
  // The whole row opens and closes, not only the arrow; the chips keep their own click.
  top.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;
    togglePet(group);
  });
  row.append(top);

  if (open) {
    const tiles = el("div", "shot-tiles");
    const sorted = [...group.cards].sort((a, b) => (isUnsure(b) ? 1 : 0) - (isUnsure(a) ? 1 : 0));
    tiles.append(...sorted.map((card) => renderTile(card)));
    row.append(tiles);
  }
  for (const [type, on] of [["mouseenter", true], ["mouseleave", false]]) {
    top.addEventListener(type, () => group.cards.forEach((card) => highlightBox(card, on)));
  }
  return row;
}

/**
 * The pets not in the index, one entry per pet like the list above. Keyed apart
 * from the list's slugs so opening one never opens a pet in the list.
 */
function leftOutGroups(list) {
  const groups = new Map();
  for (const card of list) {
    const slug = card.guess.key.replace(/^ignored:/, "").split("|")[0];
    const key = `left:${slug}`;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { slug: key, name: card.guess.name.replace(/ \(ignored\)$/, ""), cards: [] }));
    group.cards.push(card);
  }
  return [...groups.values()];
}

/**
 * A pet not in the index: its first tile's crop (these pets have no picture of
 * their own), its name and tile count, and its tiles underneath when opened.
 */
function renderLeftOutPet(group) {
  const open = isPetOpen(group);
  const unsure = group.cards.filter(isUnsure).length;
  const row = el("div", "shot-pet is-left-out");
  if (unsure) row.classList.add("is-unsure");
  if (open) row.classList.add("is-open");

  const source = group.cards[0].tile.crop;
  const picture = el("canvas", "shot-pet-icon");
  picture.width = source.width;
  picture.height = source.height;
  picture.getContext("2d").drawImage(source, 0, 0);
  picture.setAttribute("aria-hidden", "true");

  const main = el("div", "shot-pet-main");
  const title = el("div", "shot-pet-title");
  title.append(el("span", "shot-name", group.name));
  if (group.cards.length > 1) title.append(el("span", "shot-pet-count", t("{{count}} found", { count: group.cards.length })));
  if (unsure && !open) title.append(el("span", "shot-unsure", t("{{count}} not sure", { count: unsure })));
  const edited = group.cards.filter(isEdited).length;
  if (edited) title.append(el("span", "shot-edited", t("{{count}} fixed", { count: edited })));
  main.append(title);

  const toggle = el("button", "shot-pet-toggle");
  toggle.type = "button";
  toggle.append(icon("chevron-down", 18));
  toggle.setAttribute("aria-expanded", String(open));
  toggle.setAttribute("aria-label", toggleLabel(group, open));
  toggle.addEventListener("click", () => togglePet(group));

  const top = el("div", "shot-pet-top");
  top.append(picture, main, toggle);
  top.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;
    togglePet(group);
  });
  row.append(top);

  if (open) {
    const tiles = el("div", "shot-tiles");
    const sorted = [...group.cards].sort((a, b) => (isUnsure(b) ? 1 : 0) - (isUnsure(a) ? 1 : 0));
    tiles.append(...sorted.map((card) => renderTile(card)));
    row.append(tiles);
  }
  for (const [type, on] of [["mouseenter", true], ["mouseleave", false]]) {
    top.addEventListener(type, () => group.cards.forEach((card) => highlightBox(card, on)));
  }
  return row;
}

/** "Igor Turkey (Toxic)", or the bare name for a pet the tracker leaves out. */
function describe(guess) {
  if (guess.key.startsWith("ignored:")) return guess.name.replace(/ \(ignored\)$/, "");
  return guess.variant ? `${guess.name} (${variantLabel(guess.variant)})` : guess.name;
}

/** A tile changed by hand to something other than what the reader said. */
function isEdited(card) {
  return card.confirmed && card.guess.key !== card.original.key;
}

/**
 * One tile: the crop from the screenshot, an arrow, and the picture it was
 * matched to. Clicking it opens the picker; a tile the reader is not sure about
 * also shows a Change button, so it stands out. A tile not in the index shows
 * only its crop: it has no picture to match against, and its pet's row names it.
 */
function renderTile(card) {
  const verdict = resolve(card.guess);
  const row = el("div", "shot-tile");
  row.dataset.card = String(card.id);
  const unsure = isUnsure(card);
  if (unsure) row.classList.add("is-unsure");
  if (verdict.status !== "ok") row.classList.add("is-left-out");
  if (verdict.status === "ok" && !card.checked) row.classList.add("is-off");

  const hit = el("button", "shot-tile-hit");
  hit.type = "button";
  hit.setAttribute("aria-expanded", String(card.open));
  const ignored = verdict.status === "ignored";
  const name = ignored ? card.guess.name.replace(/ \(ignored\)$/, "") : card.guess.name;
  const variant = card.guess.variant && !ignored ? variantLabel(card.guess.variant) : "";
  hit.setAttribute("aria-label", t("Change this match: {{name}}", { name: `${name}${variant ? `, ${variant}` : ""}` }));

  const crop = card.tile.crop;
  crop.className = "shot-crop";
  crop.setAttribute("aria-hidden", "true");
  const pair = el("span", "shot-pair");
  pair.append(crop);
  // A pet not in the index has no picture of its own to show the crop against.
  if (verdict.status === "ok" || card.guess.icon) {
    pair.append(icon("arrow-right", 14));
    const matched = el(card.guess.icon ? "img" : "span", "shot-icon");
    if (card.guess.icon) {
      matched.src = card.guess.icon;
      matched.alt = "";
    }
    pair.append(matched);
  }

  const text = el("span", "shot-tile-text");
  const meta = el("span", "shot-meta");
  if (variant) meta.append(el("span", `shot-variant v-${card.guess.variant}`, variant));
  const edited = isEdited(card);
  if (edited) meta.append(el("span", "shot-edited", t("Fixed, was {{name}}", { name: describe(card.original) })));
  if (shots.length > 1) meta.append(el("span", "shot-from", card.shot.name));
  text.append(meta);
  hit.append(pair, text);
  hit.addEventListener("click", (event) => {
    event.stopPropagation(); // the tile is rebuilt below, so the dialog could not tell it was inside
    togglePicker(card);
  });
  row.append(hit);

  // The buttons stay together at the end of the row, so they never split
  // across two lines.
  const actions = el("span", "shot-tile-actions");
  // Not sure but right: one click says so, without going through the picker.
  // In a narrow card it shows only its check (see the CSS).
  if (unsure && !card.open) {
    const confirm = el("button", "btn btn-sm shot-change-button shot-confirm-button");
    confirm.type = "button";
    iconLabel(confirm, "check", t("Looks right"));
    confirm.title = t("Looks right");
    confirm.setAttribute("aria-label", t("Looks right: this match is {{name}}", { name: describe(card.guess) }));
    confirm.addEventListener("click", (event) => {
      event.stopPropagation();
      confirmTile(card);
    });
    actions.append(confirm);
  }
  if (unsure || card.open) {
    const change = el("button", "btn btn-sm shot-change-button", card.open ? t("Done") : t("Change"));
    change.type = "button";
    change.setAttribute("aria-expanded", String(card.open));
    change.addEventListener("click", (event) => {
      event.stopPropagation();
      togglePicker(card);
    });
    actions.append(change);
  } else if (edited) {
    const undo = el("button", "btn btn-sm btn-quiet shot-change-button", t("Undo"));
    undo.type = "button";
    undo.setAttribute("aria-label", t("Undo: set this match back to {{name}}", { name: card.original.name }));
    undo.addEventListener("click", (event) => {
      event.stopPropagation();
      undoFix(card);
    });
    actions.append(undo);
  }
  if (actions.childElementCount) row.append(actions);
  if (card.open) {
    row.classList.add("is-open");
    row.append(renderChange(card));
  }

  row.addEventListener("mouseenter", () => highlightBox(card, true));
  row.addEventListener("mouseleave", () => highlightBox(card, false));
  row.addEventListener("focusin", () => highlightBox(card, true));
  row.addEventListener("focusout", () => highlightBox(card, false));
  return row;
}

/** One picker at a time; it floats over the list so nothing below it moves. */
function togglePicker(card) {
  const opening = !card.open;
  for (const other of cards) other.open = false;
  card.open = opening;
  keepScroll(renderCards);
  if (opening) showPicker(card);
}

/** What the tile could be: every pet by how close it looks until something is typed, then the name matches. */
function renderChange(card) {
  const panel = el("div", "shot-change");

  const search = el("input", "shot-search");
  search.type = "search";
  search.placeholder = t("Search by name");
  search.setAttribute("aria-label", t("Search for the right pet"));
  search.autocomplete = "off";
  search.spellcheck = false;

  const list = el("div", "shot-alts");
  const suggestions = closestPets(card.tile.sims);
  let found = suggestions; // what the list shows; only as many rows as were scrolled to are built
  let active = 0;

  const more = () => {
    const from = rows().length;
    list.append(...found.slice(from, from + BATCH).map((option) => optionButton(card, option)));
  };
  const show = (options) => {
    found = options;
    list.replaceChildren();
    more();
    if (!options.length) list.append(el("span", "text-muted text-[13px]", t("No pet by that name in the tracker.")));
    list.scrollTop = 0;
    active = 0;
    mark();
  };
  // The next rows are built a list's height before the end is reached.
  list.addEventListener("scroll", () => {
    if (list.scrollHeight - list.scrollTop - list.clientHeight < list.clientHeight) more();
  });
  const mark = () => {
    [...list.querySelectorAll(".shot-alt")].forEach((row, i) => {
      row.classList.toggle("is-active", i === active);
      // Scrolls the picker's list only; scrollIntoView would move the matches too.
      if (i !== active) return;
      const outer = list.getBoundingClientRect();
      const inner = row.getBoundingClientRect();
      if (inner.top < outer.top) list.scrollTop -= outer.top - inner.top;
      else if (inner.bottom > outer.bottom) list.scrollTop += inner.bottom - outer.bottom;
    });
  };
  const rows = () => [...list.querySelectorAll(".shot-alt")];

  search.addEventListener("input", () => {
    const query = search.value.trim().toLowerCase();
    show(query.length < 1 ? suggestions : searchPets(query, card.tile.sims));
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (event.key === "ArrowDown" && active === rows().length - 1) more();
      const next = active + (event.key === "ArrowDown" ? 1 : -1);
      active = Math.max(0, Math.min(next, rows().length - 1));
      mark();
    } else if (event.key === "Enter") {
      event.preventDefault();
      rows()[active]?.click();
    }
  });

  panel.append(search, list);
  show(suggestions);
  return panel;
}

/** Every pet in the tracker, the ones that look most like this tile first. `sims` as in searchPets. */
function closestPets(sims) {
  return models.pets
    .map((pet, j) => ({ pet: { ...pet, p: 1 }, look: sims[j] }))
    .filter(({ pet }) => !pet.key.startsWith("ignored:"))
    .sort((a, b) => b.look - a.look)
    .map((entry) => entry.pet);
}

/**
 * Pets whose name has the typed text in it, the ones that look most like this
 * tile first: "ca" on a cat tile gives the cats before Cave Bat. A name typed in
 * full still comes first. `sims` is how close the tile is to every pet, in the
 * model's pet order; without it, a name that starts with the text ranks first.
 */
function searchPets(query, sims) {
  const scored = [];
  models.pets.forEach((pet, j) => {
    const name = pet.name.replace(/ \(ignored\)$/, "").toLowerCase();
    const at = name.indexOf(query);
    if (at < 0) return;
    let rank = name === query ? 0 : sims ? 1 : at === 0 ? 1 : name[at - 1] === " " ? 2 : 3;
    // Pets the tracker leaves out go after the rest: their fingerprints are
    // averages that sit close to almost every tile, so they would crowd the
    // top by look alone (see IGNORED_MARGIN in screenshot-model.js).
    if (rank > 0 && pet.key.startsWith("ignored:")) rank += 10;
    scored.push({ pet: { ...pet, p: 1 }, rank, look: sims ? sims[j] : 0 });
  });
  // A stable sort, so pets alike in both keep the model's order (tiers together).
  return scored.sort((a, b) => a.rank - b.rank || b.look - a.look).map((entry) => entry.pet);
}

/**
 * Re-render with the pet `slug` staying where it is on screen, or the pet after
 * it taking its place when it is gone, however much the list above or below
 * changes.
 */
function keepPet(slug, fn) {
  const rows = () => [...ui.list.children];
  const before = rows();
  const at = before.findIndex((row) => row.dataset.pet === slug);
  const anchors = at < 0 ? [] : before.slice(at).map((row) => row.dataset.pet);
  const top = before[at]?.getBoundingClientRect().top;
  keepScroll(fn);
  for (const pet of anchors) {
    const row = rows().find((other) => other.dataset.pet === pet);
    if (!row) continue;
    const box = scroller();
    // A pet that is gone may have started above the view; what follows it goes to the top instead.
    const target = pet === slug ? top : Math.max(top, box.getBoundingClientRect().top + 10);
    box.scrollTop += row.getBoundingClientRect().top - target;
    return;
  }
}

/** What scrolls the matches: their own box when it has a scroll, else the dialog. */
function scroller() {
  return getComputedStyle(ui.matchesScroll).overflowY === "auto" ? ui.matchesScroll : ui.dialog;
}

/** Keeps the floating picker inside the dialog, and in view. */
function showPicker(card) {
  const row = ui.dialog.querySelector(".shot-tile.is-open");
  const panel = row?.querySelector(".shot-change");
  if (!panel) return;
  // Never scroll the page for it: open sideways or upward where the room is, and
  // no taller than that room, so the whole list can be reached.
  const view = scroller().getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  if (view.right - box.right < 12) panel.classList.add("to-left");
  const room = () => {
    const tile = row.getBoundingClientRect();
    return { tile, below: view.bottom - tile.bottom - 12, above: tile.top - view.top - 12 };
  };
  let { tile, below, above } = room();
  // Neither side fits a few rows: bring the tile to the top of the matches.
  if (Math.max(below, above) < Math.min(box.height, MIN_PICKER)) {
    scroller().scrollTop += tile.top - view.top - 4;
    ({ below, above } = room());
  }
  const up = box.height > below && above > below;
  if (up) panel.classList.add("to-top");
  const space = up ? above : below;
  if (box.height > space) panel.style.maxHeight = `${Math.max(space, MIN_PICKER / 2)}px`;
  panel.querySelector("input")?.focus({ preventScroll: true });
}

function closePicker() {
  if (!cards.some((c) => c.open)) return;
  for (const c of cards) c.open = false;
  keepScroll(renderCards);
}

/**
 * Sets what the tile is, and closes the picker. The view stays on the pet it
 * came from. A pet new to the list goes right after that one, opened, so the
 * fixed tile (with its Undo) is in view.
 */
function choose(card, option) {
  const before = resolve(card.guess);
  const from = before.slug;
  card.guess = option;
  card.confirmed = true;
  const to = resolve(option);
  // A tile that was left out of the list stays out when it is fixed; one that
  // was not in the index to begin with starts in the list, like a new tile.
  card.checked = to.status === "ok" && (before.status === "ok" ? card.checked : true);
  card.open = false;
  hideConfirm();
  if (to.status === "ok") {
    if (!groupOrder.includes(to.slug)) {
      const at = groupOrder.indexOf(from);
      groupOrder.splice(at < 0 ? groupOrder.length : at + 1, 0, to.slug);
    }
    if (to.slug !== from) {
      closedPets.delete(to.slug);
      openPets.add(to.slug);
    }
  }
  rerenderTile(card, from);
}

/**
 * Re-render after one tile changed, without moving the view. The pet it was in
 * stays open, so fixing its last unsure tile does not fold it away. A tile that
 * came from "Not in the index" has no such pet, so the view goes to the tile.
 */
function rerenderTile(card, from) {
  if (from && !closedPets.has(from)) openPets.add(from);
  if (from) {
    keepPet(from, render);
  } else {
    keepScroll(render);
    showTile(card);
  }
}

/** Scrolls the matches just enough to bring a tile into view. */
function showTile(card) {
  ui.matchesScroll.querySelector(`[data-card="${card.id}"]`)?.scrollIntoView({ block: "nearest" });
}

/** The reader's guess is right: no longer "Not sure", and nothing moves. */
function confirmTile(card) {
  card.confirmed = true;
  rerenderTile(card, resolve(card.guess).slug);
}

/** Back to what the reader said. */
function undoFix(card) {
  const before = resolve(card.guess);
  card.guess = card.original;
  card.confirmed = false;
  const back = resolve(card.guess);
  card.checked = back.status === "ok" && (before.status === "ok" ? card.checked : true);
  if (back.status === "ok") {
    closedPets.delete(back.slug);
    openPets.add(back.slug);
  }
  hideConfirm();
  rerenderTile(card, before.slug);
}

function optionButton(card, option) {
  const button = el("button", "shot-alt");
  button.type = "button";
  // A pet without a picture keeps its place in the row.
  if (option.icon) {
    const icon = el("img");
    icon.src = option.icon;
    icon.alt = "";
    icon.loading = "lazy";
    button.append(icon);
  } else {
    button.append(el("span", "shot-alt-noicon"));
  }
  const left = option.key.startsWith("ignored:");
  button.append(
    el("span", "shot-alt-name", left ? option.name.replace(/ \(ignored\)$/, "") : option.name),
    left
      ? el("span", "shot-left-label", t("Not in the index"))
      : el("span", `shot-variant v-${option.variant}`, variantLabel(option.variant)),
  );
  button.addEventListener("click", () => choose(card, option));
  return button;
}

/* ------------------------------------------------------------------ */
/* mounting                                                            */
/* ------------------------------------------------------------------ */

export function openScreenshotImport() {
  if (!ui) ui = buildDialog();
  // Export pet list may have changed the shared Show toggles since.
  const style = getListStyle();
  for (const [key, box] of ui.shows) box.checked = Boolean(style[key]);
  reset();
  showDialog(ui.dialog);
}

/** @param {{getIndex: Function}} options `getIndex` returns the loaded pet index. */
export function mountScreenshotModal(options = {}) {
  if (!mountTrigger("data-open-screenshot", OPEN_PARAM, openScreenshotImport)) return;
  host = options;
}
