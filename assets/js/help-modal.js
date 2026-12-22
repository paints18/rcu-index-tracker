/**
 * Help, as one tab per area (basics, import, export, screenshot),
 * each made of short task headings.
 *
 * Each task says what to do, in order, and nothing the screen already says.
 * Split into tabs so no page of it needs scrolling. Built on first open;
 * `index.html?help` opens it on load.
 */

import { createDialog, showDialog, mountTrigger } from "./modal.js";
import { el, rich, renderBlock } from "./prose-dialog.js";

const OPEN_PARAM = "help";

/** A short note set apart from the steps around it. */
function callout(text) {
  const note = el("p", "mt-3 border-l-2 border-accent pl-3 text-sm text-muted leading-relaxed");
  note.append(rich(text));
  return note;
}

function steps(items) {
  const list = el("ol", "mt-2 flex flex-col gap-1.5 list-decimal pl-5 marker:text-muted");
  for (const item of items) {
    const li = el("li", "text-sm text-muted leading-relaxed");
    li.append(rich(item));
    list.append(li);
  }
  return list;
}

const TABS = [
  {
    id: "basics",
    label: "Basics",
    blocks: () => [
      el("h3", "section-title mb-1", "Grid view"),
      "**Grid view** looks like the in-game inventory. It dims the pets you have not indexed yet.",
      el("h3", "section-title mt-5 mb-1", "Sort the list"),
      "In **List view**, click a column heading to sort by it.",
      el("h3", "section-title mt-5 mb-1", "See a pet's details"),
      "Click a pet to open **Pet details**.",
      "**Exists** shows how many of each pet exist. Counts update once a day and are only " +
        "available for Legendary and rarer.",
      el("h3", "section-title mt-5 mb-1", "Check the leaderboard"),
      "The **Index leaderboard** shows the game's top 100 players by pets indexed. It updates " +
        "every 10 minutes.",
    ],
  },
  {
    id: "import",
    label: "Import",
    blocks: () => [
      el("h3", "section-title mb-1", "Import your index from the game"),
      "You need your Roblox username and an access token.",
      steps([
        "Open rcu.powerfulstudio.xyz/access-tokens.",
        "Click **Sign in with Roblox** and log in.",
        "When Roblox asks, click **Confirm and Give Access**. This only lets the site read your " +
          "user ID and public profile.",
        "On the access tokens page, click **Generate**.",
        "Under **Scopes**, click **Select scopes** and make sure **Index** is selected. Then copy " +
          "the token.",
        "In the tracker, enter your username and the token. Then click **Import from game**.",
      ]),
      "The tracker makes a profile with your Roblox name.",
      "Each profile has its own index. To add another player, click **Profiles**, then " +
        "**Add new profile**, and enter their username and token.",
      el("h3", "section-title mt-5 mb-1", "Refresh your index"),
      "Your profile refreshes every time you open the page, and when you come back to the tab " +
        "after 10 minutes. To refresh sooner, click **Refresh** on the profile card.",
    ],
  },
  {
    id: "list",
    label: "Export",
    blocks: () => [
      el("h3", "section-title mb-1", "Export a pet list"),
      "Make a list of pets to send to an index service, to trade, or to keep as notes. Under " +
        "**Indexing tools**, click **Export pet list**. Choose which pets to include, then copy " +
        "the list or download it.",
      [
        "**Match page filters** uses the filters set on the page.",
        "**Text** is for Discord or notes. **Spreadsheet** is for Google Sheets or Excel.",
        "You can edit the list before you copy it.",
      ],
      el("h3", "section-title mt-5 mb-1", "Read the list"),
      "In a text list, the tiers are shortened to N, G, T and Gal.",
      "A spreadsheet has one column for each tier:",
      [
        "A ✓ means you have indexed that tier.",
        "A blank cell means it is missing.",
        "A hyphen means the pet does not have that tier.",
      ],
    ],
  },
  {
    id: "screenshot",
    label: "Screenshot",
    blocks: () => [
      el("h3", "section-title mb-1", "Read pet names from screenshots"),
      "Use **Scan screenshot** under **Indexing tools** to turn a screenshot of your pet " +
        "inventory into a list of pets and tiers. Your index does not change.",
      "For the best result, make sure each pet is fully visible, with its picture and " +
        "percentage. Use a clear, full-size image.",
      el("h3", "section-title mt-5 mb-1", "Fix a wrong match"),
      "**Needs checking** shows the matches the tracker is not sure about. Click **Change** to " +
        "pick the right pet.",
      el("h3", "section-title mt-5 mb-1", "Choose what goes in the list"),
      "**Select missing** keeps only the pets you have not indexed yet.",
      "**Show** works the same as in **Export pet list**.",
    ],
  },
];

function buildHelpDialog() {
  const dialog = createDialog("Help");
  dialog.append(el("h2", null, "Help"));

  const tabs = el("div", "tabs mt-4");
  tabs.setAttribute("role", "tablist");
  const panels = el("div");
  const parts = [];

  for (const tab of TABS) {
    const button = el("button", "tab", tab.label);
    button.type = "button";
    button.id = `help-tab-${tab.id}`;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", `help-panel-${tab.id}`);

    const panel = el("div");
    panel.id = `help-panel-${tab.id}`;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", button.id);
    panel.append(...tab.blocks().map(renderBlock));

    tabs.append(button);
    panels.append(panel);
    parts.push({ button, panel });
  }

  function select(index, focus = false) {
    parts.forEach(({ button, panel }, i) => {
      const active = i === index;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
      panel.hidden = !active;
    });
    if (focus) parts[index].button.focus();
  }

  tabs.addEventListener("click", (event) => {
    const index = parts.findIndex((p) => p.button === event.target.closest("button"));
    if (index >= 0) select(index);
  });
  tabs.addEventListener("keydown", (event) => {
    const at = parts.findIndex((p) => p.button === document.activeElement);
    if (at < 0) return;
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (move) {
      event.preventDefault();
      select((at + move + parts.length) % parts.length, true);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      select(event.key === "Home" ? 0 : parts.length - 1, true);
    }
  });

  select(0);
  dialog.append(tabs, panels);

  // Panels differ in height; sizing the container to the tallest keeps the dialog
  // from jumping when you change tab. Measured once it is on screen.
  dialog.evenOut = () => {
    panels.style.minHeight = "";
    let tallest = 0;
    parts.forEach(({ panel }) => {
      panel.hidden = false;
      tallest = Math.max(tallest, panel.offsetHeight);
      panel.hidden = true;
    });
    panels.style.minHeight = `${tallest}px`;
    select(parts.findIndex((p) => p.button.classList.contains("is-active")));
  };
  return dialog;
}

let dialog = null;
let sized = false;

export function openHelp() {
  dialog ??= buildHelpDialog();
  showDialog(dialog);
  if (!sized) {
    sized = true;
    dialog.evenOut();
  }
}

export function mountHelpModal() {
  mountTrigger("data-open-help", OPEN_PARAM, openHelp);
}
