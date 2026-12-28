/**
 * What kind of source a pet's `source` is, worked out from its name. The grid
 * view's hover card picks its icon from this.
 *
 * The first pattern that matches wins. Anything that matches nothing (events,
 * rewards, sources not seen before) is "other". A leaderboard is not told by its
 * name: it is the source of a pet with `ranks`.
 */
const SOURCE_KINDS = [
  { id: "egg", pattern: /\bEgg$/i },
  { id: "pack", pattern: /\bPack$/i },
  { id: "shop", pattern: /\bShop$/i },
  { id: "chest", pattern: /\bChest$/i },
  { id: "minigame", pattern: /\bMinigame$/i },
];

/**
 * @param {string} source
 * @param {boolean} [ranked] Whether it is the main source of a pet with ranks.
 * @returns {{ id: string }}
 */
export function sourceKind(source, ranked = false) {
  if (ranked) return { id: "leaderboard" };
  return SOURCE_KINDS.find((kind) => kind.pattern.test(source)) ?? { id: "other" };
}
