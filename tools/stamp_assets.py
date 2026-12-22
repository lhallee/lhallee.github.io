"""Stamp each local stylesheet and script link in the site's pages with a hash of the file it points to.

A browser keeps a stylesheet or a script for a while after it first loads it, and a reload of the
page does not always ask for them again, so an edit can go unseen. The stamp changes the link
whenever the file changes, and the browser then fetches the new file. The home page links its files
as assets/... and the essays under blog/ link them as ../assets/..., and both are stamped. Run this
after changing anything under assets/.

    python tools/stamp_assets.py
"""
import hashlib
import re
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LINK = re.compile(r'(?P<attribute>href|src)="(?P<path>(?:\.\./)?assets/[^"?]+\.(?:css|js))(?:\?v=[0-9a-f]+)?"')


@lru_cache(maxsize=None)
def digest(path: Path) -> str:
    # Line endings are set by the checkout, so they are left out of the hash.
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()[:10]


def stamp_page(page: Path) -> int:
    """Stamp every local link in one page, write the page if anything changed, and return the number of links."""

    def stamp(match: re.Match) -> str:
        target = (page.parent / match["path"]).resolve()
        assert target.is_file(), f"{page.relative_to(ROOT)} links {match['path']}, which does not exist"
        return f'{match["attribute"]}="{match["path"]}?v={digest(target)}"'

    text = page.read_text(encoding="utf-8")
    stamped, count = LINK.subn(stamp, text)
    assert count > 0, f"{page.relative_to(ROOT)} links no local stylesheet or script"
    if stamped != text:
        page.write_text(stamped, encoding="utf-8", newline="\n")
    return count


def main() -> None:
    for page in [ROOT / "index.html", *sorted((ROOT / "blog").glob("*.html"))]:
        print(f"stamped {stamp_page(page)} links in {page.relative_to(ROOT).as_posix()}")


if __name__ == "__main__":
    main()
