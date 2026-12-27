# RCU Index Tracker

A pet index tracker for **Rebirth Champions Ultimate**. Import your in-game
index and track your progress. No account; it only needs your Roblox username
and an access token.

**Open the tracker:** [paints18.github.io/rcu-index-tracker](https://paints18.github.io/rcu-index-tracker/)

---

## Features

- Import from game: copies your pet index into the tracker from your Roblox
  username and an access token. Refresh updates the profile later.
- Multiple profiles, each with its own index and progress. A profile card shows
  the player's Roblox avatar, the overall count and a count per tier.
- Grid view shows the in-game index layout, one tier at a time, with pets you
  have not indexed dimmed. List view is a table with a box per tier.
- Sort by clicks, pet name, source, rarity or exist count in List view.
- Click a pet for its details: world, rarity, sources, clicks per tier, event
  currency, exist counts and when it was added.
- Search and filter by category, name, source, rarity, status or missing tiers.
  Filters are remembered per profile. Press `/` to jump to Search.
- Exist counts: how many of each pet exist in the game, for Legendary and rarer
  pets. Updated daily.
- Export pet list: makes a list of the pets you are missing, the ones indexed,
  or all of them, as text for Discord or notes, or as a spreadsheet. Useful for
  trading or paying someone to index for you.
- Scan screenshot: reads pet names from screenshots of your pet inventory. It
  runs in your browser, and screenshots are never uploaded. Select missing picks
  only the pets you have not indexed.
- Index leaderboard: the game's top 100 players by pets indexed, with your
  profile's rank.
- Light, dark and auto mode, color themes, hideable columns and an optional
  profile name in the browser tab title.
- Nine languages: English, German, Spanish, French, Indonesian, Polish,
  Brazilian Portuguese, Russian and Vietnamese. The site uses the browser's
  language, and Settings can change it. Names of pets, sources, categories,
  rarities and tiers, exported lists and update notes are in English.
- Search, Export pet list and Scan screenshot work without a profile.

## Importing from the game

1. Open the tracker and choose Import from game.
2. Get an access token at
   [rcu.powerfulstudio.xyz/access-tokens](https://rcu.powerfulstudio.xyz/access-tokens)
   with the Index scope.
3. Enter your Roblox username and the token.

The index is read-only. It always comes from the game, so Refresh replaces the
profile's pets with your current in-game index.

## Data and privacy

- Progress is stored in your browser. There is no account and no database.
- Import sends your Roblox username and access token to a Cloudflare Worker
  (`worker/index.js`). The Worker forwards them to the Powerful Studio API and
  Roblox's username lookup, and does not store or log them.
- The username and token are kept in your browser's local storage so a profile
  can refresh when the page loads.
- The leaderboard and exist counts are read from the same Worker. No profile
  data is sent with those requests.
- Scan screenshot runs two small models in your browser. They load on first use
  (about 24 MB).

## Reporting problems

This tracker is updated manually. If a pet is missing or listed wrong, or you
have feedback, contact **paints** in the Powerful Studio Discord.

## Development

See [DEVELOPMENT.md](DEVELOPMENT.md).

---

Not affiliated with Rebirth Champions Ultimate or Roblox.
