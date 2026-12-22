"""Pasul 5: AdPlan → MP4 vertical 1080×1920, 30 fps, H.264 + AAC (formatul cerut de Meta și TikTok).

Fiecare cadru se randează separat cu FFmpeg, apoi cadrele se lipesc (concat, fără re-encodare):
- poză: compoziție 9:16 făcută cu Pillow (poza reală a produsului, intactă, peste fundal din aceeași poză,
  estompat), apoi mișcare de cameră lentă (zoompan);
- clip: decupat la 9:16 din centru;
- text: randat cu Pillow ca PNG transparent (diacritice corecte, font inclus în proiect), suprapus cu fade-in.

Pixelii produsului nu sunt modificați: doar scalați și mutați. Textul stă în zona de sus, sub bara TikTok/Meta,
iar produsul în centru, deasupra zonei de jos acoperite de butoanele aplicațiilor.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

from .storyboard import AdPlan, Shot

W, H, FPS = 1080, 1920, 30
STILL_SCALE = 1.5  # compozițiile statice se fac mai mari, ca zoom-ul să nu pixeleze
FONT_PATH = Path(__file__).resolve().parent.parent / "assets" / "fonts" / "Montserrat-Variable.ttf"

CAPTION_TOP = 250
CAPTION_MAX_W = 920
GREEN = (10, 125, 50)


class RenderError(Exception):
    pass


def ffmpeg(*args: str) -> None:
    result = subprocess.run(["ffmpeg", "-v", "error", "-y", *args], capture_output=True, text=True)
    if result.returncode != 0:
        raise RenderError(result.stderr.strip()[-800:])


def font(size: int, weight: int = 800) -> ImageFont.FreeTypeFont:
    f = ImageFont.truetype(str(FONT_PATH), size)
    f.set_variation_by_axes([weight])
    return f


# ---------- compoziție poză ----------

def compose_still(image_path: Path, packshot: bool, out: Path) -> None:
    w2, h2 = int(W * STILL_SCALE), int(H * STILL_SCALE)
    img = Image.open(image_path).convert("RGB")

    if img.width / img.height <= 0.65:
        # Poză deja verticală: o folosim pe tot ecranul.
        ImageOps.fit(img, (w2, h2), Image.LANCZOS).save(out)
        return

    if packshot:
        background = Image.new("RGB", (w2, h2), (244, 244, 242))
    else:
        background = ImageOps.fit(img, (w2, h2), Image.LANCZOS).filter(ImageFilter.GaussianBlur(45))
        background = Image.eval(background, lambda v: int(v * 0.55))

    product = img.copy()
    product.thumbnail((int(w2 * 0.94), int(h2 * 0.52)), Image.LANCZOS)
    x = (w2 - product.width) // 2
    y = int(h2 * 0.57) - product.height // 2

    if not packshot:
        mask = Image.new("L", product.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, *product.size), radius=36, fill=255)
        shadow = Image.new("RGBA", (w2, h2), (0, 0, 0, 0))
        ImageDraw.Draw(shadow).rounded_rectangle((x, y + 18, x + product.width, y + product.height + 18), radius=36,
                                                 fill=(0, 0, 0, 150))
        shadow = shadow.filter(ImageFilter.GaussianBlur(28))
        background = Image.alpha_composite(background.convert("RGBA"), shadow).convert("RGB")
        background.paste(product, (x, y), mask)
    else:
        background.paste(product, (x, y))
    background.save(out)


# ---------- text ----------

def wrap(draw: ImageDraw.ImageDraw, text: str, f: ImageFont.FreeTypeFont, max_w: int) -> list[str]:
    lines: list[str] = []
    for word in text.split():
        candidate = f"{lines[-1]} {word}" if lines else word
        if lines and draw.textlength(candidate, font=f) <= max_w:
            lines[-1] = candidate
        else:
            lines.append(word)
    return lines


def caption_png(text: str, role: str, out: Path) -> None:
    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)

    if role == "hook":
        f, fill, box = font(82, 850), (17, 17, 17), (255, 255, 255, 245)
    elif role == "price":
        f, fill, box = font(96, 900), (255, 255, 255), (*GREEN, 240)
    elif role == "cta":
        f, fill, box = font(84, 850), (255, 255, 255), (*GREEN, 245)
    else:
        f, fill, box = font(64, 750), (255, 255, 255), (17, 17, 17, 215)

    # Micșorăm fontul până încape în maximum 3 rânduri.
    lines = wrap(draw, text, f, CAPTION_MAX_W - 80)
    while len(lines) > 3 and f.size > 40:
        f = font(f.size - 6, 800)
        lines = wrap(draw, text, f, CAPTION_MAX_W - 80)

    line_h = int(f.size * 1.2)
    text_w = max(draw.textlength(line, font=f) for line in lines)
    box_w, box_h = int(text_w) + 80, line_h * len(lines) + 56
    x0 = (W - box_w) // 2
    y0 = CAPTION_TOP if role in ("hook", "benefit") else int(H * 0.16)
    draw.rounded_rectangle((x0, y0, x0 + box_w, y0 + box_h), radius=28, fill=box)
    for i, line in enumerate(lines):
        lw = draw.textlength(line, font=f)
        draw.text(((W - lw) / 2, y0 + 28 + i * line_h), line, font=f, fill=fill)
    canvas.save(out)


# ---------- cadre ----------

def zoompan_expr(motion: str, frames: int) -> str:
    progress = f"on/{frames}"
    if motion == "zoom_out":
        z, x, y = f"1.12-0.12*{progress}", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"
    elif motion == "pan_right":
        z, x, y = "1.10", f"(iw-iw/zoom)*{progress}", "ih/2-(ih/zoom/2)"
    elif motion == "pan_left":
        z, x, y = "1.10", f"(iw-iw/zoom)*(1-{progress})", "ih/2-(ih/zoom/2)"
    else:
        z, x, y = f"1+0.12*{progress}", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"
    return f"zoompan=z='{z}':x='{x}':y='{y}':d={frames}:s={W}x{H}:fps={FPS}"


def render_shot(shot: Shot, work: Path, index: int) -> Path:
    frames = round(shot.duration * FPS)
    out = work / f"shot-{index:02d}.mp4"
    inputs: list[str] = []

    if shot.asset.kind == "image":
        still = work / f"still-{index:02d}.png"
        compose_still(shot.asset.path, shot.asset.packshot, still)
        inputs += ["-i", str(still)]
        base = f"[0:v]{zoompan_expr(shot.motion, frames)},setsar=1[bg]"
    else:
        inputs += ["-stream_loop", "-1", "-ss", f"{shot.clip_start:.2f}", "-i", str(shot.asset.path)]
        base = f"[0:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},fps={FPS},setsar=1[bg]"

    if shot.caption:
        caption = work / f"caption-{index:02d}.png"
        caption_png(shot.caption, shot.role, caption)
        inputs += ["-loop", "1", "-framerate", str(FPS), "-t", f"{shot.duration:.2f}", "-i", str(caption)]
        graph = (f"{base};[1:v]format=rgba,fade=t=in:st=0.15:d=0.35:alpha=1[cap];"
                 f"[bg][cap]overlay=0:0,format=yuv420p[v]")
    else:
        graph = f"{base};[bg]format=yuv420p[v]"

    ffmpeg(*inputs, "-filter_complex", graph, "-map", "[v]", "-frames:v", str(frames), "-an",
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-r", str(FPS), str(out))
    return out


def render_ad(plan: AdPlan, work: Path, output: Path, on_shot=None) -> Path:
    """Randează toate cadrele și le lipește. on_shot(i, total) e apelat după fiecare cadru (pentru progres)."""
    work.mkdir(parents=True, exist_ok=True)
    parts = []
    for i, shot in enumerate(plan.shots, 1):
        parts.append(render_shot(shot, work, i))
        if on_shot:
            on_shot(i, len(plan.shots))

    concat_list = work / "concat.txt"
    concat_list.write_text("".join(f"file '{p.resolve().as_posix()}'\n" for p in parts), encoding="utf-8")
    # Pistă audio goală deocamdată: platformele preferă clipuri cu audio. Vocea vine în pasul următor.
    ffmpeg("-f", "concat", "-safe", "0", "-i", str(concat_list),
           "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
           "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-shortest",
           "-movflags", "+faststart", str(output))
    ffmpeg("-ss", "1.5", "-i", str(output), "-frames:v", "1", "-q:v", "3", str(output.with_suffix(".jpg")))
    return output
