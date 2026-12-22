"""Teste pentru pipeline: fără internet, pe date sintetice și pe pagina de test a bookmarklet-ului.

Rulare: .venv/Scripts/python -m pytest -q
"""

import json
import subprocess
from pathlib import Path

import pytest
from PIL import Image, ImageDraw

from app.pipeline.assets import prepare_image
from app.pipeline.extract import parse_page, select_images
from app.pipeline.product import Product
from app.pipeline.render import render_ad
from app.pipeline.safe_fetch import FetchError, check_public_url
from app.pipeline.storyboard import benefits, plan_ads, price_text, short_name

ROOT = Path(__file__).resolve().parent.parent
FIXTURE_PAGE = ROOT / "bookmarklet" / "tests" / "fixtures" / "produs" / "index.html"


@pytest.mark.parametrize("url", [
    "http://127.0.0.1:8000/", "http://localhost/", "http://10.1.2.3/", "http://192.168.1.10/admin",
    "http://169.254.169.254/latest/meta-data/", "file:///etc/passwd", "ftp://example.com/x",
])
def test_rejects_non_public_urls(url):
    with pytest.raises(FetchError):
        check_public_url(url)


def test_parse_fixture_page():
    product, candidates, has_ld = parse_page(FIXTURE_PAGE.read_text(encoding="utf-8"), "https://shop.example/produs/")
    assert has_ld
    assert product.name == "Perie pentru curățat caloriferul 69 cm"
    assert (product.price, product.currency, product.brand) == ("14.99", "RON", "Magazin Test")
    assert product.breadcrumbs == ["Casă", "Accesorii curățenie"]
    assert "îndoaie" in product.text
    names = {c.rsplit("/", 1)[-1].split("?")[0] for c in candidates}
    assert {"perie-1.jpg", "perie-2.jpg", "perie-3-large.jpg"} <= names
    assert "related-1.jpg" not in names and "logo.png" not in names


def test_select_images_keeps_big_unique_largest():
    found = [
        {"url": "https://s/a.jpg?w=300", "width": 300, "height": 300, "sha256": "1"},
        {"url": "https://s/a.jpg", "width": 1500, "height": 1500, "sha256": "2"},
        {"url": "https://s/b.jpg", "width": 1200, "height": 900, "sha256": "3"},
        {"url": "https://s/b-copy.jpg", "width": 1200, "height": 900, "sha256": "3"},
        None,
    ]
    assert [f["url"] for f in select_images(found)] == ["https://s/a.jpg", "https://s/b.jpg"]


def test_benefits_skip_product_name_and_broken_sentences():
    p = Product(
        name="Set 2 bucati Perie extra-lunga pentru calorifer, flexibila, 75 cm",
        description="Perie extra-lunga pentru calorifer, flexibila, 75 cm. Ideal pentru curatarea zonelor greu "
                    "accesibile.Radiatoarele curate imbunatatesc calitatea aerului deoarece aerul cald nu se mai "
                    "amesteca cu praful\nLungime totala : 75 cm",
    )
    found = benefits(p)
    assert "Ideal pentru curatarea zonelor greu accesibile" in found
    assert "Lungime totala: 75 cm" in found
    assert not any(b.lower().startswith("perie extra-lunga") for b in found)
    assert not any(b.startswith("Radiatoarele") for b in found)


def test_names_and_price():
    assert short_name("Set 2 bucati Perie de curatare extra-lunga pentru canale, 75 cm") == "Perie de curatare extra-lunga"
    assert price_text(Product(price="50.74", currency="RON")) == "Doar 50,74 lei"
    assert price_text(Product()) is None


def make_assets(folder: Path, n: int = 3):
    assets = []
    for i in range(n):
        raw = folder / f"raw-{i}.png"
        img = Image.new("RGB", (1200, 1000), (255, 255, 255) if i == 0 else (60 + 60 * i, 90, 140))
        ImageDraw.Draw(img).rectangle((400, 150, 800, 850), fill=(20, 20, 20))
        img.save(raw)
        assets.append(prepare_image(raw, folder / f"img-{i}.jpg", "upload"))
    return assets


def test_plans_have_valid_length_and_different_hooks(tmp_path):
    assets = make_assets(tmp_path)
    assert assets[0].packshot and not assets[1].packshot
    product = Product(name="Perie flexibilă", price="19.90", currency="RON",
                      description="Ideal pentru spații înguste. Ușor de folosit. Lungime 70 cm.")
    plans = plan_ads(product, assets, 3)
    assert len({p.hook for p in plans}) == 3
    for plan in plans:
        assert 30 <= plan.duration <= 50
        assert plan.shots[0].role == "hook" and plan.shots[-1].role == "cta"


@pytest.mark.slow
def test_render_produces_vertical_mp4(tmp_path):
    assets = make_assets(tmp_path, 2)
    plan = plan_ads(Product(name="Produs test", price="10", currency="RON",
                            description="Ideal pentru test. Rapid și simplu."), assets, 1)[0]
    out = render_ad(plan, tmp_path / "work", tmp_path / "reclama-1.mp4")
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json",
         str(out)], capture_output=True, text=True, check=True)
    info = json.loads(probe.stdout)
    video = next(s for s in info["streams"] if s["codec_type"] == "video")
    assert (video["width"], video["height"]) == (1080, 1920)
    assert any(s["codec_type"] == "audio" for s in info["streams"])
    assert 30 <= float(info["format"]["duration"]) <= 50
    assert out.with_suffix(".jpg").exists()
