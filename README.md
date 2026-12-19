# RCU Index Tracker

A pet index tracker for **Rebirth Champions Ultimate**. Import your in-game
index and track your progress. No account; it only needs your Roblox username
and an access token.

**Open the tracker:** [paints18.github.io/rcu-index-tracker](https://paints18.github.io/rcu-index-tracker/)

---

## Features

- Grid view shows the in-game index layout: one tier at a time (Normal, Golden,
  Toxic or Galaxy), 7 pets per row, with pets not yet indexed dimmed. A hover card
  shows rarity, clicks, source and, for Legendary and rarer pets, how many of
  that tier exist in the game, normal and shiny together (refreshed daily).
  Search, Source and Rarity are shared with the list. The Status menu offers All
  pets and Missing, which lists the pets not yet indexed for the tier on show.
  The Missing menu applies to List view only; in Grid view it is disabled and
  reset to No filter. The Grid view / List view toggle is in the category header;
  List view is the default and the chosen view is remembered in this browser.
- List view is a table with a box per tier. Its Exists column shows the exist
  counts for every tier of a pet, shortened, with N, G, T, GAL and R labels over the columns. Sort by, beside the
  view buttons, orders the list by Clicks (the default, lowest first), Pet Name, Source,
  Rarity, or by exist count (the total across every tier, or one tier: Normal, Golden, Toxic, Galaxy, Rainbow), with
  an Ascending/Descending button. Source sorts in list order, Rarity from Common up;
  a pet with no value goes last either way. The Pet Name, Source, Rarity, Clicks and Exists
  headers, and the N, G, T, GAL and R labels, are buttons that set Sort by (Exists sorts
  by the total); clicking the sorted column again reverses it. The sorted column's header
  shows an arrow (Exists for any count sort, with the sorted tier's label underlined), and Grid view keeps
  the in-game order. A pet with more than one source shows its main
  source plus a "+N" (hover for the full list); the Source filter and search match any of
  its sources, and the grid hover card lists them all.
- Pet card: clicking a row in the list or a pet in the grid opens a dialog for that
  pet. It shows the world, rarity, main and extra sources, listed clicks, the update
  and date the pet was added, and a table per tier with clicks, shiny clicks, the
  event currency and its shiny value (for pets that give one), exist count (the
  normal or the shiny counter, following the Base/Shiny switch) and
  whether the tier is indexed. A slideshow of the tier icons (thumbnails or the
  Left/Right keys) opens on the tier that was clicked. Golden, Toxic and Galaxy
  clicks and currency are the listed values times 2, 4 and 8; a shiny is 1.5 times its
  tier. A Rainbow row (times 16) follows Galaxy for every pet that has a Galaxy tier
  except Supreme and Ultimate; it has no icon and cannot be indexed. Supreme and Ultimate pets list a
  percentage, which scales by 1.1, 1.25 and 1.5 for Golden, Toxic and Galaxy and by
  1.25 for a shiny, rounded down. The update and its release day (7pm UTC) come from
  each pet's `added` and the `releases` table in `data/pets.json`; a pet or update with no
  record shows "-".
- Browse by category, or filter by name, source, rarity, completion status, or
  specific missing tiers. Source, Rarity and Missing are multi-select menus: pick any
  number of each, or none for no filter. Missing lists the pets still missing any
  selected tier. The Source menu has a search box, and on the All
  tab it is sectioned by tab and the search matches the tab name too. The Source, Rarity, Status and Missing menus are
  drawn by the page, not the browser, so they look and behave the same in
  every browser. Missing applies to List view only. Filters stay set
  when you change category; a source or rarity the new category does not have is
  skipped there and comes back when you return. Each profile remembers its
  category tab, its Source, Rarity, Status and Missing filters, and the
  sort in this browser; search text is not remembered, and Clear filters clears
  the saved filters but not the tab or the sort. A ?category= link overrides the remembered tab.
- The index is read-only; it comes from Import from game.
- `/` jumps to Search.
- Game import dialog on every visit without a profile, dismissible with Skip for
  now; the tracker works without a profile for Search, Export pet list and Scan
  screenshot.
- Multiple profiles, each with its own index.
- Import from the game (via the Powerful Studio API) with a Roblox username and
  access token, from the first-run screen, Profiles > Add new profile, or the
  Refresh button on the profile card of a profile that is not linked yet. A visitor with profiles but none linked sees a one-time
  dialog offering the import. An import replaces the profile's pets with the
  in-game index, so pets not in the game are removed. Linking a profile that has pets asks for confirmation first, and
  an empty API response never clears a profile. Linked profiles refresh on page
  load, and the Refresh button on the profile card re-imports on demand.
- A new profile is named after the player's Roblox display name and cannot be renamed. The profile
  card shows the linked player's Roblox avatar, updated on each import and
  refresh, and how long ago the profile last synced (for example Synced 3 min
  ago; the exact time on hover).
- The profile card's progress side shows the overall count and percentage, and
  a card per tier with its count, percentage and how many pets are missing.
- Export pet list makes a list of the pets you're missing, the ones indexed, or all of them,
  as text (for Discord or notes) or as a spreadsheet, for trading or paying
  someone to index for you. Filters: categories, sources and rarities (each
  a multi-select, none picked meaning all), tiers, and the List option. A
  checkbox, Match page filters, limits the export to the page's tab and
  filters. Show toggles add the category header, source and rarity; the
  default is a category header and each pet with its missing tiers. Text
  lists always use abbreviated tier names separated by slashes (N/G/T). The spreadsheet has one row per pet and a column per tier,
  as one table or as a table per category. An indexed variant is marked ✓, a
  missing one is left blank, and a tier the pet does not have shows -. A
  copied spreadsheet is tab-separated, for pasting into Google Sheets or
  Excel; a downloaded one is CSV. The preview is editable, and the list can be
  copied or downloaded. Options are remembered in this browser.
- Scan screenshot reads screenshots of the in-game pet inventory (chosen,
  dropped or pasted, up to 12 at a time) and lists the pets on them in the same
  text format as Export pet list. Two small models run in the browser with ONNX
  Runtime: one finds each pet in the image, one matches it to a pet and tier. The
  model files (about 24 MB) load on the first screenshot, and screenshots are
  not uploaded. Matches are grouped by pet, one row each, with a chip per
  variant read (and how many were found) that adds it to the list or leaves it out.
  Opening a row shows its matches, each beside the icon it was matched to; low
  confidence matches are marked Not sure and listed first with their rows open,
  and a match can be changed by name. Pets the tracker does not list show as
  Not in the index. It does not change the profile's index.
- Index leaderboard: the game's top 100 players by pets indexed, from the
  public Powerful Studio leaderboard, with Roblox names and avatars. A card
  beside Indexing tools shows the top ten, in two columns where it fits, and a
  chip in its header with the active profile's name and rank (and count, when
  it ranks below the top ten, or "not in top 100"); See all lists all 100.
  Rows for this browser's linked profiles are tagged "You" (and highlighted in
  See all), and each count is shown as a share of the tracker's pets. The list is
  refreshed every 10 minutes on a schedule, not by visits.
- A "What's new" popup shows the newest Updates entry once, when a new one is
  posted. First-time visitors do not see it. At most one popup is shown per
  visit.
- Light/dark mode, colour themes, and the ability to hide unused columns
  (Source, Rarity, Clicks, Exists). Not-indexed pets in grid view are shown dimmed. An
  option to show the profile name in the browser tab title (on by default) is also available in
  Settings.

## Data

Progress is stored locally in the browser. There is no account and no
database, so progress does not leave your browser. Each browser fills its own
index from the game import.

The import from game sends the Roblox username
and access token entered to a Cloudflare Worker (`worker/index.js`), which
forwards them to the Powerful Studio API and Roblox's username lookup, and
looks up the player's display name and avatar from their user ID. The
Worker does not store or log them. The username and token are kept in the
browser's local storage so a linked profile can refresh on page load.

The leaderboard is read from the same Worker, which fetches the game's public
list and looks up Roblox names and avatars on a 10-minute schedule. A visit
only reads the Worker's saved copy. No profile data is sent; the rank shown
for a profile is worked out in the browser.

Exist counts come from the same Worker, which reads the game's public exist
counters (normal and shiny) for every Legendary and rarer pet tier once a day.
The hover card, the card and the list view load the Worker's saved copy once per visit and send no
profile data.

## Development

- `npm run build` compiles `styles/tailwind.css` to `assets/styles.css`. The
  compiled file is committed and must be rebuilt after changing classes.
  `assets/grid-view.css` is hand-written.
- `npm run check` (`python tools/validate.py`) validates `data/pets.json`.
- A pet's `source` in `data/pets.json` is its main source. A pet with others lists them in an
  optional `extraSources` array of strings (not repeating `source`).
- A pet's `added` in `data/pets.json` is the one update it came out in, a key of the top-level
  `releases` table (`91`, `"launch"`). `releases` maps each key to
  `{ date, title? , label? }`: the release day (`YYYY-MM-DD`), the update's name, and a fixed
  label for a release that is not a numbered update ("Launch", "City Update"). A pet with no
  `added` is allowed. `tools/validate.py` checks that every `added` key exists in `releases`.
  The "updated" date in About is the newest release day in `releases`.
- Per-pet fields in `data/pets.json`: `slug`, `name`, `source`, `extraSources`, `rarity`,
  `clicks`, `currency` (`{ name, amount }`, event pets only), `added`, `variants`. The other
  tiers' clicks and currency, the shiny figures and the Rainbow tier are computed from
  `clicks` and `currency` (`assets/js/pet-card-model.js`) and are not stored. Exist counts and
  the leaderboard are served by the Worker from KV.
- `npm run serve` serves the site at `http://localhost:8765`.
- `python tools/add_new_pets.py` is a dry run that lists pets in the API that are
  not in `data/pets.json`, and blank `clicks` it can fill. With `--write` it
  appends new pets to the end of their tab (source left blank, `added` set from
  `--update N` (one update), which is required when there are new pets; `--title` and `--date` fill a
  new `releases` entry), fills blank `clicks`,
  downloads grid icons as WebP into `assets/pets/`, and writes
  `data/pet-images.json`. It never changes a pet that is already in the file other
  than filling a blank `clicks`. Icons need Pillow (`pip install pillow`);
  `--skip-images` leaves them alone.
- `sw.js` is a service worker that caches the pet icons in the visitor's browser,
  because GitHub Pages only lets files be cached for ten minutes.
- `worker/` holds the Cloudflare Worker used by the API import (`/player`),
  the leaderboard (`/leaderboard`) and exist counts (`/exist`). It allows requests from
  `https://paints18.github.io` and `http://localhost:8765`; change
  `ALLOWED_ORIGINS` in `worker/index.js` to host elsewhere, and redeploy it
  after editing (`npx wrangler deploy` in `worker/`). A cron trigger in
  `worker/wrangler.toml` refreshes the leaderboard every 10 minutes into the
  KV namespace bound as `BOARD`; `/leaderboard` only reads that copy. A second
  cron trigger (every 4 minutes) sweeps the exist counters into the same namespace
  once per UTC day: the first run of the day reads the published `data/pets.json` and
  saves the list of Legendary and rarer pet tiers (a normal and a shiny counter each,
  about 10,000, rarest first); every run then checks the next 35 or so, one request
  every 2 seconds, and saves the answers with its position in the one key `/exist`
  serves. A sweep takes about 20 hours. That is about 300 KV writes a day (free plan
  limit 1,000, the leaderboard uses 144), at most 44 requests per run (limit 50) and
  about 7 API requests a minute on average (the game API allows 40).
  A counter the game has no entry for is saved as 0; a variant missing from the
  saved counts has not been checked yet and shows a dash. A pet whose counts are
  all 0 also shows dashes, since its zeros may only mean the game's name for it was
  not matched.
- `.github/workflows/deploy.yml` publishes `index.html`, `updates.html`,
  `settings.html`, `sw.js`, the Google site-verification file, `data/` and `assets/`,
  and adds a `?v=<commit>` tag to every stylesheet and script URL.

## Reporting problems

This tracker is updated manually. If a pet is missing or listed wrong, or
you have feedback, contact **paints** in the Powerful Studio Discord.

---

Not affiliated with Rebirth Champions Ultimate or Roblox.
