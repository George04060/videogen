"""Pasul 1: din linkul produsului → date produs + poze candidate.

Aceeași ordine de surse ca la bookmarklet (bookmarklet/src/videogen-capture.js):
JSON-LD Product → OpenGraph/meta → DOM. Pentru poze mai folosim un truc generic: magazinele țin galeria
produsului în același folder ca poza principală (ex. eMAG: /products/<id>/images/...), deci orice URL de imagine
din HTML (inclusiv din JavaScript-ul paginii) aflat în acel folder e candidat. Fiecare candidat e descărcat și
măsurat; rămân doar pozele mari, fără duplicate.
"""

from __future__ import annotations

import base64
import hashlib
import html
import io
import json
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urljoin, urlsplit, urlunsplit

from bs4 import BeautifulSoup
from PIL import Image

from .product import Product
from .safe_fetch import BLOCKED_MESSAGE, FetchError, fetch

MIN_SIDE = 400
MAX_CANDIDATES = 40
MAX_IMAGES = 12
MAX_TEXT = 12000

IMAGE_URL_RE = re.compile(r"https?://[^\s\"'<>\\]+?\.(?:jpe?g|png|webp)(?:\?[^\s\"'<>\\]*)?", re.I)
NOISE_RE = re.compile(
    r"(^|[\s_-])(related|recommend\w*|similar\w*|upsell|cross-?sell|footer|header|banner|logo|icons?|sprite|"
    r"avatar|payment\w*|social|newsletter)([\s_-]|$)",
    re.I,
)
NOISE_TAGS = {"header", "footer", "nav", "aside"}
ZOOM_ATTRS = ("data-zoom", "data-zoom-image", "data-large", "data-large-image", "data-full", "data-original",
              "data-big", "data-image", "data-src")
DETAIL_RE = re.compile(r"descri|detal|detail|specif|caracteristic|feature|benefic", re.I)


def clean(s) -> str:
    return re.sub(r"\s+", " ", html.unescape(str(s or ""))).strip()


def strip_tags(s: str) -> str:
    """Descrierile din JSON-LD conțin uneori HTML (<br>, <b>): îl transformăm în text cu rânduri."""
    s = re.sub(r"<br\s*/?>|</p>|</li>", "\n", s or "", flags=re.I)
    s = re.sub(r"<[^>]+>", " ", s)
    lines = [clean(line) for line in html.unescape(s).split("\n")]
    return "\n".join(line for line in lines if line)


# ---------- JSON-LD ----------

def json_ld_objects(soup: BeautifulSoup) -> list[dict]:
    out: list[dict] = []

    def walk(node, depth=0):
        if depth > 10:
            return
        if isinstance(node, list):
            for n in node:
                walk(n, depth + 1)
        elif isinstance(node, dict):
            out.append(node)
            for v in node.values():
                walk(v, depth + 1)

    for script in soup.find_all("script", type="application/ld+json"):
        try:
            walk(json.loads(script.string or script.get_text() or ""))
        except json.JSONDecodeError:
            continue
    return out


def is_type(obj: dict, name: str) -> bool:
    types = obj.get("@type", [])
    types = types if isinstance(types, list) else [types]
    return any(str(t).lower() == name.lower() for t in types)


def ld_image_urls(value) -> list[str]:
    items = value if isinstance(value, list) else [value] if value else []
    urls = []
    for i in items:
        url = i if isinstance(i, str) else (i.get("contentUrl") or i.get("url")) if isinstance(i, dict) else None
        if url:
            urls.append(html.unescape(url))
    return urls


# ---------- meta + DOM ----------

def meta(soup: BeautifulSoup, key: str) -> str | None:
    tag = soup.find("meta", attrs={"property": key}) or soup.find("meta", attrs={"name": key})
    return clean(tag.get("content")) if tag and tag.get("content") else None


def in_noise(tag) -> bool:
    for node in [tag, *tag.parents]:
        if getattr(node, "name", None) in (None, "[document]", "body", "html"):
            break
        if node.name in NOISE_TAGS:
            return True
        classes = node.get("class") or []
        signature = f"{node.get('id') or ''} {' '.join(classes) if isinstance(classes, list) else classes}"
        if NOISE_RE.search(signature):
            return True
    return False


BLOCK_TAGS = ["p", "li", "div", "tr", "dd", "dt", "h1", "h2", "h3", "h4", "h5", "h6", "section", "table", "ul", "ol"]


def block_text(tag) -> str:
    """Text cu rânduri noi doar la elemente de tip bloc și <br>, nu la <b>/<span> din mijlocul propoziției."""
    parts: list[str] = []
    for node in tag.descendants:
        if isinstance(node, str):
            if node.parent.name not in ("script", "style", "noscript"):
                parts.append(str(node))
        elif node.name == "br" or node.name in BLOCK_TAGS:
            parts.append("\n")
    return "".join(parts)


def looks_like_menu(lines: list[str]) -> bool:
    """Meniu sau listă de linkuri: multe rânduri, aproape toate scurte. O descriere are propoziții."""
    if len(lines) < 8:
        return False
    short = sum(1 for line in lines if len(line) < 35)
    return short / len(lines) > 0.7


def page_text(soup: BeautifulSoup) -> str:
    picked: list = []
    texts: list[str] = []
    for tag in soup.find_all(True):
        signature = f"{tag.get('id') or ''} {' '.join(tag.get('class') or [])} {tag.get('itemprop') or ''}"
        if not DETAIL_RE.search(signature) or tag.name in ("script", "style", "noscript", "meta", "link"):
            continue
        if tag.find("h1") or any(parent is p for parent in tag.parents for p in picked) or in_noise(tag):
            continue
        lines = [clean(t) for t in block_text(tag).split("\n") if clean(t)]
        text = "\n".join(lines)
        if len(text) < 40 or text in texts or looks_like_menu(lines):
            continue
        picked.append(tag)
        texts.append(text)
    return "\n\n".join(texts)[:MAX_TEXT]


# ---------- poze ----------

def folder_of(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.netloc}{parts.path.rsplit('/', 1)[0]}/"


def without_query(url: str) -> str:
    p = urlsplit(url)
    return urlunsplit((p.scheme, p.netloc, p.path, "", ""))


def collect_image_candidates(soup: BeautifulSoup, raw_html: str, base_url: str, ld_images: list[str]) -> list[str]:
    ordered: list[str] = []

    def add(u: str | None):
        if not u:
            return
        url = urljoin(base_url, html.unescape(u.strip()))
        if url.startswith(("http://", "https://")) and not re.search(r"\.svg(\?|$)", url, re.I) and url not in ordered:
            ordered.append(url)

    main_images = [*ld_images, meta(soup, "og:image:secure_url"), meta(soup, "og:image")]
    for u in main_images:
        add(u)
    for tag in soup.select('[itemprop="image"]'):
        add(tag.get("content") or tag.get("src") or tag.get("href"))

    # Galeria din același folder cu poza principală, oriunde apare în HTML (și în JavaScript-ul paginii).
    folders = {folder_of(urljoin(base_url, html.unescape(u))) for u in main_images if u}
    for match in IMAGE_URL_RE.findall(raw_html.replace("\\/", "/")):
        if folder_of(html.unescape(match)) in folders:
            add(match)

    # Atribute de zoom și imagini din DOM, în afara zonelor de zgomot.
    for tag in soup.find_all(True):
        if not any(tag.has_attr(a) for a in ZOOM_ATTRS) and tag.name != "img":
            continue
        if in_noise(tag):
            continue
        for a in ZOOM_ATTRS:
            add(tag.get(a))
        if tag.name == "img":
            add(tag.get("src"))

    # Pentru fiecare URL cu parametri (ex. ?width=80) încercăm și originalul fără parametri: deseori e cel mare.
    with_originals: list[str] = []
    for u in ordered:
        for v in (without_query(u), u) if "?" in u else (u,):
            if v not in with_originals:
                with_originals.append(v)
    return with_originals[:MAX_CANDIDATES]


def download_image(url: str) -> dict | None:
    try:
        result = fetch(url, max_bytes=20 * 1024 * 1024, accept="image/*")
        img = Image.open(io.BytesIO(result.content))
        img.load()
    except Exception:  # orice eroare de rețea sau imagine invalidă → candidatul e ignorat
        return None
    return {"url": url, "bytes": result.content, "width": img.width, "height": img.height,
            "sha256": hashlib.sha256(result.content).hexdigest()}


def select_images(found: list[dict]) -> list[dict]:
    big = [f for f in found if f and min(f["width"], f["height"]) >= MIN_SIDE]
    by_hash: dict[str, dict] = {}
    for f in big:
        by_hash.setdefault(f["sha256"], f)
    by_file: dict[str, dict] = {}
    for f in by_hash.values():
        key = without_query(f["url"])
        prev = by_file.get(key)
        if prev is None or f["width"] * f["height"] > prev["width"] * prev["height"]:
            by_file[key] = f
    return list(by_file.values())[:MAX_IMAGES]


# ---------- intrări publice ----------

def parse_page(raw: str, url: str) -> tuple[Product, list[str], bool]:
    """HTML → (produs, URL-uri candidate pentru poze, are JSON-LD Product). Fără rețea, deci testabil."""
    soup = BeautifulSoup(raw, "html.parser")

    objects = json_ld_objects(soup)
    ld = next((o for o in objects if is_type(o, "Product")), None) or {}
    offers = ld.get("offers") or {}
    offer = offers[0] if isinstance(offers, list) and offers else offers if isinstance(offers, dict) else {}
    brand = ld.get("brand")
    crumbs_obj = next((o for o in objects if is_type(o, "BreadcrumbList")), None)
    crumbs = []
    if crumbs_obj:
        items = sorted(crumbs_obj.get("itemListElement") or [], key=lambda e: e.get("position") or 0)
        crumbs = [clean(e.get("name") or (e.get("item") or {}).get("name")) for e in items if isinstance(e, dict)]

    h1 = soup.find("h1")
    product = Product(
        name=clean(ld.get("name")) or meta(soup, "og:title") or (clean(h1.get_text()) if h1 else "") or clean(soup.title.string if soup.title else ""),
        brand=clean(brand.get("name") if isinstance(brand, dict) else brand) or None,
        price=clean(offer.get("price") or offer.get("lowPrice")) or meta(soup, "product:price:amount"),
        currency=clean(offer.get("priceCurrency")) or meta(soup, "product:price:currency"),
        description=strip_tags(ld.get("description") or "") or meta(soup, "og:description") or meta(soup, "description") or "",
        text=page_text(soup),
        breadcrumbs=[c for c in crumbs if c],
        url=url,
    )
    return product, collect_image_candidates(soup, raw, url, ld_image_urls(ld.get("image"))), bool(ld)


def extract_from_url(url: str) -> tuple[Product, list[dict]]:
    """Întoarce produsul și pozele (bytes) găsite pe pagină."""
    page = fetch(url, accept="text/html,application/xhtml+xml")
    product, candidates, has_product_data = parse_page(page.content.decode("utf-8", errors="replace"), page.url)
    with ThreadPoolExecutor(max_workers=6) as pool:
        found = list(pool.map(download_image, candidates))
    images = select_images(found)

    # Pagină de verificare anti-bot în loc de produs: fără date de produs și fără poze.
    if not has_product_data and not images:
        raise FetchError(BLOCKED_MESSAGE)
    return product, images


def extract_from_bookmarklet(data: dict) -> tuple[Product, list[dict]]:
    """Fișierul descărcat de butonul „Fă reclamă” (schema videogen.product/1)."""
    if data.get("schema") != "videogen.product/1":
        raise ValueError("Fișierul nu e de la butonul „Fă reclamă”")
    p = data.get("product") or {}
    product = Product(
        name=clean(p.get("name")), brand=p.get("brand"), price=p.get("price"), currency=p.get("currency"),
        description=clean(p.get("description")), text=str(p.get("text") or "")[:MAX_TEXT],
        breadcrumbs=list(p.get("breadcrumbs") or []), url=(data.get("page") or {}).get("url"),
    )
    images = []
    for img in data.get("images") or []:
        header, _, payload = str(img.get("dataUrl") or "").partition(",")
        if not header.startswith("data:image/") or ";base64" not in header:
            continue
        content = base64.b64decode(payload)
        images.append({"url": img.get("url"), "bytes": content, "width": img.get("width"), "height": img.get("height"),
                       "sha256": hashlib.sha256(content).hexdigest()})
    return product, images[:MAX_IMAGES]


def save_images(images: list[dict], folder: Path, prefix: str = "page") -> list[Path]:
    folder.mkdir(parents=True, exist_ok=True)
    paths = []
    for i, img in enumerate(images, 1):
        path = folder / f"{prefix}-{i:02d}.img"
        path.write_bytes(img["bytes"])
        paths.append(path)
    return paths
