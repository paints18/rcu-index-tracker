/**
 * What this is, who to tell when a pet is wrong, and where the data goes.
 *
 * Six lines and no headings: About is where "can anyone else see my progress?"
 * and "a pet is missing" get answered, and nothing else needs to be here.
 *
 * The pet-list line is the exception to it being fixed prose — it is read off
 * the loaded index rather than written down, because a count in an About box is
 * wrong within the week otherwise. The tracker hands its own index over (see
 * mountAboutModal); anywhere else the dialog fetches one after it is on screen
 * and fills the line in when it lands.
 */

import { t, formatDate } from "./i18n.js";
import { showDialog, mountTrigger } from "./modal.js";
import { buildProseDialog, el } from "./prose-dialog.js";
import { loadIndex } from "./data.js";

const OPEN_PARAM = "about";

/** Options from mountAboutModal(). */
let host = {};

let dialog = null;
let stats = null;
let indexPromise = null;

function sections() {
  stats = el("p", "mt-2 text-sm text-muted tabular-nums");

  return [
    {
      blocks: [
        stats,
        t("This tracker is updated manually. New pets may take a while to add."),
        t("Your profiles and progress stay in this browser. Only an import from the game sends anything out: your Roblox username and access token go through a proxy to the Powerful Studio API, which returns your index. The proxy does not store or log them. The token stays saved in this browser for refreshes."),
        t("Made by **paints**. Message me in the Powerful Studio Discord if a pet is missing or listed wrong, or if you have feedback for the tracker."),
        t("Not affiliated with Rebirth Champions Ultimate or Roblox."),
      ],
    },
  ];
}

/**
 * When the pet list last changed: the newest release day in pets.json, which
 * every update adds to, else the file's own generatedAt. Null when neither parses.
 */
function lastUpdated(index) {
  const days = Object.values(index.releases ?? {})
    .map((release) => Date.parse(`${release?.date}T00:00:00Z`))
    .filter(Number.isFinite);
  const time = days.length ? Math.max(...days) : Date.parse(index.generatedAt ?? "");
  return Number.isFinite(time) ? new Date(time) : null;
}

function renderStats(index) {
  if (!index) {
    stats.textContent = t("The pet list could not be loaded.");
    return;
  }

  // A pet here is one entry in the game's index, so each tier counts, as on the page.
  const parts = [t("{{count}} pets", { count: index.totalTicks })];

  const when = lastUpdated(index);
  if (when) {
    // Release days are plain dates; formatting in UTC keeps the day the same everywhere.
    parts.push(
      t("updated {{date}}", {
        date: formatDate(when, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }),
      }),
    );
  }

  // Middots rather than a sentence: it is a meta line, not prose.
  stats.textContent = parts.join(" · ");
}

export async function openAbout() {
  dialog ??= buildProseDialog(
    t("About"),
    t("A pet index tracker for Rebirth Champions Ultimate."),
    sections(),
  );

  const supplied = host.getIndex?.();
  if (supplied) renderStats(supplied);
  else stats.textContent = t("Counting the pet list…");

  showDialog(dialog);
  if (supplied) return;

  indexPromise ??= loadIndex().catch(() => null);
  const index = await indexPromise;
  // Closed while we were waiting — the next open asks again, and by then the
  // promise above has already settled.
  if (dialog.open) renderStats(index);
}

/**
 * @param {object}   [options]
 * @param {Function} [options.getIndex] Returns an already-loaded pet index, or a
 *   falsy value to have the dialog fetch its own.
 */
export function mountAboutModal(options = {}) {
  if (!mountTrigger("data-open-about", OPEN_PARAM, openAbout)) return;
  host = options;
}
