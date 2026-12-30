#!/usr/bin/env python3
"""Update the single cache-bust version across sw.js and HTML entrypoints.

Usage:
    python3 bump_version.py <version>
Example:
    python3 bump_version.py gm-v36-20261227
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SW_FILE = ROOT / "sw.js"
HTML_FILES = [
    ROOT / "index.html",
    ROOT / "tools" / "index.html",
    ROOT / "map" / "index.html",
    ROOT / "display.html",
    ROOT / "rulebook-popout.html",
]

CACHE_NAME_RE = re.compile(
    r"(const\s+CACHE_NAME\s*=\s*['\"]gm-reference-shell-)[^'\"]+(['\"];)"
)
ATTR_URL_RE = re.compile(
    r"""((?:src|href)\s*=\s*["'])([^"'#]+)([?&]|&amp;)v=[^"'&#]*([^"']*)(["'])""",
    re.IGNORECASE,
)


def is_local_app_url(url: str) -> bool:
    lowered = url.lower().strip()
    if not lowered:
        return False
    if lowered.startswith(("http://", "https://", "//", "data:", "blob:")):
        return False
    if "libs/pdfjs/" in lowered:
        return False
    if "${" in url:
        return False
    return True


def bump_sw(version: str) -> int:
    text = SW_FILE.read_text(encoding="utf-8")
    new_text, count = CACHE_NAME_RE.subn(rf"\g<1>{version}\g<2>", text, count=1)
    if count != 1:
        raise RuntimeError(f"Could not find CACHE_NAME in {SW_FILE}")
    if new_text != text:
        SW_FILE.write_text(new_text, encoding="utf-8")
    return count


def bump_html(path: Path, version: str) -> int:
    if not path.exists():
        print(f"Skipping missing file: {path.relative_to(ROOT)}")
        return 0
    text = path.read_text(encoding="utf-8")
    replaced = 0

    def repl(match: re.Match[str]) -> str:
        nonlocal replaced
        prefix, url, sep, rest, quote = match.groups()
        if not is_local_app_url(url):
            return match.group(0)
        replaced += 1
        return f"{prefix}{url}{sep}v={version}{rest}{quote}"

    new_text = ATTR_URL_RE.sub(repl, text)
    if new_text != text:
        path.write_text(new_text, encoding="utf-8")
    return replaced


def main(argv: list[str]) -> int:
    if len(argv) != 2 or not re.fullmatch(r"[A-Za-z0-9._-]+", argv[1]):
        print("Usage: python3 bump_version.py <version>", file=sys.stderr)
        return 2
    version = argv[1]
    sw_count = bump_sw(version)
    print(f"sw.js: updated CACHE_NAME ({sw_count}) -> gm-reference-shell-{version}")
    total = sw_count
    for html_path in HTML_FILES:
        count = bump_html(html_path, version)
        print(f"{html_path.relative_to(ROOT)}: updated {count} local ?v= reference(s)")
        total += count
    print(f"Total updated references: {total}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
