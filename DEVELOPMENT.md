# Development

Reference for working on the tracker. The [README](README.md) is the user-facing
overview.

## Setup

- `npm install` installs Tailwind.
- `npm run serve` serves the site at `http://localhost:8765`.
- `npm run build` compiles `styles/tailwind.css` to `assets/styles.css`. The
  compiled file is committed and must be rebuilt after adding or removing
  Tailwind classes in `index.html` or `assets/js/`. `assets/grid-view.css`,
  `assets/screenshot-modal.css` and `assets/pet-card.css` are hand-written.
- `npm run check` validates `data/pets.json` (`tools/validate.py`) and the
  translations (`tools/check_locales.py`).

## Site

- Static site on GitHub Pages: `index.html` plus vanilla ES modules in
  `assets/js/`. There is no framework and no bundler.
- `settings.html` and `updates.html` are redirect stubs to dialogs on the tracker.
- Progress, settings and profile links are stored in the visitor's
  `localStorage`. The network calls are the data files, the pet icons, and the
  Worker's import, leaderboard and exist counts.
- `assets/styles.css` is one minified line, so never merge it by hand; re-run
  `npm run build`.
- Deploying and icon caching are under "Deploying"; the Worker is under
  "Cloudflare Worker".

## Data

- A pet's `source` in `data/pets.json` is its main source (see "Sources"). A pet
  with others lists them in an optional `extraSources` array of strings (not
  repeating `source`).
- A leaderboard pet's places are in `ranks` and a short remark on a source is in
  `note` (see "Ranks and notes"). Both are optional.
- A pet's `added` is the one update it came out in, a key of the top-level
  `releases` table (`91`, `"launch"`). `releases` maps each key to
  `{ date, title?, label? }`: the release day (`YYYY-MM-DD`), the update's name,
  and a fixed label for a release that is not a numbered update ("Launch", "City
  Update"). A pet with no `added` is allowed. `tools/validate.py` checks that
  every `added` key exists in `releases`. The "updated" date in About is the
  newest release day in `releases`.
- The other tiers' clicks and currency, the shiny figures and the Rainbow tier are
  computed from a pet's `clicks` and `currency` (`{ name, amount }`, event pets
  only) in `assets/js/pet-card-model.js` and are not stored.

| File | Purpose |
|---|---|
| `data/pets.json` | Source of truth for pets. Edited by hand; `tools/add_new_pets.py` can append new pets and fill blank `clicks` (see "Adding pets from the API"). |
| `data/pet-images.json` | Slug to four Roblox asset ids (normal, golden, toxic, galaxy), `null` where there is no image. Written by `tools/add_new_pets.py`, along with the icons in `assets/pets/<asset id>.webp`. |
| `data/updates.json` | Changelog shown in the Updates dialog. Edited by hand. |
| `tools/slugs.lock` | Accepted slugs, used by `validate.py` to detect slug drift. |

`pets.json` shape: `{ schemaVersion, generatedAt, variants: [{id, label}], releases, categories: [{id, label, pets}] }`.
`releases` maps an update key (`91`, `"launch"`) to `{ date, title?, label? }`.
A pet is `{ slug, name, source, ranks?, note?, extraSources?, rarity, clicks, currency?, added?, variants }`. `clicks` is `null`, a
suffix value such as `"1.5K"` or `"580O"`, or a percentage such as `"110%"`. Values
are what the game displays, which is not always the API's number (see "Clicks").
`source` is where the pet comes from (see "Sources"); `null` means not recorded yet.
The **All** category is built at load time from the others and is not in the
file. Category order and pet order within a category are the display order.

### Sources

`source` was `egg` until 2026-10-04, renamed because not every pet comes from an
egg. It is free text, and a few conventions carry behavior:

- Eggs are named with a trailing `Egg` ("Basic Egg", "Fall Exclusive Egg"). Other
  sources are named for what they are: "Fall Stock Pack", "Chestnut Shop",
  "Fall Chest", "Leaf Raking Minigame", "Fall Rewards", "Discord Community Event",
  and leaderboards by the board alone ("Total Acorns", "Total Clan Acorns",
  "Season 7 Rebirths"), with the places in `ranks`.
- `"-"` means no source applies; the UI treats it like `null` (shown as a dash,
  left out of the menus and the hover card).
- `assets/js/source-kinds.js` classifies a name by its ending ("Pack", "Shop",
  "Chest", "Minigame", "Egg") and `grid-view.js` picks the hover card icon from it.
  The source of a pet with `ranks` is a leaderboard. A source matching none gets the star icon, so a new kind of
  source needs a pattern there and an icon in `grid-view.js` if it should get its
  own.
- The rename was a one-off pass over `pets.json`: the key changed on every pet and
  " Egg" was appended to the old egg names. Anything stored under the old name
  was migrated: the hidden-columns setting (`columns.egg`, handled in
  `settings-store.js` and the inline script at the top of `index.html`) and the
  export options (`rcu:v1:export`, see "Export"). Both migrations can be dropped
  once nobody is likely to still have the old values.

### Ranks and notes

- `ranks` lists the places of a leaderboard, best first, and the tier each one gets:
  `[{ "top": 3, "tier": "golden", "shiny": true }, { "top": 25, "tier": "normal" }]`.
  `top` is the last place that gets it, so the second entry is places 4 to 25. An
  entry with no `tier` is a place whose tier is not recorded.
- A board with the word "Clan" in its name ranks clans, and its places read "Top 3
  clans".
- `note` is a short remark such as `"500K Robux"`. It stays in English.
- The pet card lists all of them, the grid's hover card only the places of the tile's
  tier, and the list has them in the Source cell's tooltip. Sorting and the Source
  menu use `source` alone, so a board is one entry. Search finds "top 25" and notes.
- Exported lists write the board with its last place ("Top 25 Total Acorns"), as they
  did when the place was part of the source.
- `tools/validate.py` rejects a `source` that starts with a place.

### Slugs

- Progress is stored per pet slug and variant id, never by position, so
  reordering or inserting pets is safe.
- A slug must never change. Renaming a pet means changing `name` and keeping
  the slug (Straw Golem keeps `straw-dragon`). `validate.py` fails on drift;
  `--accept` updates the lock only for an intentional change.
- The API import matches pets by display name (lowercase, letters and digits
  only), so renaming a pet changes what it matches. `IGNORED_KEYS` in
  `assets/js/api-import.js` lists in-game pets the tracker deliberately omits.
- Slugs are the name lowercased with runs of other characters turned into
  hyphens (`tools/xlsx_to_json.py` and `tools/add_new_pets.py` use the same rule),
  but only new pets get a generated slug. Three legacy slugs differ from that rule
  and must stay as they are: `fueldroid`, `obsidiant-bat`, `straw-dragon`.

## Tools

| Tool | Role |
|---|---|
| `tools/add_new_pets.py` | Adds new API pets, fills blank `clicks`, downloads icons. Dry run unless `--write`. |
| `tools/validate.py` | Checks `pets.json`, `releases`, slug drift (`tools/slugs.lock`) and `pet-images.json`. `npm run check`. |
| `tools/check_locales.py` | Checks `data/locales/` against the texts the site uses. `--list` prints them. `npm run check`. |
| `tools/hatch_sources.py` | Collects each rare pet's egg from the game's hatch feed, so a new pet's source can be filled in. Polls only while it runs. |
| `tools/xlsx_to_json.py` | One-time import from the original spreadsheet. Do not re-run it against a newer export; it would discard hand edits. |

## Weekly update workflow

1. `python tools/add_new_pets.py` to preview: new pets, blank `clicks` it can
   fill, and how many icons it would download. Nothing is written.
2. `python tools/add_new_pets.py --update N --title "Event name" --write` to apply
   it. `--update` is required when there are new pets; `--title` and `--date` only
   matter for an update that `releases` does not have yet. Icons need Pillow
   (`pip install pillow`); `--skip-images` leaves them alone.
3. Finish by hand in `data/pets.json`: new pets are appended to the end of their
   tab with `source: null`, so set the source and move each pet into its in-game
   position. Neither is available from the API; the dry run lists the source from
   the hatch feed where one is known (`tools/hatch_sources.py`). Add a tab to `categories` first if
   the tool reported a currency with no tab.
4. `python tools/validate.py` (or `npm run check`).
5. Add an entry to `data/updates.json`. Entries are named by update number, for
   example "Update 80: Fall Event Part 2".
6. Commit.
7. Push. CI deploys.

## Adding pets from the API (`tools/add_new_pets.py`)

Runs three steps in order: add new pets, fill blank `clicks`, fetch icons.

- **Existing pets are read-only.** It never changes the slug, name, source, rarity,
  variants or position of a pet already in `pets.json`, and never overwrites a
  filled `clicks`. Before writing, it compares the result with the original and
  aborts unless the only differences are appended pets and blank `clicks` now
  filled (`check_untouched`). It also refuses to write if re-serializing
  `pets.json` would reformat it. This is what protects saved progress, which is
  keyed by slug and variant.
- **New pet** means an API name with no match in `pets.json` (case and
  punctuation ignored) that is not in `IGNORED_KEYS`; the tool reads that list out
  of `assets/js/api-import.js`, so there is one list.
- **Tab:** `world1` to `world4` and `exclusives` as the API says. API category
  `limited` is split by `multipliers.special.name`, hyphenated to a tab id
  (`candyCorns` is `candy-corns`; `summerShells` is `shells` through
  `CURRENCY_TAB`). No currency means `no-currency`. A missing category, or a
  currency with no tab, is reported and the pet is not added.
- **Variants:** the API's image slot count, 3 for normal, golden and toxic, 4 to
  add galaxy. This agreed with all 1,347 pets when written.
- **Rarity** is the API's, capitalized. **Slug** collisions are reported.
- **Clicks** for the new pet follow the rule under "Clicks". A base past the last
  suffix is reported and left blank.
- **Icons:** 420 px thumbnails from the Roblox thumbnails API, scaled to 192 px
  and saved as WebP (quality 60). Valid files already on disk are skipped and
  writes go through a temp file. The Roblox thumbnails API sends no CORS headers,
  which is why icons are downloaded here and served from the repo. Newly
  uploaded assets can come back pending; rerun later. Moderated assets stay
  blocked (Magic Heart and Lovely Hydra, golden) and return a generic
  placeholder, which the tool refuses to save. Failed ids are retried on every
  run, so the dry run always lists them as "to download".
- **Added:** `--update N` sets `added` on each new pet and adds a `releases` entry
  for an update that has none (the date defaults to the update's Friday).
- `--api FILE` reads a saved API response, `--skip-images` skips the icon step,
  `--no-hatches` skips the hatch feed, and `--root DIR` runs against another copy
  of the repo layout, which is how it was tested.

To extend it: a new currency tab is a new entry in `categories` and a rerun; a
base past `N` needs the next suffix added to `SUFFIXES` in the tool (and checked
against how `ui.js` sizes the clicks column).

## Clicks

For Supreme and Ultimate pets `clicks` is the API's percent (`"110%"`) and the base
is ignored. For every other pet it is the API's base as the game displays it.

The game divides the base by the suffix's power of ten as a float and cuts the
result off after two decimals, never rounding. A base of 1.16e30 therefore shows
as 1.15N (Magnet Shard, confirmed in game), 1.1e27 as 1.09O (Atomic Moth) and 3e30
as 2.99N (Production Master, Fall Shock). The suffixes are K, M, B, T, Qd, Qn, Sx,
Sp, O, N, De, Ud, DD, tdD, qdD, QnD, sxD, SpD, OcD, NvD, Vgn, UVg, DVg, TVg,
qtV, QnV, SeV, SPG, OVG (case matters). Only up to qdD has been seen in game; QnD and
above come from the user and are unconfirmed.

- The rule reproduced all 634 existing non-percent values when it was written, and
  predicted Magnet Shard before it was checked in game. It is fitted to the game's
  output, not taken from its code.
- Which pets are affected cannot be told by eye: 13 of 1,323 API pets with a base of
  1K or more (7 of them percent pets, where `clicks` shows the percent). The same
  mantissa can be affected for one pet and not another, so the value has to be
  computed. `tools/add_new_pets.py` does this.
- Values entered by hand were the game's displayed numbers, so a `clicks` that
  differs slightly from the API's clean base is expected. The tool lists existing
  values that disagree with the rule and leaves them.

## Powerful Studio API

- `GET https://public-api.powerfulstudio.xyz/rcu/v1/directories/pets`: no token, no
  pagination, about 1,350 pets. Shape:
  `{ entries: { "<Pet Name>": { rarity, category, images, multipliers } } }`.
- `images` is 3 or 4 `rbxassetid://<id>` strings in the order normal, golden, toxic,
  galaxy, with `""` where an icon is missing.
- `multipliers` is `{ base, special?: { name, amount }, percent? }`. `special` is the
  event currency and its cost; `percent` is set on Supreme and Ultimate pets.
- `category` is `world1` to `world4`, `exclusives` or `limited`; a few entries have
  none.
- There is **no source, area, order or release information**. Sources and the
  in-game order come from the maintainer. The API's entry order is unrelated to
  the game's.
- Every other `/directories/<name>` returned `{"entries":{}}`, including names that
  cannot exist, so a 200 there means nothing.
- `GET /rcu/v1/players/<roblox id>?include=index` needs an `X-Access-Token` header
  and is only called through the Worker.
- It rate limits after a burst (HTTP 429). `tools/add_new_pets.py` retries with
  `Retry-After` and otherwise exits with a message instead of a traceback.

## Code map

| File | Role |
|---|---|
| `start.js` | The page's entry: loads the language, then imports `main.js`. |
| `i18n.js`, `locale-en.js` | The languages: `t()`, number and date formats, and translating `index.html`; the English singulars (see "Languages"). |
| `i18next.js` | The i18next library, unmodified. Its version and licence are at the top of the file. |
| `main.js` | App controller: state, rendering, events, API import flow. |
| `store.js` | `localStorage` store: profiles, progress, API links, per-profile filters and tab. |
| `data.js` | Loads and indexes `pets.json`; `sourceOptions` builds the Source menu's options (shared by the page and the Export dialog). |
| `ui.js` | List view rendering, plus `mountMenu` and `createMenu`, the drop-downs (see "Drop-down menus"). |
| `list-sort.js` | The list's sort: options, stable ordering, no DOM. |
| `ranks.js` | Reads and words `ranks` and `note`. No DOM. |
| `source-kinds.js` | Classifies a source name (egg, pack, shop, leaderboard, ...); only the grid hover card's icon uses it. |
| `grid-view.js` | Grid view: windowed tile rendering, hover card. |
| `pet-card.js`, `pet-card-model.js` | The pet card dialog, and the values it works out (tier and shiny clicks, the update a pet came in). The model has no DOM. |
| `exist-counts.js` | Loads the Worker's exist counts once per visit. |
| `leaderboard.js` | The Index leaderboard card and dialog. |
| `api-import.js` | Powerful Studio API client and entry matching. |
| `export-modal.js` | Export pet list dialog: the controls, preferences and preview. |
| `export-format.js` | The export pipeline with no DOM in it: scope, filters, text and sheet formatting, TSV to CSV. Takes everything in one `ctx`, so it can be run under Node. |
| `screenshot-modal.js`, `screenshot-model.js` | Scan screenshot: the dialog, and the two ONNX models that find and match pets. |
| `help-modal.js`, `about-modal.js`, `updates-modal.js`, `settings-modal.js` | Nav dialogs, built on first open. |
| `whats-new.js` | The "What's new" popup: the newest `data/updates.json` entry, shown once (see "Startup prompts"). |
| `modal.js`, `prose-dialog.js` | Shared dialog plumbing. |
| `icons.js` | Small line icons for buttons. |
| `settings-store.js` | Settings defaults, validation and persistence. |

`localStorage` keys: `rcu:v1:profiles`, `rcu:v1:activeProfile`,
`rcu:v1:progress:<id>`, `rcu:v1:link:<id>` (API user, token, userId, username,
displayName, avatar, syncedAt), `rcu:v1:filters:<id>` and `rcu:v1:category:<id>`
(the profile's last filters, sort and tab), `rcu:v1:view`, `rcu:v1:export` and
`rcu:v1:settings`.

## Languages

Translation uses [i18next](https://www.i18next.com). The English text is the key, so the
code and `index.html` contain the English and each other language is one file,
`data/locales/<id>.json`.

- A script in the `<head>` of `index.html` picks the language: the Settings choice, else
  the browser's first supported one. It sets `<html lang>`, starts loading the file and
  hides the page until `initI18n()` is done (5 seconds at most). If the file cannot be
  loaded, the page is in English.
- Modules look texts up while they load, so `start.js` imports `main.js` only after the
  language is ready. Changing the language in Settings reloads the page.
- `translatePage()` translates the text, `aria-label`, `title` and `placeholder` of
  everything in `index.html` outside `translate="no"`. A sentence with a link or bold
  words in it needs `data-i18n-rich`.
- Not translated: the site's name, names of pets, sources, categories, rarities and tiers,
  exported lists, `data/updates.json`, and the names of buttons on Roblox and the Powerful
  Studio site.
- Game terms keep the word players use, not its dictionary translation: Clicks (the
  currency) and Exists stay in English everywhere, and index, tier and tracker are
  loanwords. Russian spells those three in Cyrillic (индекс, тир, трекер), and German has
  Stufe for tier, because Tier means animal. Everyday words such as pet, rarity and source
  are translated where the language has its own common word.
- `tServer()` translates the Worker's error messages, so a new `error:` text in
  `worker/index.js` needs translations too.

To add or change a text:

1. Write it in English in the code: `t("No new pets.")`. The text must be one string
   literal; values go in placeholders, as in `t("Deleted {{name}}.", { name })`.
2. For a number that changes the wording, use `count`: `t("{{count}} pets", { count })`.
   The key is the plural; add the singular to `locale-en.js` as `"{{count}} pets_one"`.
3. If one English text needs two translations, pass a `context`. It becomes a suffix on
   the key: `t("All", { context: "matches" })` is `"All_matches"`.
4. Run `python tools/check_locales.py`. It lists the texts each language is missing and
   the ones no longer used. Update every file in `data/locales/`.

To add a language: add its file, then its id to `LANGUAGES` in `i18n.js`, to the list in
the `<head>` script of `index.html`, and to `PLURALS` in `tools/check_locales.py`. The
checker fails if the three lists differ.

## Startup prompts

One popup can open on load, at most one per visit (`showStartupPrompts` in `main.js`):

- **What's new** (`whats-new.js`): shows the newest entry of `data/updates.json`
  (newest by date; ties keep file order, so put a new same-day entry first) when its
  `id` differs from `settings.updatesSeenId`. The id is saved when the popup closes
  (x, Got it, All updates, Escape, click outside), not when it opens, so a refresh
  shows it again. A visitor with no profile is a first-time
  visitor: the id is saved and nothing is shown. Posting a new entry is all it takes
  to announce it. Give every entry a unique `id`.

The refresh icon (`#api-refresh`) is the only sync control. It is shown only for a
profile with an API link, and refreshes it.

The first-run game import is a dialog (`#onboard-dialog`) that opens on every visit
with no profile. It closes with the x, Escape, a click outside or **Skip for now**, and is
not remembered. Without a profile the page still works: Search, filters, Export pet list
(every pet counts as missing) and Scan screenshot. The profile card shows
"No profile" with an **Import from game** button (`#profile-switch`) that reopens the
dialog. A finished import closes it.

## Behavior worth knowing

- The default view is the list (`state.view`, remembered under `rcu:v1:view`). Both
  views share search, source and rarity filters and counts. The grid shows one
  variant at a time, so there the Status menu offers All pets and Missing
  (`status: "missing"`: not indexed for `gridVariant()`, so it follows the variant
  buttons) in place of Incomplete, Complete and Not indexed, and the Missing menu
  is disabled. `visiblePets()` ignores a status the current view does not offer,
  and `state.filters` keeps it, so it applies again when you switch back. Entering
  the grid clears `state.filters.missing` (`applyView`); that choice does not come
  back.
- Sort by (`list-sort.js`): the list is ordered by `state.sort`, a `{ key, dir }` set from
  the Sort by menu or the column headers (`textHead` in `ui.js`) and saved per profile in
  `rcu:v1:filters:<id>`. Every sort is stable, so ties keep the data's own (in-game)
  order, and a pet with no value goes last either way. Source ranks sources by first
  appearance in the category's list, not alphabetically, and is ignored while the Source
  column is hidden in Settings. The arrow is drawn outside the label so column widths
  do not change. The grid ignores the sort.
- Changing category keeps every filter. `visiblePets()` and the menus skip a source
  or rarity the category does not list, while `state.filters` keeps it for when
  you return. `selectCategory` clears only a Missing variant the category lacks.
- The search box matches a pet's name, its source, or its listed clicks or
  percentage (`matchesClicks` in `pet-card-model.js`: the number must be whole, so
  "10" finds 10K but not 100; "%" alone finds every percentage pet). Only the
  normal tier's value is searched. The Source menu also searches, but only among
  sources; the overlap is intended.
- Drop-down menus: Source, Rarity, Status and Missing are buttons opening a list
  drawn by the page (`mountMenu` in `ui.js`, markup in `index.html`, styles `.menu-*`
  and `.select-btn` in `styles/tailwind.css`), not native `<select>`s, so the open
  list is identical in every browser. There are no native `<select>`s left
  anywhere. Status and Missing are pick-one; Source and Rarity are `multiple` (a
  multi-select), stored as `state.filters.sources` and `state.filters.rarities`, arrays
  where empty means no filter. Each page menu has a `.select-sizer` that holds its
  width open across categories. `setOptions(options, value)` rebuilds a menu and
  is called from `renderFilters`; `setDisabled` greys one out. The "no filter" entry
  of a pick-one menu is an ordinary option with value `""`.
  - A multi-select can take `searchLabel` (a search box at the top; Enter picks the
    first match; Clear moves under it) and options with a `group` (section
    headings). The Source menu uses both: on the All tab its options are grouped by
    the tab each source first appears in (`sourceOptions` in `data.js`); on a
    single tab there are no headings. Headings are non-focusable separators and are
    hidden when a search leaves none of their rows. A row also matches a search by
    its heading, so typing a tab name lists every source under it.
  - `createMenu` builds a whole menu in JS (button, sizer, list) for dialogs that
    have no markup to mount onto: the Export dialog. `fill: true` drops the sizer so the menu takes its column's
    width; a sizer wider than the column spills into the next one.
  - Inside a `<dialog>` the list is `position: fixed` and placed from the button's
    rectangle (`place` in `mountMenu`), flipping upward near the foot of the
    window. An absolutely placed list that ran past the bottom of a scrolling dialog
    made the dialog grow a scrollbar. The check is made when the list opens, not
    when the menu is built, because the Export menus are built before they are in
    the dialog.
  - The list has `tabindex="-1"` on purpose. Pressing on a non-focusable part of it
    (a row's blank space, a heading) moves focus to the nearest focusable ancestor,
    which in a dialog is the dialog, and the menu's focus-out handler took that as
    focus leaving and closed the list. Letting the list take focus keeps it inside.
- An API import replaces a profile's pets with the in-game index. An import
  creates a profile, or replaces the pets of the existing profile for that player.
  An empty API response never clears a profile, and a refresh that resolves to a
  different Roblox user id is refused. Profiles with no API link (made before
  imports were the only way) keep their pets and have no Refresh button.
- The index is read-only. The list's boxes and the grid's tiles only display
  what the game reported; there are no click, keyboard or bulk edits.
- Export (`export-modal.js`, with `export-format.js` doing the work):
  - What goes in: List (Missing, Indexed, All), Categories, Sources and Rarities
    (multi-selects; empty means all), and Variants (checkboxes, stored as the ones
    switched off so a variant added later starts included). "Match page filters"
    instead exports the page's own `visiblePets()` for the active tab, so it cannot
    drift from the table, and hides the three menus.
  - How it looks: Show toggles for Category, Source and Rarity (defaults on, off,
    off). In text, Source and Rarity go in brackets after the name, and Category is
    a header line per category; with Category off the groups run together. Text
    always uses abbreviated tier names separated by slashes (`LIST_FORMAT`: N/G/T, not an
    option), and is always one line per pet; the sheet has
    one table or a table per category (a title row, then its own header row; the
    Category column is dropped there since the title says it).
  - Sheet versus CSV: there is one Spreadsheet format. The preview and Copy are
    tab-separated because Sheets and Excel split pasted text on tabs, not commas;
    Download converts the preview text to CSV (`tsvToCsv`) so hand edits come along,
    and prefixes a BOM so Excel reads accents correctly.
  - Options are stored under `rcu:v1:export`, separate from settings, so resetting
    settings does not clear them. Older values are migrated on load: format `tsv`
    or `csv` becomes `sheet`, scope `filtered` becomes "Match page filters", and the
    old rarity exclusions are dropped. Picks for categories, sources or rarities that
    no longer exist are pruned when the index loads, so a stale pick cannot silently
    empty the export.
  - To test the pipeline without a browser, import `export-format.js` under Node
    with `pets.json` shaped like the index (categories with `pets`, each pet
    carrying `categoryId`, plus a virtual `all` category) and call `buildExport`.

## Feature reference

### Grid view

- One tier at a time (Normal, Golden, Toxic or Galaxy), 7 pets per row, in the
  in-game order. Pets not yet indexed are dimmed.
- The hover card shows rarity, clicks, source and, for Legendary and rarer
  pets, how many of that tier exist in the game, normal and shiny together.
- Search, Source and Rarity are shared with the list. The Status menu offers
  All pets and Missing, which lists the pets not yet indexed for the tier on
  show. The Missing menu applies to List view only; in Grid view it is disabled
  and reset to No filter.
- The Grid view / List view toggle is in the category header. List view is the
  default, and the chosen view is remembered in this browser.

### List view

- A table with a box per tier. The Exists column shows the exist counts for
  every tier of a pet, shortened, with N, G, T, GAL and R labels over the
  columns.
- Sort by, beside the view buttons, orders the list by Clicks (the default,
  lowest first), Pet Name, Source, Rarity, or by exist count (the total across
  every tier, or one tier: Normal, Golden, Toxic, Galaxy, Rainbow), with an
  Ascending/Descending button. Source sorts in list order and Rarity from Common
  up. A pet with no value goes last either way.
- The Pet Name, Source, Rarity, Clicks and Exists headers, and the N, G, T, GAL
  and R labels, are buttons that set Sort by (Exists sorts by the total).
  Clicking the sorted column again reverses it. The sorted column's header
  shows an arrow (Exists for any count sort, with the sorted tier's label
  underlined).
- A pet with more than one source shows its main source plus a "+N" (hover for
  the full list). The Source filter and search match any of its sources, and the
  grid hover card lists them all.

### Pet card

- Clicking a row in the list or a pet in the grid opens a dialog for that pet.
  It shows the world, rarity, main and extra sources, listed clicks, the update
  and date the pet was added, and a table per tier with clicks, shiny clicks,
  the event currency and its shiny value (for pets that give one), exist count
  (the normal or the shiny counter, following the Base/Shiny switch) and whether
  the tier is indexed.
- A slideshow of the tier icons (thumbnails or the Left/Right keys) opens on the
  tier that was clicked.
- Golden, Toxic and Galaxy clicks and currency are the listed values times 2, 4
  and 8; a shiny is 1.5 times its tier. A Rainbow row (times 16) follows Galaxy
  for every pet that has a Galaxy tier except Supreme and Ultimate; it has no
  icon and cannot be indexed.
- Supreme and Ultimate pets list a percentage, which scales by 1.1, 1.25 and
  1.5 for Golden, Toxic and Galaxy and by 1.25 for a shiny, rounded down.
- The update and its release day (7pm UTC) come from each pet's `added` and the
  `releases` table in `data/pets.json`; a pet or update with no record shows
  "-".

### Filters

- Source, Rarity and Missing are multi-select menus: pick any number of each, or
  none for no filter. Missing lists the pets still missing any selected tier and
  applies to List view only.
- The Source menu has a search box. On the All tab it is sectioned by tab, and
  the search matches the tab name too.
- The Source, Rarity, Status and Missing menus are drawn by the page, not the
  browser, so they look and behave the same in every browser.
- Filters stay set when the category changes. A source or rarity the new
  category does not have is skipped there and comes back on return.
- Each profile remembers its category tab, its Source, Rarity, Status and
  Missing filters, and the sort, in this browser. Search text is not
  remembered. Clear filters clears the saved filters but not the tab or the
  sort. A `?category=` link overrides the remembered tab.
- `/` jumps to Search.

### Profiles and import

- The index is read-only; it comes from Import from game. Without a profile the
  page still works for Search, Export pet list and Scan screenshot.
- The first-run dialog opens on every visit that has no profile and closes with
  Skip for now. More profiles are added from Profiles > Add new profile.
- Import calls the Powerful Studio API through the Worker with a Roblox
  username and access token. An import replaces the profile's pets with the
  in-game index, so pets not in the game are removed. An empty API response
  never clears a profile.
- A new profile is named after the player's Roblox display name and cannot be
  renamed. The profile is refreshed on page load, and the Refresh button on the
  profile card re-imports on demand.
- The profile card shows the player's Roblox avatar, updated on each import and
  refresh, and how long ago the profile was last refreshed (for example
  Refreshed 3 min ago; the exact time on hover). Its progress side shows the
  overall count and percentage, and a card per tier with its count, percentage
  and how many pets are missing.

### Export pet list

- Makes a list of the pets that are missing, the ones indexed, or all of them,
  as text or as a spreadsheet.
- Filters: categories, sources and rarities (each a multi-select, none picked
  meaning all), tiers, and the List option. The Match page filters checkbox
  limits the export to the page's tab and filters. Show toggles add the category
  header, source and rarity; the default is a category header and each pet with
  its missing tiers.
- Text lists always use abbreviated tier names separated by slashes (N/G/T).
- The spreadsheet has one row per pet and a column per tier, as one table or as
  a table per category. An indexed variant is marked ✓, a missing one is left
  blank, and a tier the pet does not have shows -. A copied spreadsheet is
  tab-separated, for pasting into Google Sheets or Excel; a downloaded one is
  CSV.
- The preview is editable, and the list can be copied or downloaded. Options are
  remembered in this browser.

### Scan screenshot

- Reads screenshots of the in-game pet inventory (chosen, dropped, or pasted
  with Ctrl+V or the Paste from clipboard button, up to 12 at a time) and lists
  the pets on them in the same text format as Export pet list.
- Two small models run in the browser with ONNX Runtime: one finds each pet in
  the image, one matches it to a pet and tier. The model files (about 24 MB)
  load on the first screenshot, and screenshots are not uploaded.
- Matches are grouped by pet, one row each, with a chip per variant read (and
  how many were found) that adds it to the list or leaves it out. Pets with no
  variant in the list are dimmed.
- Select missing, shown only when there is a profile, keeps only the pet and
  variant pairs the active profile has not marked as indexed. Select all and
  Select none apply to every match. Fixing a match keeps whether it is in the
  list.
- Opening a row shows its matches, each beside the icon it was matched to. Low
  confidence matches are marked Not sure and listed first with their rows open,
  and a match can be changed by name. Pets the tracker does not list show as
  Not in the index. Scanning does not change the profile's index.

### Index leaderboard

- The game's top 100 players by pets indexed, from the public Powerful Studio
  leaderboard, with Roblox names and avatars.
- A card beside Indexing tools shows the top ten, in two columns where it fits,
  and a chip in its header with the active profile's name and rank (and count,
  when it ranks below the top ten, or "not in top 100"). See all lists all 100.
- Rows for this browser's linked profiles are tagged "You" (and highlighted in
  See all), and each count is shown as a share of the tracker's pets.
- The Worker refreshes the list every 10 minutes on a schedule, not by visits.

### What's new

- A popup shows the newest Updates entry once, when a new one is posted.
  First-time visitors do not see it. At most one popup is shown per visit.

### Settings

- Language: System, with the detected language in brackets, or one of the nine languages.
  System is the browser's first supported language, else English.
- Light, dark or auto mode, color themes, hidden columns (Source, Rarity,
  Clicks, Exists), and showing the profile name in the browser tab title (on by
  default).

## Cloudflare Worker (`worker/`)

The Powerful Studio API and Roblox's username lookup send no CORS headers, so
the browser cannot call them. `worker/index.js` makes the calls and adds the
headers. It serves three routes:

- `GET /player?user=<username or id>` with header `X-Access-Token` returns
  `{ userId, name, index }`. It also looks up the player's display name and avatar
  from their user ID.
- `GET /leaderboard` returns the saved top 100.
- `GET /exist` returns the saved exist counts.

Notes:

- It only answers the origins in `ALLOWED_ORIGINS` (the GitHub Pages site and
  `http://localhost:8765`). Change that list to host elsewhere.
- `/player` stores and logs nothing, and responses are `no-store`.
- It is deployed with `npx wrangler deploy` in `worker/`. Redeploy after any
  change to the file. `PROXY_URL` in `assets/js/api-import.js` points at the
  deployed Worker.
- The Powerful Studio API allows a short burst and then rate limits; a 429 passes
  `Retry-After` through.
- Two cron triggers in `worker/wrangler.toml` fill the KV namespace bound as
  `BOARD`; a visit only reads the saved copy. `EXIST_CRON` in `index.js` must
  match the second entry exactly.
  - Every 10 minutes: the leaderboard, with Roblox names and avatars.
  - Every 4 minutes: the exist counters, swept once per UTC day. The first run of
    the day reads the published `data/pets.json` and saves the list of Legendary
    and rarer pet tiers (a normal and a shiny counter each, about 10,000, rarest
    first). Every run then checks the next 35 or so, one request every 2 seconds,
    and saves the answers with its position in the one key `/exist` serves. A sweep
    takes about 20 hours. That is about 300 KV writes a day (free plan limit
    1,000, the leaderboard uses 144), at most 44 requests per run (limit 50) and
    about 7 API requests a minute on average (the game API allows 40).
  - A counter the game has no entry for is saved as 0. A variant missing from the
    saved counts has not been checked yet and shows a dash. A pet whose counts are
    all 0 also shows dashes, since its zeros may only mean the game's name for it
    was not matched.

## Deploying

`.github/workflows/deploy.yml` runs on every push to `main`:

1. Copy an allowlist (`index.html`, `updates.html`, `settings.html`, `sw.js`, the
   Google site-verification file, `data/`, `assets/`) into `_site`.
2. Add a `?v=<commit>` query to the stylesheets, `start.js`, `main.js` and every module import,
   because GitHub Pages caches files for about ten minutes and a stale module
   against new markup crashes boot.
3. Check the site is complete and publish.

A separate job runs `tools/validate.py` and `tools/check_locales.py`. A failure there does
not block the deploy.

`assets/pets/` holds about 5,600 192x192 WebP icons (roughly 45 MB on disk). They were PNGs
(roughly 112 MB) until the grid proved slow to load; those PNGs are still in the
repository's history. Every added icon is permanent history.

### Icon loading

- GitHub Pages serves everything with `Cache-Control: max-age=600` and that cannot be
  changed, so icons would be revalidated every ten minutes. `sw.js` (registered
  from `main.js`) serves `/assets/pets/` from a Cache Storage cache after the first
  load. Icons are named by Roblox asset id and never change under the same name; bump
  `CACHE` in `sw.js` if they are ever re-encoded. Service workers need https or
  localhost, so the cache does nothing over plain http.
- The grid renders only the rows near the scroll position (plus three above and
  below); the rest of the height is padding on `#gv-grid`. The All category is
  over a thousand pets, and a thousand image elements with a CSS silhouette
  filter made scrolling it crawl. Anything that needs every tile, such as the
  count or finding a pet, works from the pet list in
  `grid-view.js`, not from the DOM.

## Gotchas

- Browsers cache ES modules aggressively. After editing a module, fetch it with
  `{cache: "reload"}` and reload the page.
- `core.autocrlf` is on: the working tree is CRLF and the repository LF, so Git on
  Windows warns about conversion. `.gitattributes` forces LF for `.githooks/*`. A
  script that edits files by exact string match has to allow for CRLF.
- Never commit or paste a real access token. It is stored per profile in plain
  text in `localStorage`, and Settings > Erase all data removes it.
- Window height: how many rows the grid and the list show is `--gv-rows` (and `--gv-gap` for
  the tile gap), set once on `.views` in `grid-view.css`. Both views inherit it, so change it
  there only.
- Scrollbars: every scrollbar, the page's own included, shares one block in the base
  layer of `styles/tailwind.css`. Chromium and Safari get a 12px track with an inset
  pill thumb and no arrow buttons (`::-webkit-scrollbar`); Firefox gets the standard
  `scrollbar-width: thin` and `scrollbar-color`. The 12px matches the gutter `--gv-tile`
  leaves in `grid-view.css`, so change both together. Chromium ignores the
  `::-webkit-scrollbar` styles if `scrollbar-width` or `scrollbar-color` is set, which
  is why the block resets them inside `@supports`.
- Page scroll position: never empty a view and then read layout (measuring, `offsetHeight`,
  `clientHeight`) before it is refilled. The page gets shorter for that moment, the browser
  clamps `scrollY`, and it does not come back when the content does. `renderGrid` keeps the
  old tiles until `renderWindow` swaps in the new ones in one step, and `setView` holds
  `.views` at its current `min-height` while the two views swap.
