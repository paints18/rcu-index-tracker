/**
 * Help, as one tab per area (basics, import, profiles, export, screenshot, more),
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

/** One table for every mouse and keyboard shortcut. */
function shortcuts(rows) {
  const table = el("table", "mt-2 w-full text-sm text-muted");
  const body = el("tbody");
  for (const [keys, action] of rows) {
    const row = el("tr", "border-t border-edge");
    row.append(el("th", "py-1.5 pr-4 text-left align-top font-semibold text-ink whitespace-nowrap", keys));
    row.append(el("td", "py-1.5 align-top", action));
    body.append(row);
  }
  table.append(body);
  return table;
}

const TABS = [
  {
    id: "basics",
    label: "Basics",
    blocks: () => [
      el("h3", "section-title mb-1", "Find a pet"),
      "Type a pet or source name in the search box. To narrow the list further, pick a category " +
        "and use the filters. **Clear filters** resets them.",
      el("h3", "section-title mt-5 mb-1", "Switch between grid and list"),
      "Use the buttons at the top right to switch between **Grid view** and **List view**. " +
        "List view is the default. Grid view follows the in-game layout and dims the pets you " +
        "don't have yet. Pick a tier above the grid to see that tier.",
      el("h3", "section-title mt-5 mb-1", "Sort the list"),
      "In **List view**, choose an option from **Sort by** or click a column heading. " +
        "You can sort by clicks, pet name, source, rarity or how many exist. The **Ascending** or " +
        "**Descending** button reverses the order. Clicking the same heading twice does too.",
      el("h3", "section-title mt-5 mb-1", "See a pet's details"),
      "Click a pet to open **Pet details**. It gives the pet's sources, clicks and release, " +
        "and a row for each tier with its clicks, event currency, how many exist and whether " +
        "you've indexed it. **Base** and **Shiny** switch the figures between the two versions. " +
        "The **Exists** column in List view shows the same counts. Counts are available for " +
        "Legendary pets and rarer, and they update once a day.",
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
        "Select **Sign in with Roblox** and log in.",
        "Select **Confirm and Give Access** when Roblox asks. It only reads your user ID and " +
          "public profile.",
        "Back on the access tokens page, select **Generate**.",
        "Under **Scopes**, open **Select scopes** and make sure **Index** is selected.",
        "Copy the token.",
        "In the tracker, enter your username and the token, then select **Import from game**.",
      ]),
      "The new profile takes your Roblox display name. An import replaces the pets in that " +
        "profile with your index from the game.",
      el("h3", "section-title mt-5 mb-1", "Refresh your index"),
      "Linked profiles refresh each time the page loads. To refresh sooner, select **Refresh** " +
        "on the profile card. On a profile that isn't linked yet, **Refresh** opens the import form.",
    ],
  },
  {
    id: "profiles",
    label: "Profiles",
    blocks: () => [
      "Each profile keeps its own index. An alt stays separate from your main.",
      el("h3", "section-title mt-5 mb-1", "Add a profile"),
      steps([
        "Select **Profiles**.",
        "Select **Add new profile**.",
        "Enter the player's Roblox username and access token.",
        "Select **Add profile**.",
      ]),
      el("h3", "section-title mt-5 mb-1", "Switch profiles"),
      "Select **Profiles**, then pick a profile from the list.",
      el("h3", "section-title mt-5 mb-1", "Delete a profile"),
      steps([
        "Switch to the profile you want to remove.",
        "Select **Profiles**, then **Delete current profile**.",
        "Select **Delete profile** to confirm. The profile and its index are removed for good.",
      ]),
    ],
  },
  {
    id: "list",
    label: "Export",
    blocks: () => [
      el("h3", "section-title mb-1", "Export a pet list"),
      "Make a list of pets for an index service, a trade or your own notes.",
      steps([
        "Under **Indexing tools**, select **Export pet list**.",
        "Under **List**, choose **Missing pets**, **Indexed pets** or **All pets**.",
        "Narrow the list with **Categories**, **Sources**, **Rarities** and the **Tiers** buttons. " +
          "Select **Match page filters** to use the filters set on the page instead. " +
          "**Reset filters** clears your choices.",
        "Under **Show**, turn **Category**, **Source** and **Rarity** on or off to change what each " +
          "line shows.",
        "Under **Format**, choose **Text** for Discord or notes, or **Spreadsheet** for Google Sheets " +
          "or Excel. A spreadsheet can be **One table** or **A table per category**.",
        "Select **Copy to clipboard**, or select **Download** to save a file.",
      ]),
      "You can edit the list before you copy it. **Revert edits** brings the original back.",
      el("h3", "section-title mt-5 mb-1", "Read the list"),
      "Text lists abbreviate the tiers as N, G, T and Gal. A spreadsheet has a column for each tier. " +
        "A ✓ marks an indexed tier and a blank cell marks a missing one. A hyphen means the pet " +
        "has no such tier.",
    ],
  },
  {
    id: "screenshot",
    label: "Screenshot",
    blocks: () => [
      el("h3", "section-title mb-1", "Read pet names from screenshots"),
      "Turn screenshots of your pet inventory into a list of pets and tiers. Your index stays " +
        "as it is.",
      steps([
        "Take screenshots of your pet inventory. Keep each whole pet in view with some space " +
          "around the outer ones, and use sharp, full-size images.",
        "Under **Indexing tools**, select **Scan screenshot**.",
        "Select **Choose screenshots**, or drop PNG, JPEG or WebP files into the window. You can " +
          "add up to 12 at a time.",
        "Wait for the screenshots to be read. The first scan downloads the reader, which is about " +
          "24 MB.",
      ]),
      el("h3", "section-title mt-5 mb-1", "Fix a wrong match"),
      steps([
        "Select **Needs checking** to see the matches marked **not sure**.",
        "Open a pet to see each tile next to the icon it was matched to.",
        "Select **Looks right** if the match is correct. If it's wrong, select **Change**, search " +
          "by name and pick the right pet.",
      ]),
      "**Undo** puts a fixed match back as it was read.",
      el("h3", "section-title mt-5 mb-1", "Choose what goes in the list"),
      "Each pet has a button for every tier found. Select a button to leave that tier out, and " +
        "select it again to add it back. **Select all** and **Select none** do the same for every " +
        "match. Non-tradeable pets like the Quest Tutel appear under **Not in the index** and stay out of " +
        "the list. The **Show** options are the same as in **Export pet list**.",
      el("h3", "section-title mt-5 mb-1", "Copy the list"),
      "Select **Copy to clipboard** or **Download**. You can edit the list first. **Start over** " +
        "clears the screenshots and the list.",
    ],
  },
  {
    id: "more",
    label: "More",
    blocks: () => [
      el("h3", "section-title mb-1", "Check the leaderboard"),
      "The **Index leaderboard** ranks the game's top 100 players by pets indexed and updates " +
        "every 10 minutes. Select **See all** to view the full list. Your linked profiles are " +
        "marked **You**.",
      el("h3", "section-title mt-5 mb-1", "Use shortcuts"),
      shortcuts([
        ["/", "Jump to the search box"],
        ["Click a pet", "Open Pet details"],
        ["Click a column heading", "Sort the list by that column"],
        ["Ctrl+V", "Paste a screenshot into Scan screenshot"],
      ]),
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
