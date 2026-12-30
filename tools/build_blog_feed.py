"""Build full-content RSS feeds and Substack handoff pages for Minds and Molecules.

Reads every essay page under blog/ (excluding blog/index.html) and emits:
  - blog/feed.xml                 full-content RSS 2.0 feed for all essays
  - blog/substack/<slug>.xml      single-post RSS 2.0 feed for one essay
  - blog/substack/<slug>.html     standalone copy-and-import handoff page

Uses only the Python standard library and writes UTF-8 with LF line endings.

    python tools/build_blog_feed.py
    python tools/build_blog_feed.py --check
    python tools/build_blog_feed.py --handoff [SLUG_OR_PATH ...]
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import format_datetime
import html
from html.parser import HTMLParser
import mimetypes
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urljoin, urlsplit
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parent.parent
SITE_URL = "https://lhallee.github.io"
SUBSTACK_URL = "https://mindsandmolecules.substack.com"
AUTHOR = "Logan Hallee"
BLOG_TITLE = "Minds and Molecules"
BLOG_DESCRIPTION = (
    "Essays by Logan Hallee on artificial intelligence, mathematics, "
    "selection, consciousness, and the science of proteins."
)
HANDOFF_MARKER = "<!-- substack-handoff -->"

TITLE_SUFFIX = " | Minds and Molecules"

KEPT_TAGS = frozenset({
    "p", "h2", "h3", "h4", "blockquote", "ul", "ol", "li", "pre", "code",
    "hr", "br", "a", "strong", "b", "em", "i", "sup", "sub",
    "figure", "figcaption", "img", "table", "thead", "tbody", "tr", "th", "td",
})
WRAPPER_TAGS = frozenset({"section", "div"})
SKIP_TAGS = frozenset({"script", "style", "canvas", "button", "input", "label", "output"})
VOID_TAGS = frozenset({"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"})
ALLOWED_ATTRS = {
    "a": ("href", "title"),
    "img": ("src", "alt", "width", "height"),
    "th": ("colspan", "rowspan"),
    "td": ("colspan", "rowspan"),
}
BLOCK_TAGS = frozenset({
    "p", "h2", "h3", "h4", "blockquote", "ul", "ol", "li", "pre", "hr",
    "figure", "figcaption", "table", "thead", "tbody", "tr",
})
SUBSTACK_RESERVED_FILES = frozenset()


@dataclass(frozen=True)
class Essay:
    slug: str
    title: str
    description: str
    published: datetime
    canonical_url: str
    cover_url: str
    cover_alt: str
    cover_length: int
    cover_type: str
    article_html: str


def _attrs_dict(attrs: list[tuple[str, str | None]]) -> dict[str, str]:
    out: dict[str, str] = {}
    for key, value in attrs:
        out[key.lower()] = "" if value is None else value
    return out


def _has_class(attr_map: dict[str, str], target: str) -> bool:
    return target in attr_map.get("class", "").split()


def _format_start_tag(tag: str, attrs: list[tuple[str, str | None]], base_url: str) -> str:
    allowed = ALLOWED_ATTRS.get(tag, ())
    if not allowed:
        return f"<{tag}>"
    attr_map = _attrs_dict(attrs)
    parts: list[str] = []
    for name in allowed:
        if name not in attr_map:
            continue
        value = attr_map[name]
        if name in ("href", "src") and value:
            value = urljoin(base_url, value)
        escaped = html.escape(value, quote=True)
        parts.append(f' {name}="{escaped}"')
    return f"<{tag}{''.join(parts)}>"


class _ArticleCleaner(HTMLParser):
    """Clean essay <article> inner HTML into Substack-ready semantic HTML."""

    def __init__(self, canonical_url: str) -> None:
        super().__init__(convert_charrefs=False)
        self.canonical_url = canonical_url
        self.out: list[str] = []
        self._skip_stack: list[str] = []

        # State for <figure class="essay-lab" ...> replacement
        self._in_lab = False
        self._lab_depth = 0
        self._lab_id = ""
        self._lab_head_depth = 0
        self._lab_strong_depth = 0
        self._lab_title_parts: list[str] = []
        self._lab_in_caption = False
        self._lab_caption_parts: list[str] = []
        self._lab_caption_tags: list[str] = []
        self._lab_skip_stack: list[str] = []

        self._kept_stack: list[str] = []

    def _emit_raw(self, text: str) -> None:
        self.out.append(text)

    def _start_lab(self, attr_map: dict[str, str]) -> None:
        self._in_lab = True
        self._lab_depth = 1
        raw_id = attr_map.get("id", "").strip()
        lab_name = attr_map.get("data-lab", "").strip()
        if raw_id:
            self._lab_id = raw_id
        elif lab_name:
            self._lab_id = f"lab-{lab_name}"
        else:
            self._lab_id = ""
        self._lab_head_depth = 0
        self._lab_strong_depth = 0
        self._lab_title_parts = []
        self._lab_in_caption = False
        self._lab_caption_parts = []
        self._lab_caption_tags = []
        self._lab_skip_stack = []

    def _finish_lab(self) -> None:
        title = re.sub(r"\s+", " ", html.unescape("".join(self._lab_title_parts))).strip()
        if not title:
            title = "Interactive simulation"
        caption_html = re.sub(r"\s+", " ", "".join(self._lab_caption_parts)).strip()
        target_url = f"{self.canonical_url}#{self._lab_id}" if self._lab_id else self.canonical_url
        escaped_title = html.escape(title, quote=False)
        escaped_url = html.escape(target_url, quote=True)
        lines = [
            "<blockquote>",
            f"<p><strong>Interactive simulation: {escaped_title}</strong></p>",
        ]
        if caption_html:
            lines.append(f"<p>{caption_html}</p>")
        lines.append(
            f'<p><a href="{escaped_url}">Try the interactive version on lhallee.github.io &rarr;</a></p>'
        )
        lines.append("</blockquote>")
        self._emit_raw("\n" + "\n".join(lines) + "\n")
        self._in_lab = False
        self._lab_depth = 0

    def _handle_lab_starttag(self, tag: str, attrs: list[tuple[str, str | None]], attr_map: dict[str, str]) -> None:
        if tag == "figure":
            self._lab_depth += 1
        if self._lab_in_caption:
            if self._lab_skip_stack:
                if tag not in VOID_TAGS:
                    self._lab_skip_stack.append(tag)
                return
            if tag in SKIP_TAGS:
                if tag not in VOID_TAGS:
                    self._lab_skip_stack.append(tag)
                return
            if tag in KEPT_TAGS and tag != "figure" and tag != "figcaption":
                self._lab_caption_parts.append(_format_start_tag(tag, attrs, self.canonical_url))
                if tag not in VOID_TAGS:
                    self._lab_caption_tags.append(tag)
            return

        if tag == "figcaption":
            self._lab_in_caption = True
            return

        if self._lab_head_depth > 0:
            if tag not in VOID_TAGS:
                self._lab_head_depth += 1
            if tag == "strong" and self._lab_strong_depth == 0:
                self._lab_strong_depth = 1
            elif self._lab_strong_depth > 0 and tag not in VOID_TAGS:
                self._lab_strong_depth += 1
        elif tag == "div" and _has_class(attr_map, "lab-head"):
            self._lab_head_depth = 1

    def _handle_lab_endtag(self, tag: str) -> None:
        if self._lab_in_caption:
            if self._lab_skip_stack:
                if tag in self._lab_skip_stack:
                    while self._lab_skip_stack:
                        popped = self._lab_skip_stack.pop()
                        if popped == tag:
                            break
                return
            if tag == "figcaption":
                self._lab_in_caption = False
                while self._lab_caption_tags:
                    self._lab_caption_parts.append(f"</{self._lab_caption_tags.pop()}>")
                return
            if tag in self._lab_caption_tags:
                while self._lab_caption_tags:
                    popped = self._lab_caption_tags.pop()
                    self._lab_caption_parts.append(f"</{popped}>")
                    if popped == tag:
                        break
            return

        if self._lab_head_depth > 0:
            if self._lab_strong_depth > 0:
                self._lab_strong_depth -= 1
            self._lab_head_depth -= 1

        if tag == "figure":
            self._lab_depth -= 1
            if self._lab_depth <= 0:
                self._finish_lab()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        attr_map = _attrs_dict(attrs)
        if self._in_lab:
            self._handle_lab_starttag(tag, attrs, attr_map)
            return
        if self._skip_stack:
            if tag not in VOID_TAGS:
                self._skip_stack.append(tag)
            return
        if tag in SKIP_TAGS:
            if tag not in VOID_TAGS:
                self._skip_stack.append(tag)
            return
        if tag == "figure" and _has_class(attr_map, "essay-lab"):
            self._start_lab(attr_map)
            return
        if tag in WRAPPER_TAGS:
            return
        if tag in KEPT_TAGS:
            if tag in BLOCK_TAGS:
                self._emit_raw("\n")
            self._emit_raw(_format_start_tag(tag, attrs, self.canonical_url))
            if tag not in VOID_TAGS:
                self._kept_stack.append(tag)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if self._in_lab:
            if self._lab_in_caption and not self._lab_skip_stack and tag in VOID_TAGS and tag in KEPT_TAGS:
                self._lab_caption_parts.append(_format_start_tag(tag, attrs, self.canonical_url))
            return
        if self._skip_stack or tag in SKIP_TAGS or tag in WRAPPER_TAGS:
            return
        if tag in KEPT_TAGS:
            if tag in BLOCK_TAGS:
                self._emit_raw("\n")
            self._emit_raw(_format_start_tag(tag, attrs, self.canonical_url))

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if self._in_lab:
            self._handle_lab_endtag(tag)
            return
        if self._skip_stack:
            if tag in self._skip_stack:
                while self._skip_stack:
                    popped = self._skip_stack.pop()
                    if popped == tag:
                        break
            return
        if tag in WRAPPER_TAGS or tag in VOID_TAGS:
            return
        if tag in KEPT_TAGS and tag in self._kept_stack:
            while self._kept_stack:
                popped = self._kept_stack.pop()
                self._emit_raw(f"</{popped}>")
                if popped in BLOCK_TAGS:
                    self._emit_raw("\n")
                if popped == tag:
                    break

    def handle_data(self, data: str) -> None:
        if self._in_lab:
            if self._lab_in_caption and not self._lab_skip_stack:
                self._lab_caption_parts.append(html.escape(data, quote=False))
            elif self._lab_strong_depth > 0:
                self._lab_title_parts.append(data)
            return
        if self._skip_stack:
            return
        self._emit_raw(html.escape(data, quote=False))

    def handle_entityref(self, name: str) -> None:
        entity = f"&{name};"
        if self._in_lab:
            if self._lab_in_caption and not self._lab_skip_stack:
                self._lab_caption_parts.append(entity)
            elif self._lab_strong_depth > 0:
                self._lab_title_parts.append(entity)
            return
        if self._skip_stack:
            return
        self._emit_raw(entity)

    def handle_charref(self, name: str) -> None:
        entity = f"&#{name};"
        if self._in_lab:
            if self._lab_in_caption and not self._lab_skip_stack:
                self._lab_caption_parts.append(entity)
            elif self._lab_strong_depth > 0:
                self._lab_title_parts.append(entity)
            return
        if self._skip_stack:
            return
        self._emit_raw(entity)

    def result(self) -> str:
        while self._kept_stack:
            popped = self._kept_stack.pop()
            self._emit_raw(f"</{popped}>")
        raw = "".join(self.out)
        raw = re.sub(r"[ \t]+\n", "\n", raw)
        raw = re.sub(r"\n{3,}", "\n\n", raw)
        raw = raw.strip()
        footer = (
            "\n\n<hr>\n"
            f'<p><em>Originally published on <a href="{html.escape(self.canonical_url, quote=True)}">'
            "lhallee.github.io</a> with interactive simulations.</em></p>"
        )
        return raw + footer + "\n"


class _EssayPageParser(HTMLParser):
    """Extract metadata and raw inner <article> HTML from an essay page."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.meta_name: dict[str, str] = {}
        self.meta_prop: dict[str, str] = {}
        self.canonical_url = ""
        self._in_title = False
        self._title_parts: list[str] = []
        self._in_h1 = False
        self._h1_parts: list[str] = []
        self._in_dek = False
        self._dek_parts: list[str] = []
        self.time_datetime = ""

        self._capturing_article = False
        self._article_done = False
        self._article_depth = 0
        self._article_parts: list[str] = []

    def _raw_tag(self, tag: str, attrs: list[tuple[str, str | None]], self_closing: bool = False) -> str:
        parts = [f"<{tag}"]
        for key, value in attrs:
            if value is None:
                parts.append(f" {key}")
            else:
                parts.append(f' {key}="{html.escape(value, quote=True)}"')
        parts.append("/>" if self_closing else ">")
        return "".join(parts)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        lower = tag.lower()
        attr_map = _attrs_dict(attrs)
        if self._capturing_article:
            self._article_parts.append(self._raw_tag(lower, attrs))
            if lower == "article":
                self._article_depth += 1
            return

        if lower == "meta":
            content = html.unescape(attr_map.get("content", ""))
            if "name" in attr_map:
                self.meta_name.setdefault(attr_map["name"].lower(), content)
            if "property" in attr_map:
                self.meta_prop.setdefault(attr_map["property"].lower(), content)
        elif lower == "link" and "canonical" in attr_map.get("rel", "").lower().split():
            if not self.canonical_url and attr_map.get("href"):
                self.canonical_url = html.unescape(attr_map["href"])
        elif lower == "title":
            self._in_title = True
        elif lower == "h1" and not self._h1_parts:
            self._in_h1 = True
        elif lower == "p" and _has_class(attr_map, "dek") and not self._dek_parts:
            self._in_dek = True
        elif lower == "time" and not self.time_datetime and attr_map.get("datetime"):
            self.time_datetime = html.unescape(attr_map["datetime"])
        elif lower == "article" and not self._article_done:
            if attr_map.get("id") == "essay" or not self._article_parts:
                self._capturing_article = True
                self._article_depth = 1

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        lower = tag.lower()
        if self._capturing_article:
            self._article_parts.append(self._raw_tag(lower, attrs, self_closing=True))
            return
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag: str) -> None:
        lower = tag.lower()
        if self._capturing_article:
            if lower == "article":
                self._article_depth -= 1
                if self._article_depth <= 0:
                    self._capturing_article = False
                    self._article_done = True
                    return
            self._article_parts.append(f"</{lower}>")
            return

        if lower == "title":
            self._in_title = False
        elif lower == "h1":
            self._in_h1 = False
        elif lower == "p":
            self._in_dek = False

    def handle_data(self, data: str) -> None:
        if self._capturing_article:
            self._article_parts.append(html.escape(data, quote=False))
            return
        if self._in_title:
            self._title_parts.append(data)
        if self._in_h1:
            self._h1_parts.append(data)
        if self._in_dek:
            self._dek_parts.append(data)

    def handle_entityref(self, name: str) -> None:
        entity = f"&{name};"
        if self._capturing_article:
            self._article_parts.append(entity)
            return
        if self._in_title:
            self._title_parts.append(entity)
        if self._in_h1:
            self._h1_parts.append(entity)
        if self._in_dek:
            self._dek_parts.append(entity)

    def handle_charref(self, name: str) -> None:
        entity = f"&#{name};"
        if self._capturing_article:
            self._article_parts.append(entity)
            return
        if self._in_title:
            self._title_parts.append(entity)
        if self._in_h1:
            self._h1_parts.append(entity)
        if self._in_dek:
            self._dek_parts.append(entity)

    @property
    def raw_article(self) -> str:
        return "".join(self._article_parts)

    @property
    def fallback_title(self) -> str:
        text = re.sub(r"\s+", " ", html.unescape("".join(self._title_parts))).strip()
        if text.endswith(TITLE_SUFFIX):
            text = text[: -len(TITLE_SUFFIX)].strip()
        if text:
            return text
        return re.sub(r"\s+", " ", html.unescape("".join(self._h1_parts))).strip()

    @property
    def fallback_dek(self) -> str:
        return re.sub(r"\s+", " ", html.unescape("".join(self._dek_parts))).strip()


def _parse_iso_utc(raw: str, slug: str) -> datetime:
    value = raw.strip()
    if not value:
        raise ValueError(f"{slug}: missing publication date metadata")
    if value.endswith("Z"):
        value = value[:-1] + "+00:00"
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _resolve_cover_info(root: Path, cover_url: str) -> tuple[int, str]:
    if not cover_url:
        return 0, "image/png"
    parsed = urlsplit(cover_url)
    site_parsed = urlsplit(SITE_URL)
    if parsed.netloc and parsed.netloc != site_parsed.netloc:
        guessed, _ = mimetypes.guess_type(parsed.path)
        return 0, guessed or "image/png"
    rel_path = unquote(parsed.path).lstrip("/")
    local_file = (root / rel_path).resolve()
    try:
        local_file.relative_to(root.resolve())
    except ValueError:
        return 0, "image/png"
    if local_file.is_file():
        guessed, _ = mimetypes.guess_type(str(local_file))
        return local_file.stat().st_size, guessed or "image/png"
    guessed, _ = mimetypes.guess_type(parsed.path)
    return 0, guessed or "image/png"


def parse_essay(path: Path, root: Path) -> Essay:
    slug = path.stem
    source = path.read_text(encoding="utf-8")
    page = _EssayPageParser()
    page.feed(source)
    page.close()

    canonical_url = page.canonical_url.strip() or f"{SITE_URL}/blog/{slug}.html"
    title = page.meta_prop.get("og:title", "").strip() or page.fallback_title
    if not title:
        raise ValueError(f"{path.relative_to(root)}: missing title metadata")
    description = page.meta_name.get("description", "").strip() or page.fallback_dek
    published_raw = page.meta_prop.get("article:published_time", "").strip() or page.time_datetime
    published = _parse_iso_utc(published_raw, slug)
    raw_cover = page.meta_prop.get("og:image", "").strip()
    cover_url = urljoin(canonical_url, raw_cover) if raw_cover else ""
    cover_alt = page.meta_prop.get("og:image:alt", "").strip()
    cover_length, cover_type = _resolve_cover_info(root, cover_url)

    raw_article = page.raw_article
    if not raw_article.strip():
        raise ValueError(f"{path.relative_to(root)}: missing <article> body")

    cleaner = _ArticleCleaner(canonical_url)
    cleaner.feed(raw_article)
    cleaner.close()
    article_html = cleaner.result()

    return Essay(
        slug=slug,
        title=title,
        description=description,
        published=published,
        canonical_url=canonical_url,
        cover_url=cover_url,
        cover_alt=cover_alt,
        cover_length=cover_length,
        cover_type=cover_type,
        article_html=article_html,
    )


def discover_essays(root: Path) -> list[Essay]:
    blog_dir = root / "blog"
    essays: list[Essay] = []
    for path in sorted(blog_dir.glob("*.html")):
        if path.name == "index.html":
            continue
        essays.append(parse_essay(path, root))
    essays.sort(key=lambda item: (item.published, item.slug), reverse=True)
    return essays


def _cdata(text: str) -> str:
    return "<![CDATA[" + text.replace("]]>", "]]]]><![CDATA[>") + "]]>"


def _xml_escape(text: str) -> str:
    return html.escape(text, quote=False)


def _xml_attr(text: str) -> str:
    return html.escape(text, quote=True)


def render_rss(essays: list[Essay], self_url: str, channel_title: str, channel_description: str) -> str:
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        (
            '<rss version="2.0" '
            'xmlns:atom="http://www.w3.org/2005/Atom" '
            'xmlns:content="http://purl.org/rss/1.0/modules/content/" '
            'xmlns:dc="http://purl.org/dc/elements/1.1/">'
        ),
        "  <channel>",
        f"    <title>{_xml_escape(channel_title)}</title>",
        f"    <link>{_xml_escape(SITE_URL + '/blog/')}</link>",
        f"    <description>{_xml_escape(channel_description)}</description>",
        "    <language>en-us</language>",
        f'    <atom:link href="{_xml_attr(self_url)}" rel="self" type="application/rss+xml"/>',
    ]
    for essay in essays:
        pub_rfc822 = format_datetime(essay.published, usegmt=True)
        lines.extend([
            "    <item>",
            f"      <title>{_xml_escape(essay.title)}</title>",
            f"      <link>{_xml_escape(essay.canonical_url)}</link>",
            f'      <guid isPermaLink="true">{_xml_escape(essay.canonical_url)}</guid>',
            f"      <pubDate>{pub_rfc822}</pubDate>",
            f"      <dc:creator>{_xml_escape(AUTHOR)}</dc:creator>",
            f"      <description>{_xml_escape(essay.description)}</description>",
        ])
        if essay.cover_url:
            lines.append(
                f'      <enclosure url="{_xml_attr(essay.cover_url)}" '
                f'length="{essay.cover_length}" type="{_xml_attr(essay.cover_type)}"/>'
            )
        lines.append(f"      <content:encoded>{_cdata(essay.article_html)}</content:encoded>")
        lines.append("    </item>")
    lines.extend([
        "  </channel>",
        "</rss>",
        "",
    ])
    return "\n".join(lines)


def render_handoff_html(essay: Essay) -> str:
    single_rss = f"{SITE_URL}/blog/substack/{essay.slug}.xml"
    full_rss = f"{SITE_URL}/blog/feed.xml"
    import_url = f"{SUBSTACK_URL}/publish/import"
    draft_url = f"{SUBSTACK_URL}/publish/post"
    posts_url = f"{SUBSTACK_URL}/publish/posts"
    pub_date = essay.published.strftime("%Y-%m-%d")

    cover_row = ""
    if essay.cover_url:
        cover_row = (
            f'<div class="field"><span class="field-label">Cover</span>'
            f'<code id="cover-url">{html.escape(essay.cover_url)}</code>'
            f'<button class="btn small" type="button" data-copy-target="cover-url">Copy URL</button>'
            f'<a class="btn small" href="{html.escape(essay.cover_url, quote=True)}" target="_blank" rel="noopener">Open</a></div>'
        )

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="dark">
<title>{html.escape(essay.title)} | Substack Handoff</title>
<style>
  :root {{
    color-scheme: dark;
    --bg: #07090d;
    --panel: #0e1219;
    --border: #222938;
    --ink: #f1f3f6;
    --soft: #c3c9d4;
    --muted: #8b93a3;
    --accent: #5eead4;
    --accent-ink: #071210;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0;
    background: var(--bg);
    color: var(--ink);
    font-family: Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    line-height: 1.65;
  }}
  .shell {{
    max-width: 820px;
    margin: 0 auto;
    padding: 32px 20px 64px;
  }}
  .eyebrow {{
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--accent);
    margin-bottom: 6px;
  }}
  h1 {{
    margin: 0 0 8px;
    font-size: 28px;
    line-height: 1.2;
  }}
  .dek {{
    margin: 0 0 18px;
    color: var(--soft);
  }}
  .meta {{
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    font-size: 13px;
    color: var(--muted);
    margin-bottom: 24px;
  }}
  .meta a {{ color: var(--accent); text-decoration: none; }}
  .meta a:hover {{ text-decoration: underline; }}
  .card {{
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 18px 20px;
    margin-bottom: 18px;
  }}
  .card h2 {{
    margin: 0 0 8px;
    font-size: 15px;
    color: var(--ink);
  }}
  .card p {{
    margin: 0 0 12px;
    font-size: 14px;
    color: var(--soft);
  }}
  .actions {{
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }}
  .btn {{
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 9px 14px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: #151b26;
    color: var(--ink);
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    text-decoration: none;
    cursor: pointer;
  }}
  .btn:hover {{ border-color: var(--accent); }}
  .btn.primary {{
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-ink);
  }}
  .btn.small {{
    padding: 6px 10px;
    font-size: 12px;
  }}
  .field {{
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin-top: 10px;
  }}
  .field-label {{
    min-width: 96px;
    font-size: 12px;
    color: var(--muted);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }}
  .field code {{
    flex: 1;
    min-width: 220px;
    padding: 6px 9px;
    border-radius: 6px;
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--soft);
    font-size: 12px;
    overflow-wrap: anywhere;
  }}
  .status {{
    font-size: 13px;
    color: var(--accent);
    min-height: 1.2em;
  }}
  .preview-wrap {{
    margin-top: 28px;
    border-top: 1px solid var(--border);
    padding-top: 22px;
  }}
  .preview-label {{
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    margin-bottom: 16px;
  }}
  #substack-body {{
    color: var(--soft);
    font-size: 16px;
    line-height: 1.72;
  }}
  #substack-body h2, #substack-body h3, #substack-body h4 {{
    color: var(--ink);
    line-height: 1.3;
    margin-top: 1.8em;
  }}
  #substack-body a {{ color: var(--accent); }}
  #substack-body figure {{
    margin: 26px 0;
  }}
  #substack-body img {{
    max-width: 100%;
    height: auto;
    border-radius: 8px;
    display: block;
  }}
  #substack-body figcaption {{
    margin-top: 8px;
    font-size: 13px;
    color: var(--muted);
  }}
  #substack-body blockquote {{
    margin: 24px 0;
    padding: 12px 18px;
    border-left: 3px solid var(--accent);
    background: var(--panel);
    border-radius: 0 8px 8px 0;
  }}
  #substack-body hr {{
    border: 0;
    border-top: 1px solid var(--border);
    margin: 32px 0;
  }}
</style>
</head>
<body>
<div class="shell">
  <div class="eyebrow">Substack Handoff &middot; Minds and Molecules</div>
  <h1 id="post-title">{html.escape(essay.title)}</h1>
  <p class="dek" id="post-subtitle">{html.escape(essay.description)}</p>
  <div class="meta">
    <span>Published {pub_date}</span>
    <a href="{html.escape(essay.canonical_url, quote=True)}">Live essay on lhallee.github.io</a>
    <a href="../index.html">Blog index</a>
  </div>

  <section class="card">
    <h2>1. New post (email subscribers)</h2>
    <p>Substack RSS import skips email delivery, so for a brand-new essay copy the cleaned body HTML below and paste it into a new draft.</p>
    <div class="actions">
      <button class="btn primary" type="button" id="copy-rich-btn">Copy rich HTML</button>
      <button class="btn" type="button" data-copy-target="post-title">Copy title</button>
      <button class="btn" type="button" data-copy-target="post-subtitle">Copy subtitle</button>
      <a class="btn" href="{draft_url}" target="_blank" rel="noopener">Open new Substack draft</a>
      <span class="status" id="copy-status" role="status" aria-live="polite"></span>
    </div>
    {cover_row}
  </section>

  <section class="card">
    <h2>2. Import or update via RSS</h2>
    <p>Use the single-post feed to import this essay alone, or the full feed with <strong>Update existing posts</strong> checked when refreshing edited essays.</p>
    <div class="field">
      <span class="field-label">Single post</span>
      <code id="single-rss-url">{html.escape(single_rss)}</code>
      <button class="btn small" type="button" data-copy-target="single-rss-url">Copy URL</button>
    </div>
    <div class="field">
      <span class="field-label">Full feed</span>
      <code id="full-rss-url">{html.escape(full_rss)}</code>
      <button class="btn small" type="button" data-copy-target="full-rss-url">Copy URL</button>
    </div>
    <div class="actions" style="margin-top: 14px;">
      <a class="btn" href="{import_url}" target="_blank" rel="noopener">Open Substack Importer</a>
      <a class="btn" href="{posts_url}" target="_blank" rel="noopener">Open Substack Posts Dashboard</a>
    </div>
  </section>

  <div class="preview-wrap">
    <div class="preview-label">Cleaned Substack body preview</div>
    <div id="substack-body">
{essay.article_html}
    </div>
  </div>
</div>

<script>
(function () {{
  "use strict";
  var statusEl = document.getElementById("copy-status");
  function setStatus(message) {{
    statusEl.textContent = message;
  }}
  function fallbackCopyRich(element) {{
    var selection = window.getSelection();
    var range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
    var ok = false;
    try {{
      ok = document.execCommand("copy");
    }} finally {{
      selection.removeAllRanges();
    }}
    return ok;
  }}
  function fallbackCopyText(text) {{
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try {{
      ok = document.execCommand("copy");
    }} finally {{
      document.body.removeChild(area);
    }}
    return ok;
  }}
  document.getElementById("copy-rich-btn").addEventListener("click", function () {{
    var bodyEl = document.getElementById("substack-body");
    var htmlPayload = bodyEl.innerHTML.trim();
    var textPayload = bodyEl.innerText.trim();
    if (navigator.clipboard && window.ClipboardItem) {{
      var item = new ClipboardItem({{
        "text/html": new Blob([htmlPayload], {{ type: "text/html" }}),
        "text/plain": new Blob([textPayload], {{ type: "text/plain" }})
      }});
      navigator.clipboard.write([item]).then(function () {{
        setStatus("Copied rich HTML.");
      }}, function () {{
        setStatus(fallbackCopyRich(bodyEl) ? "Copied rich HTML." : "Select the preview and press Ctrl+C.");
      }});
    }} else {{
      setStatus(fallbackCopyRich(bodyEl) ? "Copied rich HTML." : "Select the preview and press Ctrl+C.");
    }}
  }});
  var buttons = document.querySelectorAll("[data-copy-target]");
  for (var i = 0; i < buttons.length; i += 1) {{
    buttons[i].addEventListener("click", function () {{
      var target = document.getElementById(this.getAttribute("data-copy-target"));
      var text = target ? target.textContent.trim() : "";
      if (!text) {{ return; }}
      if (navigator.clipboard && navigator.clipboard.writeText) {{
        navigator.clipboard.writeText(text).then(function () {{
          setStatus("Copied.");
        }}, function () {{
          setStatus(fallbackCopyText(text) ? "Copied." : "Copy failed.");
        }});
      }} else {{
        setStatus(fallbackCopyText(text) ? "Copied." : "Copy failed.");
      }}
    }});
  }}
}})();
</script>
</body>
</html>
"""


def build_outputs(root: Path, essays: list[Essay]) -> dict[Path, str]:
    outputs: dict[Path, str] = {}
    outputs[root / "blog" / "feed.xml"] = render_rss(
        essays,
        self_url=f"{SITE_URL}/blog/feed.xml",
        channel_title=BLOG_TITLE,
        channel_description=BLOG_DESCRIPTION,
    )
    substack_dir = root / "blog" / "substack"
    for essay in essays:
        outputs[substack_dir / f"{essay.slug}.xml"] = render_rss(
            [essay],
            self_url=f"{SITE_URL}/blog/substack/{essay.slug}.xml",
            channel_title=f"{BLOG_TITLE}: {essay.title}",
            channel_description=essay.description or BLOG_DESCRIPTION,
        )
        outputs[substack_dir / f"{essay.slug}.html"] = render_handoff_html(essay)
    return outputs


def find_stale_files(root: Path, expected: dict[Path, str]) -> list[Path]:
    substack_dir = root / "blog" / "substack"
    if not substack_dir.is_dir():
        return []
    expected_resolved = {p.resolve() for p in expected}
    stale: list[Path] = []
    for path in sorted(substack_dir.iterdir()):
        if not path.is_file() or path.name in SUBSTACK_RESERVED_FILES:
            continue
        if path.resolve() not in expected_resolved:
            stale.append(path)
    return stale


def normalize_slug(token: str) -> str | None:
    cleaned = token.strip().replace("\\", "/")
    if not cleaned:
        return None
    if cleaned.startswith("blog/substack/"):
        stem = Path(cleaned).stem
        return stem or None
    if cleaned.startswith("blog/"):
        name = Path(cleaned).name
        if not name.endswith(".html") or name == "index.html":
            return None
        return Path(name).stem
    if cleaned.startswith("assets/blog/"):
        parts = cleaned.split("/")
        if len(parts) >= 3 and parts[2]:
            return parts[2]
        return None
    if "/" not in cleaned:
        name = cleaned[:-5] if cleaned.endswith(".html") else cleaned
        if name == "index":
            return None
        return name
    return None


def render_handoff_markdown(essays: list[Essay]) -> str:
    lines = [
        HANDOFF_MARKER,
        "### Substack handoff",
        "",
        "Links on `lhallee.github.io` go live about 1 minute after merging to `main` once GitHub Pages finishes deploying.",
        "",
    ]
    if not essays:
        lines.append("No matching essay pages were found for this change.")
        return "\n".join(lines) + "\n"

    for essay in essays:
        handoff_url = f"{SITE_URL}/blog/substack/{essay.slug}.html"
        single_rss_url = f"{SITE_URL}/blog/substack/{essay.slug}.xml"
        full_rss_url = f"{SITE_URL}/blog/feed.xml"
        lines.append(f"#### {essay.title}")
        if essay.description:
            lines.append(f"> {essay.description}")
        lines.extend([
            "",
            f"- **Live essay:** {essay.canonical_url}",
            f"- **One-click Substack copy page:** {handoff_url}",
            f"- **Single-post RSS feed:** `{single_rss_url}`",
            f"- **Full RSS feed:** `{full_rss_url}`",
            f"- **Substack links:** [Open Substack Importer]({SUBSTACK_URL}/publish/import) | [Open New Substack Draft]({SUBSTACK_URL}/publish/post) | [Open Substack Posts Dashboard]({SUBSTACK_URL}/publish/posts)",
            "",
            "**Two ways to publish on Substack:**",
            "1. **New post (email subscribers):** Open the one-click copy page, click **Copy rich HTML**, paste into a new Substack draft, and click **Publish**.",
            "2. **Import or edit without emailing:** Open the Substack Importer and paste the single-post RSS URL (or the full RSS URL with **Update existing posts** checked for edits). To email an RSS-imported post later, open the Substack Posts Dashboard and choose **Edit -> Continue -> Send email**.",
            "",
        ])
    return "\n".join(lines)


def validate_xml_bytes(content: str, label: str) -> None:
    try:
        ET.fromstring(content)
    except ET.ParseError as exc:
        raise ValueError(f"Generated XML {label} failed to parse: {exc}") from exc


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build Minds and Molecules RSS feeds and Substack handoff pages.")
    parser.add_argument("--check", action="store_true", help="Exit non-zero if generated files differ from disk.")
    parser.add_argument(
        "--handoff",
        nargs="*",
        metavar="SLUG_OR_PATH",
        help="Print Markdown handoff instructions for the given slugs or changed paths (all essays if omitted).",
    )
    args = parser.parse_args(argv)

    essays = discover_essays(ROOT)
    expected = build_outputs(ROOT, essays)
    for path, content in expected.items():
        if path.suffix == ".xml":
            validate_xml_bytes(content, path.relative_to(ROOT).as_posix())

    if args.handoff is not None:
        if len(args.handoff) == 0:
            selected = essays
        else:
            wanted: set[str] = set()
            for token in args.handoff:
                slug = normalize_slug(token)
                if slug:
                    wanted.add(slug)
            selected = [essay for essay in essays if essay.slug in wanted]
        sys.stdout.write(render_handoff_markdown(selected))
        return 0

    stale = find_stale_files(ROOT, expected)
    if args.check:
        drifted: list[str] = []
        for path, content in sorted(expected.items()):
            encoded = content.encode("utf-8")
            if not path.is_file() or path.read_bytes().replace(b"\r\n", b"\n") != encoded:
                drifted.append(path.relative_to(ROOT).as_posix())
        for path in stale:
            drifted.append(f"{path.relative_to(ROOT).as_posix()} (stale)")
        if drifted:
            for item in drifted:
                print(f"drift: {item}", file=sys.stderr)
            return 1
        print(f"ok: {len(expected)} generated files are up to date ({len(essays)} essays)")
        return 0

    written = 0
    for path, content in sorted(expected.items()):
        path.parent.mkdir(parents=True, exist_ok=True)
        encoded = content.encode("utf-8")
        if not path.is_file() or path.read_bytes() != encoded:
            path.write_bytes(encoded)
            written += 1
    for path in stale:
        path.unlink()
        print(f"removed stale {path.relative_to(ROOT).as_posix()}")
    print(f"built {len(expected)} files for {len(essays)} essays ({written} updated)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
