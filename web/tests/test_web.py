"""Test end-to-end pentru pagina din browser (web/), cu Edge sau Chrome (au encoder H.264/AAC).

1. servește web/ (aplicația) și pagina de magazin de test din bookmarklet/tests/fixtures pe localhost;
2. pe pagina magazinului rulează butonul „Fă reclamă” generat chiar de aplicație și apasă „Fă reclamă în VideoGen”;
3. în fereastra VideoGen deschisă verifică produsul primit, generează 2 reclame și descarcă MP4-urile, apoi
   pachetul pentru modelul video (produsul decupat + animația ghid + masca, 720×1280, 81 de cadre);
4. opțional (--photos/--video): încarcă poze și un clip, ca un utilizator fără buton.

Rulare: python web/tests/test_web.py [--channel msedge|chrome] [--out DIR] [--photos a.jpg b.jpg] [--video clip.mp4]
        [--app-url https://george04060.github.io/videogen/]   (testează pagina publicată în loc de copia locală)
Verificarea MP4 folosește ffprobe.
"""

import argparse
import functools
import http.server
import json
import subprocess
import sys
import threading
import zipfile
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
SHOP = ROOT / "bookmarklet" / "tests" / "fixtures" / "produs"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve(directory: Path) -> str:
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(directory)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_address[1]}/"


def probe(path: Path) -> dict:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height:format=duration",
                          "-of", "json", str(path)], capture_output=True, text=True, check=True).stdout
    info = json.loads(out)
    video = next(s for s in info["streams"] if s["codec_type"] == "video")
    audio = [s["codec_name"] for s in info["streams"] if s["codec_type"] == "audio"]
    return {"codec": video["codec_name"], "size": (video["width"], video["height"]),
            "duration": float(info["format"]["duration"]), "audio": audio}


def generate_and_check(app, out: Path, prefix: str, count: int) -> None:
    app.click(f'label:has(input[value="{count}"]) span')
    app.click("#generate")
    app.wait_for_function(f"document.querySelectorAll('.clip').length >= {count} && "
                          "document.querySelector('#step').textContent.startsWith('Gata')", timeout=300_000)
    print("   ", app.text_content("#step"))
    for i in range(1, count + 1):
        with app.expect_download() as info:
            app.click(f".clip:nth-child({i}) a[download]")
        target = out / f"{prefix}-reclama-{i}.mp4"
        info.value.save_as(target)
        p = probe(target)
        print(f"    {target.name}: {p}")
        assert p["codec"] == "h264" and p["size"] == (1080, 1920), p
        assert 30 <= p["duration"] <= 50, p


SCENE_FILES = {"prompt.json", "ghid.mp4", "masca.mp4", "cadru-0.png", "masca-0.png", "produs.png"}


def check_guide(app, out: Path, prefix: str) -> None:
    assert app.is_visible("#motion-result"), "lipsește pachetul pentru modelul video"
    print("   ", app.text_content("#cutout-info"))
    with app.expect_download() as info:
        app.click("#guide-download")
    target = out / f"{prefix}-ghid.zip"
    info.value.save_as(target)
    with zipfile.ZipFile(target) as z:
        names = z.namelist()
        assert z.testzip() is None and "CITESTE.txt" in names, names
        folders = sorted({n.split("/")[0] for n in names if "/" in n})
        assert folders, names
        for folder in folders:
            files = {n.split("/", 1)[1] for n in names if n.startswith(folder + "/")}
            assert files == SCENE_FILES, (folder, files)
            z.extract(f"{folder}/ghid.mp4", out / prefix)
            z.extract(f"{folder}/masca.mp4", out / prefix)
            meta = json.loads(z.read(f"{folder}/prompt.json"))
            stream = json.loads(subprocess.run(
                ["ffprobe", "-v", "error", "-count_frames", "-show_entries", "stream=width,height,nb_read_frames",
                 "-of", "json", str(out / prefix / folder / "ghid.mp4")],
                capture_output=True, text=True, check=True).stdout)["streams"][0]
            print(f"    {target.name} · {folder}: „{meta['scene']}”, {stream['width']}×{stream['height']}, "
                  f"{stream['nb_read_frames']} cadre")
            assert (stream["width"], stream["height"], int(stream["nb_read_frames"])) == (720, 1280, 81), stream


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--channel", default="msedge")
    parser.add_argument("--out", type=Path, default=Path("web-test-output"))
    parser.add_argument("--photos", nargs="*", default=[])
    parser.add_argument("--video", nargs="*", default=[], help="unul sau mai multe clipuri")
    parser.add_argument("--app-url", help="adresa aplicației publicate; implicit servește web/ local")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    subprocess.run(["node", str(ROOT / "bookmarklet" / "build.mjs")], check=True, capture_output=True)
    app_url, shop_url = args.app_url or serve(WEB), serve(SHOP)

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        context = browser.new_context(accept_downloads=True, viewport={"width": 1100, "height": 1000})

        # Butonul exact cum îl face aplicația (cu adresa ei), rulat pe pagina magazinului.
        app = context.new_page()
        app.goto(app_url)
        app.wait_for_function("document.querySelector('#bookmarklet').href.startsWith('javascript:')")
        support = app.evaluate("import('./lib/render.js').then(m => m.checkSupport())")
        print("suport browser:", support)
        bookmarklet = app.get_attribute("#bookmarklet", "href")
        app.close()

        shop = context.new_page()
        shop.goto(shop_url)
        shop.evaluate("(code) => eval(decodeURIComponent(code.slice('javascript:'.length)))", bookmarklet)
        send = shop.locator("#videogen-capture button.primary")
        send.wait_for(timeout=15_000)
        assert send.text_content() == "Fă reclamă în VideoGen"
        with context.expect_page() as popup:
            send.click()
        app = popup.value
        app.wait_for_selector("#product-summary:not([hidden])", timeout=15_000)
        assert app.input_value("#name") == "Perie pentru curățat caloriferul 69 cm"
        assert app.input_value("#price") == "14.99"
        print("OK  produs primit de la buton:", app.text_content("#product-summary .small"))
        app.screenshot(path=str(args.out / "1-produs-primit.png"), full_page=True)

        generate_and_check(app, args.out, "magazin", 2)
        app.screenshot(path=str(args.out / "2-rezultate.png"), full_page=True)
        print("OK  2 reclame din produsul trimis de buton")
        check_guide(app, args.out, "magazin")
        print("OK  pachetul pentru modelul video")

        if args.photos or args.video:
            page = context.new_page()
            page.goto(app_url)
            if args.photos:
                page.set_input_files("#photos", args.photos)
            if args.video:
                page.set_input_files("#videos", args.video)
            page.click("summary")
            page.fill("#name", "Set 2 perii flexibile pentru calorifer, 75 cm")
            page.fill("#price", "50.74")
            page.fill("#description", "Ideal pentru curățarea zonelor greu accesibile. Complet flexibilă, se îndoaie "
                                      "în orice formă. Lungime totală: 75 cm.")
            generate_and_check(page, args.out, "upload", 1)
            print("OK  reclamă din poze și clip încărcate")
            if page.is_visible("#motion-result"):
                check_guide(page, args.out, "upload")
                page.screenshot(path=str(args.out / "3-miscare.png"), full_page=True)

        browser.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
