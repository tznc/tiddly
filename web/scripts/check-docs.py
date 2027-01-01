"""Audit the static HTML readers and search crawlers receive after a site build."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit
from xml.etree import ElementTree
import os
import sqlite3

SITE = "https://tiddly.app"
WEB = Path(__file__).resolve().parents[1]
BUILD = WEB / "build"


class Page(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.ids = set()
        self.noindex = False
        self.links = []
        self.canonicals = []
        self.descriptions = []
        self.titles = []
        self.headings = []
        self.buffer = None
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.add(attrs["id"])
        if tag in ("title", "h1"):
            self.buffer = []
        if tag == "meta" and attrs.get("name") == "description":
            self.descriptions.append(attrs.get("content", "").strip())
        if tag == "meta" and attrs.get("name") == "robots":
            self.noindex = "noindex" in attrs.get("content", "").lower()
        if tag == "link" and attrs.get("rel") == "canonical":
            self.canonicals.append(attrs.get("href"))
        if tag == "a" and attrs.get("href"):
            self.links.append(attrs["href"])

    def handle_data(self, data):
        if self.buffer is not None:
            self.buffer.append(data)

    def handle_endtag(self, tag):
        if tag in ("title", "h1") and self.buffer is not None:
            target = self.titles if tag == "title" else self.headings
            target.append("".join(self.buffer).strip())
            self.buffer = None


def check():
    pages = {
        "/" + path.parent.relative_to(BUILD).as_posix() + "/": Page(path.read_text(encoding="utf8"))
        for path in (BUILD / "docs").rglob("index.html")
    }
    assert "/docs/" in pages, "Build the website before checking docs"
    preview = os.environ.get("GITHUB_EVENT_NAME") == "pull_request"
    # Docusaurus omits the sitemap when every route is marked noindex.
    if not preview:
        sitemap = {item.text for item in ElementTree.parse(BUILD / "sitemap.xml").findall(".//{*}loc")}
        indexed = {url for url in sitemap if url.startswith(SITE + "/docs/")}
        assert indexed == {SITE + path for path in pages}, "Docs and sitemap disagree"
    [index] = (BUILD / "assets/docs-search").glob("docs.*.db")
    search = sqlite3.connect(index).execute("SELECT path FROM docs")
    assert {path.rstrip("/") + "/" for (path,) in search} == pages.keys(), "Search index is incomplete"

    # Check static links so navigation still works before JavaScript loads.
    home = Page((BUILD / "index.html").read_text(encoding="utf8"))
    direct = {urlsplit(link).path for link in home.links if link.startswith("/docs/")}
    reachable = direct | {
        urlsplit(link).path
        for path in direct
        for link in pages[path].links
        if link.startswith("/docs/")
    }
    missing = pages.keys() - reachable
    assert not missing, f"More than two links from the homepage: {sorted(missing)}"

    seen = {}
    for path, page in pages.items():
        assert page.noindex == preview, (path, "unexpected robots metadata")
        assert page.canonicals == [SITE + path], (path, page.canonicals)
        for name in ("titles", "headings", "descriptions"):
            values = getattr(page, name)
            assert len(values) == 1 and values[0], (path, name, values)
            key = (name, values[0])
            assert key not in seen, (path, "duplicates", seen.get(key), key)
            seen[key] = path
        for link in page.links:
            target = urlsplit(urljoin(SITE + path, link))
            if target.netloc != "tiddly.app":
                continue
            if target.path.startswith("/examples/"):
                assert (BUILD / target.path.lstrip("/")).is_file(), (path, link)
            if target.path.startswith("/docs/"):
                assert target.path in pages, (path, link)
                if target.fragment:
                    assert unquote(target.fragment) in pages[target.path].ids, (path, link)
    print(f"Checked navigation depth, metadata, indexing rules, search, downloads and internal links for {len(pages)} docs pages.")


if __name__ == "__main__":
    check()
