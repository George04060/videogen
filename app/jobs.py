"""Joburi de generare: un job = o cerere (link și/sau fișiere + număr de clipuri) → N reclame.

Starea fiecărui job stă într-un status.json în folderul lui, ca pagina să poată afișa progresul și ca rezultatele
să supraviețuiască unui restart. Joburile rulează pe rând (un singur worker): montajul folosește deja toate
nucleele procesorului, iar pe serverul din cloud fiecare job va avea mașina lui.
"""

from __future__ import annotations

import json
import logging
import secrets
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

from .pipeline.assets import AssetError, prepare_image, prepare_video
from .pipeline.extract import extract_from_bookmarklet, extract_from_url, save_images
from .pipeline.product import Asset, Product
from .pipeline.render import RenderError, render_ad
from .pipeline.safe_fetch import FetchError
from .pipeline.storyboard import plan_ads

log = logging.getLogger("videogen.jobs")
_executor = ThreadPoolExecutor(max_workers=1)
_lock = threading.Lock()


@dataclass
class JobRequest:
    url: str | None
    count: int
    photos: list[Path] = field(default_factory=list)
    videos: list[Path] = field(default_factory=list)
    product_file: Path | None = None


def new_job_id() -> str:
    return secrets.token_urlsafe(9).replace("-", "a").replace("_", "b")


class Job:
    def __init__(self, folder: Path):
        self.folder = folder
        self.status_path = folder / "status.json"

    @property
    def id(self) -> str:
        return self.folder.name

    def read(self) -> dict:
        return json.loads(self.status_path.read_text(encoding="utf-8"))

    def update(self, **changes) -> None:
        with _lock:
            data = self.read() if self.status_path.exists() else {"id": self.id}
            data.update(changes)
            tmp = self.status_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(self.status_path)


def submit(job: Job, request: JobRequest) -> None:
    job.update(state="queued", step="În așteptare", progress=0, clips=[], count=request.count, url=request.url)
    _executor.submit(_run, job, request)


def _run(job: Job, request: JobRequest) -> None:
    try:
        _pipeline(job, request)
    except (FetchError, AssetError, ValueError, RenderError) as e:
        job.update(state="error", step="Eroare", error=str(e))
    except Exception:  # eroare neprevăzută: o logăm complet, utilizatorul vede un mesaj scurt
        log.exception("job %s failed", job.id)
        job.update(state="error", step="Eroare", error="Eroare internă la generare. Încearcă din nou.")


def _pipeline(job: Job, request: JobRequest) -> None:
    assets_dir, out_dir = job.folder / "assets", job.folder / "output"

    # 1. Produsul: din link, din fișierul butonului „Fă reclamă” sau doar din ce a încărcat utilizatorul.
    job.update(state="running", step="Citesc produsul", progress=5)
    product, page_images = Product(), []
    if request.product_file:
        product, page_images = extract_from_bookmarklet(json.loads(request.product_file.read_text(encoding="utf-8")))
    elif request.url:
        try:
            product, page_images = extract_from_url(request.url)
        except FetchError:
            if not (request.photos or request.videos):
                raise
            # Pagina e blocată, dar avem materiale încărcate: continuăm doar cu ele.
            product = Product(url=request.url)
    job.update(product={"name": product.name, "price": product.price, "currency": product.currency,
                        "url": product.url})

    # 2. Materialele: întâi cele încărcate de client (cele mai fidele), apoi pozele de pe pagină.
    job.update(step="Pregătesc pozele și clipurile", progress=15)
    assets: list[Asset] = []
    for path in request.videos:
        assets.append(prepare_video(path, "upload"))
    for i, path in enumerate(request.photos, 1):
        assets.append(prepare_image(path, assets_dir / f"upload-{i:02d}.jpg", "upload"))
    for i, path in enumerate(save_images(page_images, assets_dir / "raw"), 1):
        try:
            assets.append(prepare_image(path, assets_dir / f"page-{i:02d}.jpg", "page"))
        except AssetError:
            continue
    if not assets:
        raise ValueError("Nu am găsit nicio poză sau clip al produsului. Încarcă câteva poze.")
    if not product.name:
        product.name = "Produsul"

    # 3. Planurile reclamelor.
    job.update(step="Scriu scenariile", progress=25, assets=[a.to_dict() for a in assets])
    plans = plan_ads(product, assets, request.count)

    # 4. Montajul, reclamă cu reclamă.
    out_dir.mkdir(parents=True, exist_ok=True)
    clips = []
    per_ad = 70 / len(plans)
    for n, plan in enumerate(plans):
        def on_shot(i, total, n=n, plan=plan):
            job.update(step=f"Montez reclama {plan.index} din {len(plans)} (cadrul {i}/{total})",
                       progress=int(25 + per_ad * (n + i / total)))

        video = render_ad(plan, job.folder / f"work-{plan.index}", out_dir / f"reclama-{plan.index}.mp4", on_shot)
        script = out_dir / f"reclama-{plan.index}.txt"
        script.write_text(plan.script_text(), encoding="utf-8")
        clips.append({"index": plan.index, "angle": plan.angle, "hook": plan.hook,
                      "duration": round(plan.duration, 1), "video": video.name,
                      "thumb": video.with_suffix(".jpg").name, "script": script.name,
                      "voiceover": plan.voiceover})
        job.update(clips=clips)

    job.update(state="done", step="Gata", progress=100)
