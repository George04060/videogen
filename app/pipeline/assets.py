"""Pasul 2: materialele brute (poze de pe pagină, poze și clipuri încărcate) → materiale validate și normalizate.

Pozele devin JPEG RGB cu latura mare de maximum 2400 px. Detectăm și „packshot”-urile (produs pe fundal alb sau
uniform): sunt bune pentru cadrele de preț și CTA, iar pozele cu decor sunt bune pentru hook.
Clipurile sunt verificate cu ffprobe (există pistă video, are cel puțin 1 s) și rămân neatinse până la montaj.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

from PIL import Image, ImageOps, ImageStat

from .product import Asset

MAX_SIDE = 2400
MIN_SIDE = 400


class AssetError(Exception):
    """Material invalid; mesajul poate fi arătat utilizatorului."""


def is_packshot(img: Image.Image) -> bool:
    """Fundal deschis și uniform pe margini → produs fotografiat pe alb (packshot)."""
    small = img.convert("L").resize((200, 200))
    border = 8
    strips = [
        small.crop((0, 0, 200, border)),
        small.crop((0, 200 - border, 200, 200)),
        small.crop((0, 0, border, 200)),
        small.crop((200 - border, 0, 200, 200)),
    ]
    stats = [ImageStat.Stat(s) for s in strips]
    mean = sum(s.mean[0] for s in stats) / 4
    spread = sum(s.stddev[0] for s in stats) / 4
    return mean > 225 and spread < 18


def prepare_image(source: Path, target: Path, origin: str) -> Asset:
    try:
        img = Image.open(source)
        img = ImageOps.exif_transpose(img)
        img.load()
    except Exception as e:
        raise AssetError(f"Poza {source.name} nu poate fi citită") from e
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        background = Image.new("RGBA", img.size, (255, 255, 255, 255))
        img = Image.alpha_composite(background, img)
    img = img.convert("RGB")
    if min(img.size) < MIN_SIDE:
        raise AssetError(f"Poza {source.name} e prea mică ({img.width}×{img.height}); minimum {MIN_SIDE} px")
    img.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    target.parent.mkdir(parents=True, exist_ok=True)
    img.save(target, "JPEG", quality=92)
    return Asset(kind="image", path=target, width=img.width, height=img.height, source=origin,
                 packshot=is_packshot(img))


def probe_video(path: Path) -> dict:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=width,height:stream_side_data=rotation:format=duration", "-of", "json", str(path)],
        capture_output=True, text=True,
    )
    if result.returncode != 0:
        raise AssetError(f"Clipul {path.name} nu poate fi citit")
    data = json.loads(result.stdout or "{}")
    streams = data.get("streams") or []
    if not streams:
        raise AssetError(f"Fișierul {path.name} nu conține video")
    stream = streams[0]
    width, height = int(stream.get("width", 0)), int(stream.get("height", 0))
    rotation = next((abs(int(sd.get("rotation", 0))) for sd in stream.get("side_data_list") or [] if "rotation" in sd), 0)
    if rotation in (90, 270):
        width, height = height, width
    duration = float((data.get("format") or {}).get("duration") or 0)
    return {"width": width, "height": height, "duration": duration}


def prepare_video(source: Path, origin: str) -> Asset:
    info = probe_video(source)
    if info["duration"] < 1:
        raise AssetError(f"Clipul {source.name} e prea scurt")
    return Asset(kind="video", path=source, width=info["width"], height=info["height"],
                 duration=info["duration"], source=origin)
