#!/usr/bin/env python3
"""Collect pet sources from the Powerful Studio hatch feed.

The feed (GET /rcu/v1/pet-hatches) lists the latest rare hatches with the egg each
came from. It keeps only the last 120 seconds and only very rare hatches (about
1 in 5M and rarer), so one pull sees little: this polls it and keeps a running
count of pet name -> egg name in local/hatch-sources.json (gitignored). Only pet
and egg names are stored, nothing about the player.

The source for a pet is its most common egg name plus " Egg" ("Elf" -> "Elf Egg").
Pets that are never hatched (packs, wheels, shops, leaderboards) and low-rarity
pets (Rare to Mythical) will not appear.

Used by tools/add_new_pets.py (dry run lists the hatch source of each new pet) and
by the add-update-pets skill's place_pets.py (sets it). Nothing runs on its own:
the collector polls only while this command runs.

Run:  python tools/hatch_sources.py                 (one pull)
      python tools/hatch_sources.py --minutes 30    (poll every 60 s for 30 min)
      python tools/hatch_sources.py --report        (compare with data/pets.json)
Options: --interval SECONDS (default 60; the feed keeps 120 s, rate limit 30/min),
--root DIR (another copy of the repo layout, for testing)
"""

import argparse
import json
import sys
import time
from datetime import datetime
from pathlib import Path

from add_new_pets import get, norm, write_atomic

FEED = "https://public-api.powerfulstudio.xyz/rcu/v1/pet-hatches"
DEFAULT_ROOT = Path(__file__).resolve().parent.parent


def cache_path(root):
    return Path(root) / "local" / "hatch-sources.json"


def load(root):
    try:
        data = json.loads(cache_path(root).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    data.setdefault("lastId", 0)
    data.setdefault("pets", {})
    return data


def save(root, data):
    path = cache_path(root)
    path.parent.mkdir(parents=True, exist_ok=True)
    write_atomic(path, (json.dumps(data, indent=2, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8"))


def egg_source(egg):
    egg = egg.strip()
    return egg if egg.lower().endswith(" egg") else egg + " Egg"


def pull(root, data=None):
    """Fetch the feed once and merge it into the cache.

    Returns (data, new hatch count, names seen for the first time), or (data, None, [])
    when the feed could not be read.
    """
    data = data if data is not None else load(root)
    try:
        hatches = json.loads(get(FEED)).get("petHatches") or []
    except Exception as error:  # rate limit, network, bad JSON
        print("hatch feed: could not read (%s)" % error, file=sys.stderr)
        return data, None, []
    last = data["lastId"]
    counted, first_seen = 0, []
    for hatch in sorted(hatches, key=lambda h: h.get("id") or 0):
        hid = hatch.get("id") or 0
        name = (hatch.get("item") or {}).get("name")
        egg = hatch.get("eggName")
        if hid <= last or not name or not egg:
            continue
        eggs = data["pets"].setdefault(name, {})
        if not eggs:
            first_seen.append(name)
        eggs[egg] = eggs.get(egg, 0) + 1
        data["lastId"] = max(data["lastId"], hid)
        counted += 1
    if counted:
        save(root, data)
    return data, counted, first_seen


def sources(data):
    """norm(name) -> (source, hatches from that egg, hatches in all)."""
    out = {}
    for name, eggs in data["pets"].items():
        egg, count = max(eggs.items(), key=lambda kv: kv[1])
        out[norm(name)] = (egg_source(egg), count, sum(eggs.values()))
    return out


def lookup(root, live=True):
    """Hatch sources from the cache, after one live pull when live is true."""
    data = pull(root)[0] if live else load(root)
    return sources(data)


def report(root):
    found = sources(load(root))
    pets = json.loads((Path(root) / "data" / "pets.json").read_text(encoding="utf-8"))
    rows = []
    for category in pets["categories"]:
        for pet in category["pets"]:
            hit = found.get(norm(pet["name"]))
            if hit:
                have = pet.get("source")
                # Any of the pet's sources agreeing with the feed counts as the same.
                known = [have] + list(pet.get("extraSources") or [])
                state = "new" if have is None else ("same" if hit[0] in known else "DIFFERENT")
                rows.append((state, category["id"], pet["name"], have or "-", "%s (%d/%d)" % hit))
    if not rows:
        print("no hatch data for any pet in data/pets.json yet")
        return
    for row in sorted(rows, key=lambda r: ("DIFFERENT", "new", "same").index(r[0])):
        print("  %-9s %-16s %-26s tracker %-28s hatch %s" % row)
    print("%d pets with hatch data: %d same, %d different, %d without a source" % (
        len(rows), sum(r[0] == "same" for r in rows), sum(r[0] == "DIFFERENT" for r in rows), sum(r[0] == "new" for r in rows)))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--minutes", type=float, default=0, help="keep polling this long (default: one pull)")
    parser.add_argument("--interval", type=float, default=60, help="seconds between pulls (default 60)")
    parser.add_argument("--report", action="store_true", help="compare the collected sources with data/pets.json")
    parser.add_argument("--root", default=str(DEFAULT_ROOT), help=argparse.SUPPRESS)
    args = parser.parse_args()
    root = Path(args.root)

    if args.report:
        report(root)
        return 0

    interval = max(args.interval, 5)
    end = time.monotonic() + args.minutes * 60
    data = load(root)
    try:
        while True:
            data, counted, first_seen = pull(root, data)
            stamp = datetime.now().strftime("%H:%M")
            if counted is not None:
                print("%s  +%d hatches, %d pets known%s" % (
                    stamp, counted, len(data["pets"]), ("; new: " + ", ".join(first_seen)) if first_seen else ""), flush=True)
            if time.monotonic() + interval > end:
                break
            time.sleep(interval)
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
