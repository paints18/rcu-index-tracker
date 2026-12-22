/**
 * CORS proxy for the RCU Index Tracker's "Import from game" feature.
 *
 * Browsers will not let the tracker call public-api.powerfulstudio.xyz or
 * Roblox's username lookup directly: neither sends CORS headers. This Worker
 * makes those calls on the browser's behalf and adds the headers.
 *
 *   GET /player?user=<roblox username or numeric id>
 *       header: X-Access-Token
 *       -> { userId, name, displayName, avatar, index: ["100mballoon:1", ...] }
 *       name is the Roblox username; displayName and the avatar URL are null
 *       when Roblox did not answer in time.
 *
 *   GET /leaderboard
 *       -> { fetchedAt, stale, entries: [{ id, value, name, avatar }] }
 *       The game's public top 100 by variants indexed, best first, with each
 *       player's Roblox name and avatar URL (null when not known).
 *
 *   GET /exist
 *       -> { fetchedAt, counts, shiny }, each { [slug]: { [variant]: count } }
 *       How many of each pet variant exist in the game (`counts`) and how many
 *       of those are shiny (`shiny`), for Legendary and rarer pets (the game
 *       keeps no counter below Legendary). Every counter is refreshed once a
 *       day. A variant the game has no entry for is 0; one not in the maps has
 *       not been checked yet.
 *
 * The token is forwarded upstream as a header and is never stored, cached or
 * logged. Only the tracker's own origins may call it, except that GET /exist,
 * which holds public counts only, also answers a caller that sends no Origin (a
 * server such as the RCU Index Helper bot; a web page always sends one).
 *
 * The leaderboard and the exist counts are public data, refreshed only by the
 * Worker's cron triggers (see wrangler.toml) and saved in the BOARD KV
 * namespace. A visit only reads those copies: no request from a browser ever
 * reaches the game API or Roblox.
 */

const API = "https://public-api.powerfulstudio.xyz";
const ROBLOX_USERS = "https://users.roblox.com/v1/usernames/users";
const ROBLOX_PROFILE = "https://www.roblox.com/users/profile";
const BOARD_URL = `${API}/rcu/v1/leaderboards/indexCollected?pageSize=100`;
const ROBLOX_USERS_BY_ID = "https://users.roblox.com/v1/users";
const ROBLOX_AVATARS = "https://thumbnails.roblox.com/v1/users/avatar-headshot";

const ALLOWED_ORIGINS = new Set([
  "https://paints18.github.io",
  "http://localhost:8765",
  "http://127.0.0.1:8765",
]);

const MAX_TOKEN_LENGTH = 200;
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const TIMEOUT_MS = 10_000;
/** The display name and avatar sent with /player are extras: never worth a long wait. */
const PROFILE_LOOKUP_TIMEOUT_MS = 3_000;
const DEFAULT_RETRY_AFTER = 60;
const MAX_RETRY_AFTER = 3600;

/**
 * The cron refreshes every 10 minutes; a copy older than this means at least two
 * refreshes in a row failed, and is marked stale.
 */
const BOARD_STALE_MS = 25 * 60_000;
/** How long one Worker instance reuses the KV copy before reading it again. */
const BOARD_MEMORY_MS = 60_000;
/** Names and avatars change rarely; each is looked up again after this. */
const PROFILE_TTL_MS = 24 * 60 * 60_000;
/** How long browsers may reuse a /leaderboard response. */
const BOARD_MAX_AGE_S = 300;
const BOARD_KV_KEY = "leaderboard";

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "X-Access-Token",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Expose-Headers": "Retry-After",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function reply(origin, status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(origin),
      ...extra,
    },
  });
}

/** Retry-After as whole seconds, whatever the upstream sent (it may be a date or junk). */
function retryAfterSeconds(value) {
  const wait = Math.ceil(Number(value));
  if (!value?.trim() || !Number.isFinite(wait) || wait < 1) return String(DEFAULT_RETRY_AFTER);
  return String(Math.min(wait, MAX_RETRY_AFTER));
}

/** The id goes into the upstream URL path, so only a plain positive integer is accepted. */
const USER_ID_RE = /^[1-9]\d{0,19}$/;

/** Username lookup through Roblox's users API. Resolves to { id, name }, or null when no such user. */
async function lookupByUsersApi(username) {
  const res = await fetch(ROBLOX_USERS, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernames: [username], excludeBannedUsers: false }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 429) throw Object.assign(new Error("roblox 429"), { rateLimited: true });
  if (!res.ok) throw new Error(`roblox ${res.status}`);

  const found = (await res.json())?.data?.[0];
  const id = String(found?.id ?? "");
  return USER_ID_RE.test(id) ? { id, name: typeof found.name === "string" ? found.name : null } : null;
}

/**
 * Username lookup through the roblox.com profile redirect, which answers with a
 * 302 to /users/<id>/profile, or to /request-error?code=404 for an unknown name.
 * It is a different service from the users API, so it is tried when that one
 * refuses. Resolves to { id, name: null }, or null when no such user.
 */
async function lookupByProfileRedirect(username) {
  const res = await fetch(`${ROBLOX_PROFILE}?username=${encodeURIComponent(username)}`, {
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const location = res.status >= 300 && res.status < 400 ? res.headers.get("Location") : null;
  if (!location) throw new Error(`roblox profile ${res.status}`);

  const target = new URL(location, ROBLOX_PROFILE);
  const id = target.pathname.match(/^\/users\/(\d+)\/profile\/?$/)?.[1];
  if (id && USER_ID_RE.test(id)) return { id, name: null };
  if (target.pathname === "/request-error" && target.searchParams.get("code") === "404") return null;
  throw new Error(`roblox profile redirect to ${target.pathname}`);
}

/**
 * Resolve a username to { id, name }, or pass a numeric id straight through.
 *
 * Roblox rate limits the users API by IP, and Workers call out from addresses
 * shared with every other Worker, so that API refuses most lookups from here
 * with a 429 even at one request an hour. The profile redirect is the fallback.
 * When both fail, the users API's error is the one thrown.
 */
async function resolveUser(input) {
  if (/^\d{1,20}$/.test(input)) return { id: input, name: null };
  if (!USERNAME_RE.test(input)) return null;

  let primaryError;
  try {
    return await lookupByUsersApi(input);
  } catch (error) {
    primaryError = error;
  }
  try {
    return await lookupByProfileRedirect(input);
  } catch {
    throw primaryError;
  }
}

/* ------------------------------------------------------------------ */
/* leaderboard                                                         */
/* ------------------------------------------------------------------ */

/**
 * This instance's copy of the KV value: { fetchedAt, entries: [{ id, value }],
 * profiles: { [id]: { name, avatar, at } } }, and when it was read.
 */
let board = null;
let boardReadAt = 0;

/** The game's top list as [{ id, value }], best first. Throws when it cannot be read. */
async function fetchTopList() {
  const res = await fetch(BOARD_URL, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`leaderboard ${res.status}`);
  const body = await res.json();
  if (!Array.isArray(body)) throw new Error("leaderboard: not a list");
  const entries = body
    .map((row) => ({ id: String(row?.id ?? ""), value: Number(row?.value) }))
    .filter((row) => USER_ID_RE.test(row.id) && Number.isFinite(row.value) && row.value >= 0);
  if (!entries.length) throw new Error("leaderboard: empty");
  return entries;
}

/** A display name as shown: trimmed, no control characters, at most 32 characters. */
function cleanDisplayName(value) {
  if (typeof value !== "string") return null;
  const name = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return name && name.length <= 32 ? name : null;
}

/**
 * Roblox users for up to 100 ids, in one request:
 * Map(id -> { name, displayName }), either of which may be null.
 */
async function lookupUsers(ids, timeout = TIMEOUT_MS) {
  const res = await fetch(ROBLOX_USERS_BY_ID, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ userIds: ids.map(Number), excludeBannedUsers: false }),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`roblox users ${res.status}`);
  const users = new Map();
  for (const user of (await res.json())?.data ?? []) {
    const id = String(user?.id ?? "");
    if (!USER_ID_RE.test(id)) continue;
    users.set(id, {
      name: typeof user.name === "string" && USERNAME_RE.test(user.name) ? user.name : null,
      displayName: cleanDisplayName(user.displayName),
    });
  }
  return users;
}

/** Roblox usernames for up to 100 ids, in one request: Map(id -> name). */
async function lookupNames(ids) {
  const names = new Map();
  for (const [id, user] of await lookupUsers(ids)) if (user.name) names.set(id, user.name);
  return names;
}

/** Avatar image URLs for up to 100 ids, in one request: Map(id -> url). */
async function lookupAvatars(ids, { size = "48x48", timeout = TIMEOUT_MS } = {}) {
  const query = new URLSearchParams({ userIds: ids.join(","), size, format: "Png", isCircular: "false" });
  const res = await fetch(`${ROBLOX_AVATARS}?${query}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`roblox thumbnails ${res.status}`);
  const urls = new Map();
  for (const item of (await res.json())?.data ?? []) {
    const id = String(item?.targetId ?? "");
    const url = typeof item?.imageUrl === "string" ? item.imageUrl : "";
    // Only Roblox's own image CDN: the URL ends up in an <img> on the tracker.
    if (USER_ID_RE.test(id) && item.state === "Completed" && url.startsWith("https://tr.rbxcdn.com/")) urls.set(id, url);
  }
  return urls;
}

/**
 * Fetch the list, then fill in names and avatars for players without a
 * recent one. A failed lookup keeps whatever was known and is tried again on the
 * next refresh; only a failed list fetch fails the refresh.
 */
async function refreshBoard(previous, now) {
  const entries = await fetchTopList();
  const known = previous?.profiles ?? {};
  const profiles = {};
  for (const { id } of entries) if (known[id]) profiles[id] = { ...known[id] };

  const stale = (key) => entries
    .map((e) => e.id)
    .filter((id) => !profiles[id]?.[key] || now - (profiles[id].at?.[key] ?? 0) > PROFILE_TTL_MS);
  const needNames = stale("name");
  const needAvatars = stale("avatar");

  const [names, avatars] = await Promise.allSettled([
    needNames.length ? lookupNames(needNames) : new Map(),
    needAvatars.length ? lookupAvatars(needAvatars) : new Map(),
  ]);
  const merge = (result, key) => {
    if (result.status !== "fulfilled") {
      console.warn(`leaderboard: ${key} lookup failed: ${result.reason?.message}`);
      return;
    }
    for (const [id, value] of result.value) {
      const profile = (profiles[id] ??= { name: null, avatar: null, at: {} });
      profile[key] = value;
      profile.at = { ...profile.at, [key]: now };
    }
  };
  merge(names, "name");
  merge(avatars, "avatar");

  return { fetchedAt: now, entries, profiles };
}

/**
 * The cron trigger's job: fetch the list and save it to KV. A failure leaves
 * the saved copy as it was, for the next run to replace.
 */
async function scheduledRefresh(env) {
  if (!env?.BOARD) {
    console.warn("leaderboard: no BOARD KV namespace bound; nothing to refresh");
    return;
  }
  let previous = null;
  try {
    previous = await env.BOARD.get(BOARD_KV_KEY, "json");
  } catch (error) {
    console.warn(`leaderboard: KV read failed: ${error.message}`);
  }
  let fresh;
  try {
    fresh = await refreshBoard(previous, Date.now());
  } catch (error) {
    console.warn(`leaderboard: refresh failed, keeping the saved copy: ${error.message}`);
    return;
  }
  await env.BOARD.put(BOARD_KV_KEY, JSON.stringify(fresh));
}

/** The saved copy, or null when the cron has not filled KV yet. Never calls upstream. */
async function readBoard(env) {
  const now = Date.now();
  if (board && now - boardReadAt < BOARD_MEMORY_MS) return board;
  if (!env?.BOARD) return board;
  try {
    const saved = await env.BOARD.get(BOARD_KV_KEY, "json");
    if (saved && Array.isArray(saved.entries)) {
      board = saved;
      boardReadAt = now;
    }
  } catch (error) {
    console.warn(`leaderboard: KV read failed: ${error.message}`);
  }
  return board;
}

async function leaderboardResponse(origin, env) {
  const current = await readBoard(env);
  if (!current) {
    return reply(origin, 503, { error: "The leaderboard is not ready yet. Try again in a few minutes." });
  }
  const stale = Date.now() - current.fetchedAt > BOARD_STALE_MS;
  const entries = current.entries.map(({ id, value }) => ({
    id,
    value,
    name: current.profiles?.[id]?.name ?? null,
    avatar: current.profiles?.[id]?.avatar ?? null,
  }));
  return reply(
    origin,
    200,
    { fetchedAt: current.fetchedAt, stale, entries },
    { "Cache-Control": `max-age=${BOARD_MAX_AGE_S}` },
  );
}

/* ------------------------------------------------------------------ */
/* exist counts                                                        */
/* ------------------------------------------------------------------ */

/*
 * The game API answers one counter per request and allows 40 requests a minute.
 * Every Legendary-or-rarer pet variant has two counters, normal and shiny (the
 * descriptors "slug:tier" and "slug:tier:s"): about 10,000 in all. They are all
 * checked once a day, at a gentle pace:
 *
 *   - EXIST_CRON fires every 4 minutes, all day.
 *   - The first run of a UTC day reads the tracker's pets.json and saves the list
 *     of what to check, rarest first, and how many to check per run.
 *   - Every run checks the next `batch` entries of the list, one request every
 *     2 seconds (at most 30 a minute while it runs, with minutes of rest after),
 *     and saves the answers and the position reached together, in the one KV key
 *     that /exist serves. A run that finds the list done does nothing; a sweep
 *     takes about 20 hours, so the rest of the day is idle.
 *
 * Limits, with the free plan's in brackets: one KV write per run and about 300
 * runs a day, plus the leaderboard's 144 (1,000 a day); at most 45 outgoing
 * requests per run (50); one small KV read for the list and one for the counts
 * (100,000 reads a day); about 7 requests a minute on average against the API's
 * 40. Nothing here depends on another run having just finished: the position is
 * saved with the counts, so a missed run only delays the sweep. A counter the game
 * has no entry for (404) is saved as 0, so a count that is absent means not checked yet.
 */

/** The cron trigger in wrangler.toml; it must match exactly. */
const EXIST_CRON = "*/4 * * * *";
const PETS_URL = "https://paints18.github.io/rcu-index-tracker/data/pets.json";
const EXIST_URL = `${API}/rcu/v1/exist/`;
/** The game keeps no exist counter for these rarities. */
const EXIST_SKIPPED_RARITIES = new Set(["Common", "Uncommon", "Rare", "Epic"]);
/** Sweep order, rarest first. A rarity not listed here (a new one) goes first. */
const EXIST_RARITY_ORDER = ["Ultimate", "Supreme", "Mysterious", "Exclusive", "Divine", "Secret", "Eternal", "Mythical", "Legendary"];
/** Variant ids in pets.json, in the API's tier order (tier 1 = normal). */
const EXIST_VARIANTS = ["normal", "golden", "toxic", "galaxy", "rainbow"];
/** Tier 5 is not in pets.json: it is checked for every pet with a galaxy tier except these rarities, which stop at galaxy. */
const EXIST_NO_RAINBOW = new Set(["Supreme", "Ultimate"]);
/** The sweep is planned to take this many of the 360 runs a day, leaving the rest spare for failures. */
const EXIST_PLANNED_RUNS = 300;
/** Counters checked per run at most: 40 requests at EXIST_SPACING_MS is 80 seconds of the 4 minutes. */
const EXIST_MAX_BATCH = 40;
/** One request is started this often; a request itself takes 1 to 2 seconds. */
const EXIST_SPACING_MS = 2000;
/** No new request is started after this long, so a run ends well before the next one starts. */
const EXIST_RUN_BUDGET_MS = 100_000;
/** Outgoing requests per run, retries included; with pets.json that is under the free plan's 50. */
const EXIST_MAX_REQUESTS = 44;
const EXIST_MAX_RETRY_WAIT_MS = 5_000;
const EXIST_LIST_KEY = "exist:list";
const EXIST_KV_KEY = "exist";
/** How long one Worker instance reuses the KV copy before reading it again. */
const EXIST_MEMORY_MS = 5 * 60_000;
/** How long browsers may reuse a /exist response. */
const EXIST_MAX_AGE_S = 300;
const DESCRIPTOR_RE = /^[a-z0-9]{1,60}:[1-5](:s)?$/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const squash = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Every Legendary-or-rarer pet in pets.json as [slug, key, tiers], rarest first
 * and otherwise in pets.json order. `key` is the API's name for the pet
 * ("lovelyphoenix") and `tiers` the digits of the tiers to check ("1234"); each
 * tier has a normal and a shiny counter, see sliceItems.
 */
function existPets(pets) {
  const seen = new Set();
  const found = [];
  const rank = (rarity) => EXIST_RARITY_ORDER.indexOf(rarity);
  for (const category of pets?.categories ?? []) {
    for (const pet of category?.pets ?? []) {
      if (!pet?.slug || seen.has(pet.slug) || EXIST_SKIPPED_RARITIES.has(pet.rarity)) continue;
      seen.add(pet.slug);
      const key = squash(pet.name);
      const rainbow = !EXIST_NO_RAINBOW.has(pet.rarity) && pet.variants?.includes("galaxy");
      const variants = rainbow ? [...pet.variants, "rainbow"] : pet.variants;
      const tiers = (variants ?? [])
        .map((variant) => EXIST_VARIANTS.indexOf(variant) + 1)
        .filter((tier) => tier && DESCRIPTOR_RE.test(`${key}:${tier}:s`))
        .join("");
      if (tiers) found.push({ pet: [pet.slug, key, tiers], rank: rank(pet.rarity) });
    }
  }
  // Array sort is stable, so pets of one rarity keep their pets.json order.
  return found.sort((a, b) => a.rank - b.rank).map((entry) => entry.pet);
}

/** How many counters the list holds: a normal and a shiny one per tier. */
const countItems = (pets) => pets.reduce((sum, [, , tiers]) => sum + tiers.length * 2, 0);

/**
 * `count` counters of the list starting at counter number `start`, as
 * [slug, descriptor]. Each tier gives its normal counter ("lovelyphoenix:1")
 * and then its shiny one ("lovelyphoenix:1:s").
 */
function sliceItems(pets, start, count) {
  const items = [];
  let index = 0;
  for (const [slug, key, tiers] of pets) {
    const size = tiers.length * 2;
    if (index + size > start) {
      for (let i = Math.max(0, start - index); i < size && items.length < count; i += 1) {
        items.push([slug, `${key}:${tiers[i >> 1]}${i & 1 ? ":s" : ""}`]);
      }
    }
    index += size;
    if (items.length >= count) break;
  }
  return items;
}

/**
 * The first run of a UTC day: save that day's list, and return it. `sweep`
 * identifies the day. When pets.json cannot be read the last list is reused for
 * the day; with no list at all this throws.
 */
async function prepareExist(env, sweep, previous) {
  let list;
  try {
    const res = await fetch(PETS_URL, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`pets.json ${res.status}`);
    const pets = existPets(await res.json());
    if (!pets.length) throw new Error("pets.json: no pets to check");
    const total = countItems(pets);
    const batch = Math.min(EXIST_MAX_BATCH, Math.ceil(total / EXIST_PLANNED_RUNS));
    if (total > batch * 360) console.warn(`exist: ${total} counters need more than a day at ${batch} a run`);
    list = { sweep, batch, total, pets };
  } catch (error) {
    if (!Array.isArray(previous?.pets)) throw error;
    console.warn(`exist: ${error.message}; reusing the last list`);
    list = { ...previous, sweep };
  }
  await env.BOARD.put(EXIST_LIST_KEY, JSON.stringify(list));
  return list;
}

/**
 * One counter's value: a number, or null when the game has no counter for it.
 * Throws when it could not be read; `rateLimited` carries the wait in ms.
 */
async function lookupExist(descriptor) {
  const res = await fetch(`${EXIST_URL}${descriptor}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (res.status === 429) {
    const wait = Number(retryAfterSeconds(res.headers.get("Retry-After"))) * 1000;
    throw Object.assign(new Error("exist 429"), { rateLimited: Math.min(wait, EXIST_MAX_RETRY_WAIT_MS) });
  }
  if (!res.ok) throw new Error(`exist ${res.status}`);
  const count = (await res.json())?.exist;
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("exist: not a count");
  return count;
}

/**
 * Check a batch, starting one request every EXIST_SPACING_MS. A rate-limited
 * request waits and tries again while the run has requests left. Resolves to
 * { results, attempted }: [slug, descriptor, count | null] for each counter that
 * was read, and how many of the batch were started. One that could not be read is
 * left out of `results` and keeps its last count.
 */
async function checkBatch(items) {
  const started = Date.now();
  let requests = 0;
  let attempted = 0;
  const checkOne = async ([slug, descriptor]) => {
    while (requests < EXIST_MAX_REQUESTS) {
      requests += 1;
      try {
        return [slug, descriptor, await lookupExist(descriptor)];
      } catch (error) {
        if (!error.rateLimited) {
          console.warn(`exist: ${descriptor}: ${error.message}`);
          return null;
        }
        await sleep(error.rateLimited);
      }
    }
    return null;
  };

  const pending = [];
  for (const item of items) {
    if (requests >= EXIST_MAX_REQUESTS || Date.now() - started > EXIST_RUN_BUDGET_MS) break;
    pending.push(checkOne(item));
    attempted += 1;
    await sleep(EXIST_SPACING_MS);
  }
  return { results: (await Promise.all(pending)).filter(Boolean), attempted };
}

/**
 * Set a counter's value in { [slug]: { [variant]: count } }. The game answers 404 for
 * a counter nobody has ever made, which is saved as 0: a variant that is not in the
 * map has not been checked yet.
 */
function setCount(map, slug, variant, count) {
  (map[slug] ??= {})[variant] = Number.isSafeInteger(count) ? count : 0;
}

/**
 * One run: check the next batch of today's list and save the answers with the
 * position reached. Starts the day's list when there is none yet.
 */
async function runExist(env, now) {
  const day = new Date(now).toISOString().slice(0, 10);
  let list = await env.BOARD.get(EXIST_LIST_KEY, "json");
  if (list?.sweep !== day) list = await prepareExist(env, day, list);
  if (!Array.isArray(list?.pets) || !(list.batch > 0)) return;

  const saved = await env.BOARD.get(EXIST_KV_KEY, "json");
  const fresh = saved?.sweep !== list.sweep;
  const start = fresh ? 0 : saved.cursor;
  if (!Number.isInteger(start) || start < 0 || start >= list.total) return; // today's sweep is done

  const items = sliceItems(list.pets, start, list.batch);
  const { results, attempted } = await checkBatch(items);
  if (!attempted) return;
  if (results.length < attempted) console.warn(`exist: ${attempted - results.length} of ${attempted} not read`);

  // A new sweep starts from the last counts, minus pets that left the list.
  let counts = saved?.counts ?? {};
  let shiny = saved?.shiny ?? {};
  if (fresh) {
    const slugs = new Set(list.pets.map(([slug]) => slug));
    const keep = (map) => Object.fromEntries(Object.entries(map).filter(([slug]) => slugs.has(slug)));
    counts = keep(counts);
    shiny = keep(shiny);
  }
  for (const [slug, descriptor, count] of results) {
    const [, tier, isShiny] = descriptor.split(":");
    setCount(isShiny ? shiny : counts, slug, EXIST_VARIANTS[Number(tier) - 1], count);
  }
  await env.BOARD.put(
    EXIST_KV_KEY,
    JSON.stringify({ fetchedAt: now, sweep: list.sweep, cursor: start + attempted, total: list.total, counts, shiny }),
  );
}

/** What EXIST_CRON does: one run of the day's sweep. */
async function scheduledExist(env, scheduledTime) {
  if (!env?.BOARD) {
    console.warn("exist: no BOARD KV namespace bound; nothing to do");
    return;
  }
  try {
    await runExist(env, scheduledTime);
  } catch (error) {
    console.warn(`exist: run failed: ${error.message}`);
  }
}

let exist = null;
let existReadAt = 0;

/** The saved counts, or null before the first sweep. Never calls upstream. */
async function readExist(env) {
  const now = Date.now();
  if (exist && now - existReadAt < EXIST_MEMORY_MS) return exist;
  if (!env?.BOARD) return exist;
  try {
    const saved = await env.BOARD.get(EXIST_KV_KEY, "json");
    if (saved && typeof saved.counts === "object") {
      exist = saved;
      existReadAt = now;
    }
  } catch (error) {
    console.warn(`exist: KV read failed: ${error.message}`);
  }
  return exist;
}

async function existResponse(origin, env) {
  const current = await readExist(env);
  if (!current) return reply(origin, 503, { error: "Exist counts are not ready yet." });
  return reply(
    origin,
    200,
    { fetchedAt: current.fetchedAt, counts: current.counts, shiny: current.shiny ?? {} },
    { "Cache-Control": `max-age=${EXIST_MAX_AGE_S}` },
  );
}

export default {
  async scheduled(event, env, ctx) {
    if (event.cron === EXIST_CRON) ctx.waitUntil(scheduledExist(env, event.scheduledTime));
    else ctx.waitUntil(scheduledRefresh(env));
  },

  async fetch(request, env) {
    const origin = request.headers.get("Origin") ?? "";
    const url = new URL(request.url);
    if (!origin && request.method === "GET" && url.pathname === "/exist") {
      return existResponse(origin, env);
    }
    if (!ALLOWED_ORIGINS.has(origin)) {
      return new Response("Forbidden", { status: 403 });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method === "GET" && url.pathname === "/leaderboard") {
      return leaderboardResponse(origin, env);
    }
    if (request.method === "GET" && url.pathname === "/exist") {
      return existResponse(origin, env);
    }
    if (request.method !== "GET" || url.pathname !== "/player") {
      return reply(origin, 404, { error: "Not found" });
    }

    const token = (request.headers.get("X-Access-Token") ?? "").trim();
    if (!token) return reply(origin, 400, { error: "Enter your access token." });
    if (token.length > MAX_TOKEN_LENGTH) return reply(origin, 400, { error: "That access token is too long." });

    const input = (url.searchParams.get("user") ?? "").trim();
    if (!input) return reply(origin, 400, { error: "Enter your Roblox username or user ID." });
    let user;
    try {
      user = await resolveUser(input);
    } catch (error) {
      // No Retry-After: waiting rarely helps (see resolveUser), the user ID does.
      if (error.rateLimited) {
        return reply(origin, 429, {
          error: "Roblox is rate limiting name lookups. Enter your user ID instead: the number in your Roblox profile link.",
        });
      }
      return reply(origin, 502, { error: "Roblox could not be reached. Try again shortly." });
    }
    if (!user) {
      return reply(origin, 404, { error: "No Roblox user found with that name or ID." });
    }

    let upstream;
    try {
      upstream = await fetch(`${API}/rcu/v1/players/${user.id}?include=index`, {
        headers: { Accept: "application/json", "X-Access-Token": token },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return reply(origin, 502, { error: "The Powerful Studio API could not be reached." });
    }

    if (upstream.status === 429) {
      const wait = retryAfterSeconds(upstream.headers.get("Retry-After"));
      return reply(origin, 429, { error: "Rate limited. Wait a moment and try again." }, { "Retry-After": wait });
    }
    if (upstream.status === 401 || upstream.status === 403 || upstream.status === 400) {
      return reply(origin, 401, { error: "The API rejected that token or user. Check both and try again." });
    }
    if (upstream.status === 404) {
      return reply(origin, 404, { error: "The API has no index for that user." });
    }
    if (!upstream.ok) {
      return reply(origin, 502, { error: `The API returned an error (${upstream.status}).` });
    }

    let data;
    try {
      data = await upstream.json();
    } catch {
      return reply(origin, 502, { error: "The API sent an unreadable response." });
    }
    if (!Array.isArray(data?.index)) {
      return reply(origin, 502, { error: "The API response had no pet index." });
    }

    // The player's display name and avatar for the profile card. Extras only: a
    // slow or failed lookup leaves them null and the import goes ahead.
    const [users, avatars] = await Promise.allSettled([
      lookupUsers([user.id], PROFILE_LOOKUP_TIMEOUT_MS),
      lookupAvatars([user.id], { size: "150x150", timeout: PROFILE_LOOKUP_TIMEOUT_MS }),
    ]);
    const found = users.status === "fulfilled" ? users.value.get(user.id) : null;
    return reply(origin, 200, {
      userId: user.id,
      name: user.name ?? found?.name ?? null,
      displayName: found?.displayName ?? null,
      avatar: avatars.status === "fulfilled" ? avatars.value.get(user.id) ?? null : null,
      index: data.index,
    });
  },
};
