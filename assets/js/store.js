/**
 * Local-first storage.
 *
 * localStorage is the SOURCE OF TRUTH for progress. Every read and write in this
 * module completes against localStorage alone and never awaits the network.
 *
 * Storage shape
 * -------------
 *   rcu:v1:profiles            -> [{ id, name, createdAt }]
 *   rcu:v1:activeProfile       -> profileId
 *   rcu:v1:progress:<id>       -> { "<pet-slug>": ["normal", "golden"] }
 *   rcu:v1:link:<id>           -> { user, token, userId, username, displayName, avatar, syncedAt } (API import link)
 *   rcu:v1:filters:<id>        -> { sources, rarities, status, missing, sort } (last filter and sort choices)
 *   rcu:v1:category:<id>       -> category id (the tab the profile was last on)
 *
 * Progress is keyed by pet slug and variant id — never by array position — so
 * reordering or inserting pets in pets.json cannot disturb saved progress.
 * Profiles carry an internal id, so a profile's progress never depends on its name.
 */

import { cleanSort } from "./list-sort.js";

const NS = "rcu:v1";
const KEY_PROFILES = `${NS}:profiles`;
const KEY_ACTIVE = `${NS}:activeProfile`;
const keyProgress = (profileId) => `${NS}:progress:${profileId}`;
const keyLink = (profileId) => `${NS}:link:${profileId}`;
const keyFilters = (profileId) => `${NS}:filters:${profileId}`;
const keyCategory = (profileId) => `${NS}:category:${profileId}`;

export const MAX_NAME_LENGTH = 40;

/**
 * The availability probe writes and deletes this key on every single read, and
 * every one of those writes raises a `storage` event in the site's other tabs.
 * A listener that re-renders on it will make the other tab probe in turn, and
 * the two will bounce re-renders off each other forever — so `storage`
 * listeners must skip this key.
 */
export const PROBE_KEY = `${NS}:probe`;

/** localStorage can be absent or throw (private mode, disabled cookies). */
function backing() {
  try {
    window.localStorage.setItem(PROBE_KEY, "1");
    window.localStorage.removeItem(PROBE_KEY);
    return window.localStorage;
  } catch {
    return null;
  }
}

const memoryFallback = new Map();

/**
 * Anything in memoryFallback is newer than what storage holds: it only gets
 * there when storage was absent, full, or refused a write. A `null` entry is a
 * tombstone for a key storage would not let us remove.
 */
function readRaw(key) {
  if (memoryFallback.has(key)) return memoryFallback.get(key);
  const store = backing();
  if (!store) return null;
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key, value) {
  const store = backing();
  if (store) {
    try {
      store.setItem(key, value);
      memoryFallback.delete(key);
      return true;
    } catch {
      // Quota exceeded — fall through to memory so the session still works.
    }
  }
  memoryFallback.set(key, value);
  return false;
}

function removeRaw(key) {
  const store = backing();
  if (store) {
    try {
      store.removeItem(key);
    } catch {
      memoryFallback.set(key, null);
      return;
    }
  }
  memoryFallback.delete(key);
}

function readJSON(key, fallback) {
  const raw = readRaw(key);
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeName(name) {
  let clean = String(name ?? "").trim().slice(0, MAX_NAME_LENGTH);
  // The cut can land inside a surrogate pair or leave a trailing space.
  if (/[\ud800-\udbff]$/.test(clean)) clean = clean.slice(0, -1);
  return clean.trimEnd();
}

/** Names are compared case-insensitively so "Paints" and "paints" are one profile. */
function nameKey(name) {
  return normalizeName(name).toLowerCase();
}

/** The canonical link shape, or null when there is no usable user and token. */
function normalizeLink(link) {
  if (!link || typeof link !== "object" || Array.isArray(link)) return null;
  if (typeof link.user !== "string" || !link.user) return null;
  if (typeof link.token !== "string" || !link.token) return null;

  const { userId, syncedAt, username, displayName, avatar } = link;
  const validId = (typeof userId === "string" && userId !== "") || Number.isFinite(userId);
  return {
    user: link.user,
    token: link.token,
    userId: validId ? userId : null,
    // The player's Roblox username as the API reports it; `user` is whatever was typed.
    username: typeof username === "string" && username ? username : null,
    displayName: typeof displayName === "string" && displayName ? displayName : null,
    // Only Roblox's own image CDN: it goes into an <img> on the page.
    avatar: typeof avatar === "string" && avatar.startsWith("https://tr.rbxcdn.com/") ? avatar : null,
    syncedAt: typeof syncedAt === "string" ? syncedAt : null,
  };
}

export class Store {
  constructor() {
    this.listeners = new Set();
    this.storageAvailable = backing() !== null;
  }

  /* ---------- change notification ---------- */

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(event) {
    // One misbehaving listener must not abort the write that raised the event
    // or starve the listeners after it.
    for (const fn of this.listeners) {
      try {
        fn(event);
      } catch (error) {
        console.error("Store listener failed:", error);
      }
    }
  }

  /* ---------- profiles ---------- */

  listProfiles() {
    const list = readJSON(KEY_PROFILES, []);
    if (!Array.isArray(list)) return [];
    return list.filter((p) => p && typeof p.id === "string" && typeof p.name === "string");
  }

  saveProfiles(list) {
    writeRaw(KEY_PROFILES, JSON.stringify(list));
  }

  findProfileByName(name) {
    const key = nameKey(name);
    return this.listProfiles().find((p) => nameKey(p.name) === key) ?? null;
  }

  getProfile(id) {
    return this.listProfiles().find((p) => p.id === id) ?? null;
  }

  /**
   * Create a profile, or return the existing one if the name is already taken.
   * @returns {{profile: object, created: boolean}}
   */
  createProfile(name) {
    const clean = normalizeName(name);
    if (!clean) throw new Error("Profile name cannot be empty.");

    const existing = this.findProfileByName(clean);
    if (existing) return { profile: existing, created: false };

    const profile = { id: makeId(), name: clean, createdAt: new Date().toISOString() };
    const list = this.listProfiles();
    list.push(profile);
    this.saveProfiles(list);
    this.emit({ type: "profiles" });
    return { profile, created: true };
  }


  deleteProfile(id) {
    // Asked before the list is rewritten: afterwards the profile is gone and
    // getActiveProfileId would already have fallen back to another one.
    const wasActive = this.getActiveProfileId() === id;
    const list = this.listProfiles().filter((p) => p.id !== id);
    this.saveProfiles(list);
    removeRaw(keyProgress(id));
    removeRaw(keyLink(id));
    removeRaw(keyFilters(id));
    removeRaw(keyCategory(id));
    if (wasActive) {
      this.setActiveProfileId(list[0]?.id ?? null);
    }
    this.emit({ type: "profiles" });
  }

  getActiveProfileId() {
    const id = readRaw(KEY_ACTIVE);
    if (id && this.getProfile(id)) return id;
    return this.listProfiles()[0]?.id ?? null;
  }

  setActiveProfileId(id) {
    if (id) writeRaw(KEY_ACTIVE, id);
    else removeRaw(KEY_ACTIVE);
    this.emit({ type: "activeProfile", profileId: id });
  }


  /* ---------- API link ---------- */

  /**
   * The linked player's Roblox username, or "" if the profile is not linked or the
   * name is not known. A profile's name is not always its player's, so this is how
   * to tell whose index one holds.
   */
  getPlayerName(profileId) {
    const link = this.getLink(profileId);
    if (!link) return "";
    // A bare number is a user ID typed in place of a name: not worth showing.
    return link.username || (/^\d+$/.test(link.user) ? "" : link.user);
  }

  /**
   * The Roblox user and access token a profile imports from, so it can refresh
   * itself. Local to this browser, like everything else here.
   * `userId` is whatever the API returned (a number from Roblox); it is kept as
   * stored so callers can compare it strictly against a fresh response.
   * @returns {{user: string, token: string, userId: string|number|null, username: string|null,
   *   displayName: string|null, avatar: string|null, syncedAt: string|null}|null}
   */
  getLink(profileId) {
    if (!profileId) return null;
    return normalizeLink(readJSON(keyLink(profileId), null));
  }

  setLink(profileId, link) {
    if (!profileId) return;
    const clean = normalizeLink(link);
    if (clean) writeRaw(keyLink(profileId), JSON.stringify(clean));
    else removeRaw(keyLink(profileId));
    this.emit({ type: "link", profileId });
  }

  /* ---------- filters ---------- */

  /**
   * The filter choices and the list sort a profile left off with, or null when
   * it has none saved. A view preference rather than data, so it raises no change
   * event.
   * @returns {{sources: string[], rarities: string[], status: string, missing: string[], sort: {key: string, dir: string}}|null}
   */
  getFilters(profileId) {
    if (!profileId) return null;
    const raw = readJSON(keyFilters(profileId), null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

    const strings = (list) => (Array.isArray(list) ? list.filter((v) => typeof v === "string") : []);
    return {
      sources: strings(raw.sources),
      rarities: strings(raw.rarities),
      status: typeof raw.status === "string" ? raw.status : "all",
      missing: strings(raw.missing),
      // A profile saved before the Sort by menu only had the Source sort, as a flag.
      sort: cleanSort(raw.sort ?? (raw.sortBySource === true ? { key: "source", dir: "asc" } : null)),
    };
  }

  /** @param {object|null} filters null forgets them, so the profile goes back to the defaults. */
  setFilters(profileId, filters) {
    if (!profileId) return;
    if (filters) {
      const { sources, rarities, status, missing, sort } = filters;
      writeRaw(
        keyFilters(profileId),
        JSON.stringify({ sources, rarities, status, missing, sort: cleanSort(sort) }),
      );
    } else {
      removeRaw(keyFilters(profileId));
    }
  }

  /**
   * The category tab a profile was last on, or null. Kept apart from the filters
   * because resetting those must not move you off the tab you are on.
   */
  getCategory(profileId) {
    if (!profileId) return null;
    return readRaw(keyCategory(profileId)) || null;
  }

  setCategory(profileId, categoryId) {
    if (!profileId) return;
    if (categoryId) writeRaw(keyCategory(profileId), categoryId);
    else removeRaw(keyCategory(profileId));
  }

  /* ---------- progress ---------- */

  /** @returns {Record<string, string[]>} slug -> caught variant ids */
  getProgress(profileId) {
    if (!profileId) return {};
    const raw = readJSON(keyProgress(profileId), {});
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};

    // No prototype: a slug such as "__proto__" or "constructor" (a slug can
    // be any string) must be an ordinary key, not reach into Object.prototype.
    const clean = Object.create(null);
    for (const [slug, variants] of Object.entries(raw)) {
      if (!Array.isArray(variants)) continue;
      const ids = [...new Set(variants.filter((v) => typeof v === "string"))];
      if (ids.length) clean[slug] = ids;
    }
    return clean;
  }

  setProgress(profileId, progress) {
    if (!profileId) return;
    const valid = progress && typeof progress === "object" && !Array.isArray(progress);
    writeRaw(keyProgress(profileId), JSON.stringify(valid ? progress : {}));
    this.emit({ type: "progress", profileId });
  }
}
