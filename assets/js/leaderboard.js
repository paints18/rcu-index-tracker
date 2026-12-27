/**
 * Index leaderboard: the game's top 100 players by pets indexed.
 *
 * The list comes from the proxy's /leaderboard route, which reads the game's
 * public leaderboard and adds each player's Roblox name and avatar (the game
 * API has no CORS, and the list itself is only ids). Nothing about the visitor
 * is sent: "your rank" is worked out here, from the user IDs of this browser's
 * linked profiles.
 *
 * Two views of one fetch: a card on the page with the top ten and a chip in its
 * header with the active profile's rank, and a dialog with all 100 rows.
 */

import { t, tServer, formatNumber, formatRelative } from "./i18n.js";
import { PROXY_URL } from "./api-import.js";
import { createDialog, showDialog, mountTrigger } from "./modal.js";
import { el } from "./prose-dialog.js";

const OPEN_PARAM = "leaderboard";
const CARD_ROWS = 10;
/** A copy older than this is fetched again; the proxy refreshes its own this often. */
const REFETCH_MS = 10 * 60_000;

/**
 * Ranks with ties shared, the way the bot shows them: 1, 2, 2, 4.
 * @param {Array<{id: string, value: number}>} entries Best first.
 * @returns {Array<{id: string, value: number, rank: number}>}
 */
export function rankEntries(entries) {
  let rank = 0;
  let last = null;
  return entries.map((entry, i) => {
    if (entry.value !== last) {
      rank = i + 1;
      last = entry.value;
    }
    return { ...entry, rank };
  });
}

/**
 * Share of the tracker's pets, rounded down so nothing reads 100.0% until it
 * is complete, and capped there: the game can count pets the tracker has not
 * added yet.
 */
export function shareOf(value, total) {
  if (!total) return "";
  const tenths = Math.min(1000, Math.floor((value * 1000) / total));
  return `${formatNumber(tenths / 10, { minimumFractionDigits: 1 })}%`;
}

/** "just now", "5 minutes ago", "2 hours ago". */
export function ago(time, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - time) / 60_000));
  if (minutes < 1) return t("just now");
  if (minutes < 60) return formatRelative(-minutes, "minute");
  return formatRelative(-Math.round(minutes / 60), "hour");
}

/** Options from mountLeaderboard(). */
let host = {};
/** { fetchedAt, stale, entries } once loaded. */
let board = null;
let loading = null;
/** When this page last got a copy. */
let loadedAt = 0;
let failed = false;

let card = null;
let dialog = null;

/** The proxy's top list, or throws with a message fit to show. */
export async function fetchLeaderboard() {
  let response;
  try {
    response = await fetch(`${PROXY_URL}/leaderboard`, { headers: { Accept: "application/json" } });
  } catch {
    throw new Error(t("The leaderboard could not be reached. Check your connection."));
  }
  let body = null;
  try {
    body = await response.json();
  } catch {
    // handled below
  }
  if (!response.ok || !Array.isArray(body?.entries)) {
    // The proxy's own messages are written to be shown; a 404 ("Not found")
    // would only mean the proxy has no such route.
    const shown = response.status !== 404 && typeof body?.error === "string" ? tServer(body.error) : "";
    throw new Error(shown || t("The leaderboard could not be loaded."));
  }
  return body;
}

function load() {
  loading ??= fetchLeaderboard()
    .then((data) => {
      board = { ...data, entries: rankEntries(data.entries) };
      failed = false;
      loadedAt = Date.now();
    })
    .catch((error) => {
      failed = error.message;
    })
    .finally(() => {
      loading = null;
      render();
    });
  return loading;
}

/**
 * This browser's linked players, as Map(userId -> { name, active }). The active
 * profile is the one "Your rank" is about; every linked one is highlighted.
 */
function mine() {
  const map = new Map();
  for (const { userId, name, active } of host.getLinkedPlayers?.() ?? []) {
    if (userId == null || userId === "") continue;
    const key = String(userId);
    const seen = map.get(key);
    map.set(key, { name, active: active || seen?.active || false });
  }
  return map;
}

function total() {
  return host.getIndex?.()?.totalTicks ?? 0;
}

function playerName(entry) {
  return entry.name ?? t("User {{id}}", { id: String(entry.id) });
}

function avatar(entry, size) {
  if (!entry.avatar) return el("span", "lb-avatar lb-avatar-empty");
  const img = el("img", "lb-avatar");
  img.src = entry.avatar;
  img.alt = "";
  img.width = size;
  img.height = size;
  img.loading = "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  // An avatar that fails to load leaves the same blank circle as none at all.
  img.addEventListener("error", () => img.replaceWith(el("span", "lb-avatar lb-avatar-empty")), { once: true });
  return img;
}

/** Count and share; their own columns on wider screens, stacked on phones. */
function score(entry) {
  const wrap = el("span", "lb-score");
  wrap.append(el("span", "lb-value", formatNumber(entry.value)), el("span", "lb-share", shareOf(entry.value, total())));
  return wrap;
}

function row(entry, players, size) {
  const li = el("li", "lb-row");
  const me = players.get(entry.id);
  if (me) li.classList.add("is-you");
  if (entry.rank <= 3) li.dataset.medal = String(entry.rank);

  const who = el("span", "lb-who");
  who.append(el("span", "lb-name", playerName(entry)));
  if (me) who.append(el("span", "lb-you-tag", t("You")));

  li.append(
    el("span", "lb-rank", String(entry.rank)),
    avatar(entry, size),
    who,
    score(entry),
  );
  return li;
}

/** "Your rank" for the active profile, or null when it has no linked player. */
function youLine(players) {
  const active = [...players.entries()].find(([, p]) => p.active);
  if (!active || !board) return null;
  const [id, profile] = active;
  const entry = board.entries.find((e) => e.id === id);
  const line = el("p", "lb-you-line");
  if (!entry) {
    line.textContent = t("{{name}} is not in the top {{top}}.", { name: profile.name, top: board.entries.length });
    return line;
  }
  line.append(
    `${t("Your rank:")} `,
    el("strong", null, `#${entry.rank}`),
    ` · ${playerName(entry)} · ${formatNumber(entry.value)} · ${shareOf(entry.value, total())}`,
  );
  return line;
}

function note(text) {
  return el("li", "lb-note", text);
}

/**
 * The card header's chip: the active profile's name and rank, plus its count
 * when it is below the top ten and so not in the card's list. Hidden when the
 * active profile has no linked player.
 */
function renderChip(players) {
  const chip = card.querySelector("[data-lb-chip]");
  if (!chip) return;
  const active = board && [...players.entries()].find(([, p]) => p.active);
  if (!active) {
    chip.hidden = true;
    chip.replaceChildren();
    return;
  }
  const [id, profile] = active;
  const entry = board.entries.find((e) => e.id === id);
  const name = el("span", "lb-chip-name", profile.name);
  const parts = [];
  if (!entry) {
    parts.push(name, el("span", "lb-chip-rest", ` \u00b7 ${t("not in top {{top}}", { top: board.entries.length })}`));
    chip.title = t("{{name}} is not in the top {{top}}.", { name: profile.name, top: board.entries.length });
  } else {
    parts.push(avatar(entry, 20), name, el("span", "lb-chip-rest", ` \u00b7 #${entry.rank}`));
    if (entry.rank > CARD_ROWS) parts.push(el("span", "lb-chip-dim", ` \u00b7 ${formatNumber(entry.value)}`));
    chip.title = t("{{name}}: #{{rank}} of {{total}}, {{count}} pets indexed", {
      name: profile.name,
      rank: entry.rank,
      total: board.entries.length,
      count: entry.value,
    });
  }
  chip.replaceChildren(...parts);
  chip.hidden = false;
}

function renderCard() {
  if (!card) return;
  const list = card.querySelector(".lb-list");
  const players = mine();
  renderChip(players);
  if (!board) {
    list.replaceChildren(note(failed ? failed : t("Loading…")));
    return;
  }
  list.replaceChildren(...board.entries.slice(0, CARD_ROWS).map((e) => row(e, players, 24)));
}

function renderDialog() {
  if (!dialog?.open) return;
  const body = dialog.querySelector(".lb-body");
  const meta = dialog.querySelector(".lb-meta");
  if (!board) {
    meta.textContent = "";
    body.replaceChildren(el("p", "lb-note", failed ? failed : t("Loading…")));
    return;
  }
  const players = mine();
  const updated = { ago: ago(board.fetchedAt) };
  meta.textContent = [
    t("The game's top {{top}} by pets indexed.", { top: board.entries.length }),
    board.stale
      ? t("Updated {{ago}} (the game's leaderboard is not answering, so this is the last copy).", updated)
      : t("Updated {{ago}}.", updated),
  ].join(" ");
  const list = el("ol", "lb-list lb-full");
  list.append(...board.entries.map((e) => row(e, players, 32)));
  const line = youLine(players);
  body.replaceChildren(...(line ? [line] : []), list);
}

function render() {
  renderCard();
  renderDialog();
}

function buildDialog() {
  dialog = createDialog(t("Index leaderboard"), "lb-dialog");
  dialog.append(el("h2", null, t("Index leaderboard")), el("p", "lb-meta text-muted text-[13px]"), el("div", "lb-body mt-3"));
}

function open() {
  if (!dialog) buildDialog();
  showDialog(dialog);
  refreshLeaderboard();
  renderDialog();
}

/**
 * @param {object} options
 * @param {() => object|null} options.getIndex The loaded pet index, for the total.
 * @param {() => Array<{userId: string|number|null, name: string, active: boolean}>} options.getLinkedPlayers
 */
export function mountLeaderboard(options = {}) {
  host = options;
  card = document.querySelector("[data-leaderboard-card]");
  mountTrigger("data-open-leaderboard", OPEN_PARAM, open);
  renderCard();
  load();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshLeaderboard();
  });
}

/** Fetch the list again if there is none yet or the copy here has aged; a failure keeps it. */
export function refreshLeaderboard() {
  if (Date.now() - loadedAt >= REFETCH_MS) load();
}

/** Profiles or links changed: redraw the highlight and "Your rank", no refetch. */
export function refreshLeaderboardPlayers() {
  render();
}
