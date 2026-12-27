"""Check the translations in data/locales/ against the texts the site uses.

    python tools/check_locales.py          report problems; exit 1 if there are any
    python tools/check_locales.py --list   print every text the site uses

The English text is the key (see assets/js/i18n.js), so changing an English text makes a
new key: this reports the old one as unused and the new one as missing in each language.

Texts are collected from:
  - t("...") calls in assets/js/, which must have the text written out as one string
  - index.html, everything outside translate="no"
  - the error messages of worker/index.js, which the site translates when it shows them

For each language it checks that every text is there with each plural form the language
has, that nothing is left over, that {{placeholders}} and **bold** words match, and that a
**bold** name of a button or view is the same as the translation of that button. Names
and game terms in KEEP must stay in English.
"""

import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCALES = ROOT / "data" / "locales"

# The plural forms i18next asks for (Intl.PluralRules), per language.
PLURALS = {
    "de": ["one", "other"],
    "es": ["one", "many", "other"],
    "fr": ["one", "many", "other"],
    "id": ["other"],
    "pl": ["one", "few", "many", "other"],
    "pt-BR": ["one", "many", "other"],
    "ru": ["one", "few", "many", "other"],
    "vi": ["other"],
}

# Names and game terms that stay in English in every language. "Index", "tier" and
# "tracker" are not here because some languages spell them their own way.
KEEP = ["Exists", "0 exists", "Clicks", "Rebirth Champions Ultimate", "Powerful Studio", "Roblox", "Discord"]

# Not the site's own text: the library, and the English singulars.
SKIP_JS = {"i18next.js", "i18n.js", "locale-en.js"}

STRING = r'"(?:[^"\\\n]|\\.)*"|\'(?:[^\'\\\n]|\\.)*\''
CALL = re.compile(r"(?<![\w.$])t\(\s*(" + STRING + r")?\s*(,|\))?")
ATTRIBUTES = ("aria-label", "title", "placeholder")
VOID = {"meta", "link", "img", "input", "br", "hr"}
LETTERS = re.compile(r"[^\W\d_]")


def unquote(literal):
    body = literal[1:-1]
    return re.sub(r"\\(u[0-9a-fA-F]{4}|.)", lambda m: chr(int(m[1][1:], 16)) if len(m[1]) > 1 else m[1], body)


def arguments(source, start):
    """The text from `start` up to the bracket that closes the call."""
    depth = 1
    for i in range(start, len(source)):
        if source[i] in "([{":
            depth += 1
        elif source[i] in ")]}":
            depth -= 1
            if depth == 0:
                return source[start:i]
    return source[start:]


def from_scripts(problems):
    """{key: takes a count}, in the order the texts appear."""
    keys = {}
    for path in sorted((ROOT / "assets" / "js").glob("*.js")):
        if path.name in SKIP_JS:
            continue
        source = path.read_text(encoding="utf-8")
        for m in CALL.finditer(source):
            line = source.count("\n", 0, m.start()) + 1
            if not m[1] or not m[2]:
                problems.append(f"{path.name}:{line}: t() needs its text written out as one string")
                continue
            values = arguments(source, m.end()) if m[2] == "," else ""
            key = unquote(m[1])
            context = re.search(r'context:\s*"(\w+)"', values)
            if context:
                key += f"_{context[1]}"
            counts = re.search(r"[{,]\s*count\s*[:,}]", values) is not None
            if counts != ("{{count}}" in key):
                problems.append(f"{path.name}:{line}: {key!r} and its values disagree about `count`")
            keys[key] = counts
    # tServer writes this one out itself.
    keys["The API returned an error ({{status}})."] = False
    return keys


class Page(HTMLParser):
    """The texts of index.html, read the way translatePage in i18n.js reads them."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []  # (tag, skipped, rich)
        self.rich = None
        self.text = ""
        self.keys = []

    def flush(self):
        text = " ".join(self.text.split())
        self.text = ""
        if text and LETTERS.search(text):
            self.keys.append(text)

    def skipped(self):
        return not any(tag == "body" for tag, *_ in self.stack) or self.stack[-1][1]

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if self.rich is not None:
            self.rich.append({"strong": "**", "a": "{{link}}"}.get(tag, ""))
        else:
            self.flush()
        off = (bool(self.stack) and self.stack[-1][1]) or attrs.get("translate") == "no" or tag in ("script", "style")
        inside = tag == "body" or any(t == "body" for t, *_ in self.stack)
        if inside and not off:
            for name in ATTRIBUTES:
                if attrs.get(name) and LETTERS.search(attrs[name]):
                    self.keys.append(attrs[name])
        if tag in VOID:
            return
        starts_rich = "data-i18n-rich" in attrs and not off
        if starts_rich:
            self.rich = []
        self.stack.append((tag, off, starts_rich))

    def handle_endtag(self, tag):
        if tag in VOID or not self.stack:
            return
        _, _, was_rich = self.stack[-1]
        if was_rich:
            self.keys.append(" ".join("".join(self.rich).split()))
            self.rich = None
        elif self.rich is not None:
            self.rich.append("**" if tag == "strong" else "")
        else:
            self.flush()
        while self.stack and self.stack.pop()[0] != tag:
            pass

    def handle_data(self, data):
        if self.rich is not None:
            if not any(tag == "a" for tag, *_ in self.stack):
                self.rich.append(data)
        elif self.stack and not self.skipped():
            self.text += data


def collect(problems):
    keys = {}
    page = Page()
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    page.feed(html)
    for key in page.keys:
        keys[key] = False
    keys.update(from_scripts(problems))
    worker = (ROOT / "worker" / "index.js").read_text(encoding="utf-8")
    for m in re.finditer(r'\berror:\s*("(?:[^"\\\n]|\\.)*")', worker):
        keys.setdefault(unquote(m[1]), False)

    listed = json.loads(re.search(r"var languages = (\[[^\]]*\])", html)[1])
    module = (ROOT / "assets" / "js" / "i18n.js").read_text(encoding="utf-8")
    named = re.findall(r'\{ id: "([^"]+)", label:', module)
    if not (listed == named == ["en", *PLURALS]):
        problems.append(f"the languages differ: index.html {listed}, i18n.js {named}, this tool {['en', *PLURALS]}")
    return keys


def tokens(text):
    return sorted(re.findall(r"\{\{\w+\}\}", text))


def bold(text):
    return re.findall(r"\*\*(.+?)\*\*", text)


def check_language(language, keys, problems):
    path = LOCALES / f"{language}.json"
    if not path.exists():
        problems.append(f"{path.name}: missing")
        return
    texts = json.loads(path.read_text(encoding="utf-8"))
    wanted = {}
    for key, counts in keys.items():
        for form in PLURALS[language] if counts else [None]:
            wanted[f"{key}_{form}" if form else key] = (key, form)

    say = lambda text: problems.append(f"{path.name}: {text}")
    for key in wanted:
        if not str(texts.get(key) or "").strip():
            say(f"missing {key!r}")
    for key in texts:
        if key not in wanted:
            say(f"not used any more {key!r}")

    for full, (key, form) in wanted.items():
        text = texts.get(full)
        if not text:
            continue
        # "1 pet" may leave its number out ("the match you fixed").
        if tokens(text) != tokens(key) and not (form == "one" and tokens(text + "{{count}}") == tokens(key)):
            say(f"placeholders differ in {full!r}: {text!r}")
        for term in KEEP:
            if re.search(rf"\b{term}\b", key) and term not in text:
                say(f"{full!r} should keep {term!r} in English: {text!r}")
        names, shown = bold(key), bold(text)
        if len(names) != len(shown) or text.count("**") % 2:
            say(f"bold words differ in {full!r}: {text!r}")
            continue
        for name in names:
            if name in texts and texts[name] not in shown:
                say(f"{full!r} should call **{name}** **{texts[name]}**, as the page does")


def main():
    problems = []
    keys = collect(problems)
    if "--list" in sys.argv:
        for key, counts in keys.items():
            print(("# " if counts else "  ") + key)
        return 0
    for language in PLURALS:
        check_language(language, keys, problems)
    for path in LOCALES.glob("*.json"):
        if path.stem not in PLURALS:
            problems.append(f"{path.name}: not one of the site's languages")
    if problems:
        print("\n".join(problems))
        print(f"\n{len(problems)} problem(s).")
        return 1
    print(f"OK -- {len(keys)} texts in {len(PLURALS)} languages.")
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
