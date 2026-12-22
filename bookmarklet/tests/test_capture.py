"""Test end-to-end pentru butonul „Fă reclamă”.

Servește pagina de test din fixtures/produs pe localhost, rulează bookmarklet-ul construit (dist/bookmarklet.txt)
într-un Chromium headless, apasă „Descarcă” și verifică fișierul JSON rezultat.

Rulare (necesită: node, playwright + chromium):
    python bookmarklet/tests/test_capture.py [--screenshots DIR]
"""

import argparse
import functools
import http.server
import json
import subprocess
import sys
import threading
import urllib.parse
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
BOOKMARKLET_DIR = HERE.parent
FIXTURE = HERE / "fixtures" / "produs"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(FIXTURE))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}/"


def load_bookmarklet_code():
    subprocess.run(["node", str(BOOKMARKLET_DIR / "build.mjs")], check=True, capture_output=True)
    url = (BOOKMARKLET_DIR / "dist" / "bookmarklet.txt").read_text(encoding="utf-8").strip()
    assert url.startswith("javascript:")
    return urllib.parse.unquote(url[len("javascript:"):])


def run_capture(page, code, screenshot=None):
    """Rulează bookmarklet-ul pe pagina curentă și întoarce JSON-ul descărcat."""
    page.add_script_tag(content=code)
    button = page.locator("#videogen-capture button.primary")
    button.wait_for(timeout=15000)
    if screenshot:
        page.screenshot(path=str(screenshot))
    with page.expect_download() as info:
        button.click()
    download = info.value
    return download.suggested_filename, json.loads(Path(download.path()).read_text(encoding="utf-8"))


def image_names(data):
    return sorted(Path(urllib.parse.urlparse(i["url"]).path).name for i in data["images"])


def check_with_json_ld(filename, data):
    p = data["product"]
    assert filename == "videogen-perie-pentru-curatat-caloriferul-69-cm.json", filename
    assert data["schema"] == "videogen.product/1"
    assert p["name"] == "Perie pentru curățat caloriferul 69 cm"
    assert (p["price"], p["currency"], p["availability"]) == ("14.99", "RON", "InStock")
    assert (p["sku"], p["brand"]) == ("302982", "Magazin Test")
    assert p["breadcrumbs"] == ["Casă", "Accesorii curățenie"], p["breadcrumbs"]
    assert p["rating"] == {"value": 4.6, "count": 37}
    assert p["reviews"][0]["rating"] == 5
    assert "îndoaie" in p["text"] and "69 cm" in p["text"]
    # Poze: cele 3 ale produsului, fără duplicatul ?w=300, fără thumbnail-uri, logo sau „produse similare”.
    assert image_names(data) == ["perie-1.jpg", "perie-2.jpg", "perie-3-large.jpg"], image_names(data)
    assert all(i["dataUrl"].startswith("data:image/jpeg;base64,") for i in data["images"])
    assert all(min(i["width"], i["height"]) >= 400 for i in data["images"])
    assert [u["url"].rsplit("/", 1)[-1] for u in data["unreachableImages"]] == ["lipseste.jpg"]
    assert "404" in data["unreachableImages"][0]["error"]
    assert data["diagnostics"]["jsonLdProduct"] is True


def check_without_json_ld(filename, data):
    p = data["product"]
    assert p["name"] == "Perie pentru curățat caloriferul 69 cm"
    assert p["sku"] is None and p["price"] is None
    assert p["description"] == "Perie flexibilă pentru praful dintre elementele caloriferului."
    assert image_names(data) == ["perie-1.jpg", "perie-2.jpg", "perie-3-large.jpg"], image_names(data)
    assert data["diagnostics"]["jsonLdProduct"] is False


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--screenshots", type=Path, help="director pentru capturi de ecran ale panoului")
    args = parser.parse_args()
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
    shot = lambda name: args.screenshots / name if args.screenshots else None

    code = load_bookmarklet_code()
    server, base = start_server()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(accept_downloads=True, viewport={"width": 1280, "height": 800})

            page.goto(base, wait_until="load")
            check_with_json_ld(*run_capture(page, code, shot("panou-json-ld.png")))
            print("OK  pagină cu JSON-LD")

            page.goto(base, wait_until="load")
            page.evaluate("document.querySelectorAll('script[type=\"application/ld+json\"]').forEach(s => s.remove())")
            check_without_json_ld(*run_capture(page, code, shot("panou-fara-json-ld.png")))
            print("OK  pagină fără JSON-LD (doar OpenGraph + DOM)")

            browser.close()
    finally:
        server.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
