"""VideoGen, pașii 3–4 ai mișcării: animația ghid → video realist, cu produsul real păstrat.

Intrarea e pachetul descărcat din pagina VideoGen (ZIP sau dezarhivat): ghid.mp4 (produsul real mișcat de cod),
masca.mp4 (unde e produsul, cadru cu cadru), produs.png, prompt.json.

3a. Fotografia de pornire: un model de imagini (RealVisXL V5, OpenRAIL++, cu ControlNet de adâncime) pictează în
   jurul produsului real, pe forma primului cadru din ghid, o scenă care arată ca o fotografie. Modelul video mic
   copiază stilul a ce primește: pornit doar din ghidul desenat, la a cincea rulare totul a ieșit desen animat.
3b. Realism în mișcare: Wan 2.1 VACE 1.3B (Apache 2.0), video-to-video. Din ghid se calculează adâncimea fiecărui
   cadru (Depth Anything V2 Small, Apache 2.0); modelul pornește de la fotografie (primul cadru, păstrat, și imagine
   de referință) și o continuă pe forma și mișcarea din ghid.
4. Fidelitate: peste fiecare cadru generat se pune înapoi produsul real (pixelii din ghid, adică din poză), exact
   unde spune masca. Se măsoară și cât a deviat modelul pe zona produsului: e dovada că fără pasul 4 produsul
   s-ar fi schimbat.

Rulează pe GPU-ul gratuit din Kaggle (T4, 16 GB). Varianta de producție, pe un GPU mai mare: Wan 2.2 (același
tip de licență). `--proba` sare peste modele și verifică pe procesor restul lanțului (citire, compoziție, rapoarte).
"""

import argparse
import gc
import json
import time
import zipfile
from pathlib import Path

import imageio.v2 as imageio
import numpy as np
from PIL import Image, ImageFilter

MODEL_ID = "Wan-AI/Wan2.1-VACE-1.3B-diffusers"
DEPTH_ID = "depth-anything/Depth-Anything-V2-Small-hf"
PHOTO_ID = "SG161222/RealVisXL_V5.0"  # SDXL antrenat pe fotografii (OpenRAIL++, permite folosire comercială)
PHOTO_DEPTH_ID = "diffusers/controlnet-depth-sdxl-1.0"
PHOTO_VAE_ID = "madebyollin/sdxl-vae-fp16-fix"  # VAE-ul original SDXL dă NaN în fp16 (MIT)
PHOTO_W, PHOTO_H = 768, 1344  # 9:16 la ~1 MP, rezoluția la care e antrenat SDXL
GEN_W, GEN_H = 480, 848  # 9:16, multipli de 16, aproape de rezoluția nativă a modelului 1.3B (480p)
FPS = 16
# Nivelurile din masca.mp4: alb = produs (rămâne cel real), gri = partea pe care o apucă mâna (modelul are voie
# s-o redeseneze, ca degetele să fie în jurul mânerului), negru = scena. Peste FIXED înseamnă „produs real”.
FIXED = 200

# Ce nu vrem să vedem, pentru orice scenă (pachetul adaugă ce e specific scenei); în engleză, ca promptul (Wan e antrenat pe engleză și chineză).
NEGATIVE = ("blurry, low quality, jpeg artifacts, overexposed, static, still picture, text, subtitles, watermark, "
            "logo, deformed, disfigured, melting, morphing object, changed shape, extra objects, duplicated object, "
            "extra fingers, fused fingers, poorly drawn hands, messy background, flicker")
# Pentru fotografie: tot ce ține de desen. Scurt, ca promptul (encoderul de text SDXL citește ~75 de token-uri).
PHOTO_NEGATIVE = ("cartoon, illustration, drawing, painting, anime, vector art, flat colors, 3d render, cgi, "
                  "plastic, toy, deformed hand, extra fingers, fused fingers, blurry, lowres, text, watermark")


# ---------- pachetul ----------

def find_packages(root: Path) -> list[Path]:
    """Scenele din pachet: fiecare folder cu prompt.json + ghid.mp4, în ordinea numelor (1-praf, 2-frecare…).
    Pachetele vechi au o singură scenă, direct în rădăcină. Kaggle dezarhivează singur ZIP-urile încărcate ca
    dataset; dacă găsim doar ZIP-ul, îl dezarhivăm noi."""
    found = sorted({m.parent for m in root.rglob("prompt.json") if (m.parent / "ghid.mp4").exists()},
                   key=lambda f: f.name)
    if found:
        return found
    for archive in sorted(root.rglob("*.zip")):
        with zipfile.ZipFile(archive) as z:
            if any(n.endswith("prompt.json") for n in z.namelist()):
                target = Path("pachet")
                z.extractall(target)
                return find_packages(target)
    raise FileNotFoundError(f"Nu găsesc pachetul VideoGen (prompt.json + ghid.mp4) în {root}")


def read_video(path: Path) -> list[np.ndarray]:
    with imageio.get_reader(str(path), "ffmpeg") as reader:
        return [np.asarray(frame)[..., :3] for frame in reader]


def write_video(path: Path, frames, fps: int = FPS, block: int = 16) -> None:
    with imageio.get_writer(str(path), fps=fps, codec="libx264", quality=8, pixelformat="yuv420p",
                            macro_block_size=block) as writer:
        for frame in frames:
            writer.append_data(np.asarray(frame, dtype=np.uint8))


def load_package(folder: Path) -> dict:
    meta = json.loads((folder / "prompt.json").read_text(encoding="utf-8"))
    guide = read_video(folder / "ghid.mp4")
    mask = [f[..., 0] for f in read_video(folder / "masca.mp4")]
    n = min(len(guide), len(mask), meta.get("frames", 81))
    n = (n - 1) // 4 * 4 + 1  # Wan cere 4k+1 cadre
    return {"meta": meta, "guide": guide[:n], "mask": mask[:n],
            "product": Image.open(folder / "produs.png").convert("RGBA")}


# ---------- pasul 3: intrările pentru model ----------

def depth_video(frames: list[np.ndarray]) -> list[Image.Image]:
    """Adâncimea fiecărui cadru din ghid, normalizată o singură dată pentru tot clipul (altfel ar pâlpâi).
    Aproape = deschis, ca în adnotatorul de adâncime folosit la antrenarea VACE."""
    import torch
    from transformers import pipeline

    estimator = pipeline("depth-estimation", model=DEPTH_ID, device=0 if torch.cuda.is_available() else -1)
    depths = [out["predicted_depth"].squeeze().float().cpu().numpy()
              for out in estimator([Image.fromarray(f) for f in frames], batch_size=8)]
    del estimator
    gc.collect()
    lo = min(d.min() for d in depths)
    hi = max(d.max() for d in depths)
    images = []
    for d in depths:
        gray = ((d - lo) / max(hi - lo, 1e-6) * 255).astype(np.uint8)
        images.append(Image.fromarray(gray).convert("RGB").resize((GEN_W, GEN_H), Image.BICUBIC))
    return images


def shrink_edges(binary: Image.Image) -> Image.Image:
    """Strânge masca cu 1 px (marginea din ghid amestecă produsul cu fundalul schiței), dar numai pe părțile
    groase. Pe cele subțiri, cum e mânerul periei, strângerea mânca aproape tot: la a patra rulare, mânerul real
    a ieșit decolorat, pentru că în locul lui rămăsese ce pictase modelul."""
    eroded = binary.filter(ImageFilter.MinFilter(3))
    thick = eroded.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(5))  # unde masca are ≥ 5 px
    return Image.fromarray(np.where(np.asarray(thick) > 0, np.asarray(eroded), np.asarray(binary)).astype(np.uint8))


def grip_zone(mask: np.ndarray) -> np.ndarray:
    """Zona gri din mască (bucata de produs lăsată modelului), fără inelul de gri de pe marginea netezită a
    produsului: păstrăm doar petele gri late de cel puțin 3 px."""
    band = Image.fromarray(np.where((mask > 60) & (mask <= FIXED), 255, 0).astype(np.uint8))
    return np.asarray(band.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))) > 0


def has_hand(frame: np.ndarray, zone: np.ndarray) -> bool:
    """E piele în zona dată? Test simplu de culoare (YCrCb), suficient ca să deosebească o mână de un mâner de
    lemn deschis sau de un căpăcel inventat. Lemnul mai închis la culoare poate trece drept piele."""
    if zone.sum() < 50:
        return False
    ycc = np.asarray(Image.fromarray(frame).convert("YCbCr"), dtype=np.int16)
    y, cb, cr = ycc[..., 0], ycc[..., 1], ycc[..., 2]
    skin = (y > 60) & (cr >= 148) & (cr <= 178) & (cb >= 80) & (cb <= 130)  # lemnul deschis are Cr ~142
    return skin[zone].mean() > 0.25


def keep_mask(mask: np.ndarray, size: tuple[int, int]) -> Image.Image:
    """Unde e produsul real (alb), la rezoluția cerută, strâns pe margini."""
    keep = Image.fromarray(mask).resize(size, Image.BILINEAR).point(lambda v: 255 if v > FIXED else 0)
    return shrink_edges(keep)


def photo_prompt(meta: dict) -> str:
    """Textul pentru fotografie: cel scurt din pachet sau, la pachetele mai vechi, prima frază a promptului video."""
    text = meta.get("photo_prompt") or meta["prompt"].split(". ")[0]
    return f"RAW photo, {text}, 35mm lens, natural light, sharp focus, realistic textures"


def photo_frame(pack: dict, depth0: Image.Image, *, steps: int, seed: int, conditioning: float) -> Image.Image:
    """Pasul 3a: primul cadru ca fotografie. Produsul rămâne cel din poză (mască neagră), restul e pictat din nou de
    tot (strength 1.0, deci culorile plate din ghid nu contează), pe forma dată de adâncimea primului cadru.
    Rezultatul e la rezoluția ghidului, cu produsul real pus înapoi peste el."""
    import torch
    from diffusers import AutoencoderKL, ControlNetModel, StableDiffusionXLControlNetInpaintPipeline

    guide0 = Image.fromarray(pack["guide"][0])
    size = guide0.size
    keep = keep_mask(pack["mask"][0], (PHOTO_W, PHOTO_H))
    t0 = time.time()
    dtype = torch.float16  # T4 nu are bf16; cu VAE-ul reparat, fp16 e stabil la SDXL
    controlnet = ControlNetModel.from_pretrained(PHOTO_DEPTH_ID, torch_dtype=dtype, variant="fp16")
    vae = AutoencoderKL.from_pretrained(PHOTO_VAE_ID, torch_dtype=dtype)
    pipe = StableDiffusionXLControlNetInpaintPipeline.from_pretrained(
        PHOTO_ID, controlnet=controlnet, vae=vae, torch_dtype=dtype, variant="fp16").to("cuda")
    try:
        image = pipe(
            prompt=photo_prompt(pack["meta"]),
            negative_prompt=PHOTO_NEGATIVE,
            image=guide0.resize((PHOTO_W, PHOTO_H), Image.LANCZOS),
            mask_image=Image.eval(keep, lambda v: 255 - v),  # alb = pictează, negru = produsul rămâne
            control_image=depth0.resize((PHOTO_W, PHOTO_H), Image.BICUBIC),
            controlnet_conditioning_scale=conditioning,
            strength=1.0,
            height=PHOTO_H, width=PHOTO_W,
            num_inference_steps=steps, guidance_scale=6.0,
            generator=torch.Generator().manual_seed(seed),
        ).images[0]
    finally:
        del pipe, controlnet, vae
        gc.collect()
        torch.cuda.empty_cache()
    print(f"fotografia primului cadru, gata în {time.time() - t0:.0f} s")
    return put_product_back(image.convert("RGB").resize(size, Image.LANCZOS), guide0, pack["mask"][0])


def put_product_back(image: Image.Image, guide: Image.Image, mask: np.ndarray) -> Image.Image:
    alpha = keep_mask(mask, image.size).filter(ImageFilter.GaussianBlur(1.0))
    return Image.composite(guide.resize(image.size, Image.LANCZOS), image, alpha)


def vace_inputs(pack: dict, depth: list[Image.Image], keep_product: bool,
                first: Image.Image | None = None) -> tuple[list, list]:
    """Videoul de control și masca pentru VACE. VACE împarte fiecare cadru în două: unde masca e neagră, pixelii
    se păstrează; unde e albă, modelul generează după semnalul de acolo (aici: adâncimea).

    keep_product=True: pe zona produsului punem pixelii reali din ghid, cu mască neagră, iar în rest adâncimea, cu
    mască albă. Modelul pictează doar scena din jurul produsului și nu mai are loc să-l reinventeze. La prima
    rulare, cu totul generat, perii dintre elemente deveniseră o baghetă de lemn, mai lată decât peria, și se
    vedea o dungă pe lângă produsul pus înapoi. Zona gri din masca pachetului (capătul mânerului, unde îl apucă
    mâna) rămâne de generat: la a doua rulare, mânerul real pus peste mâna generată acoperea degetele.
    keep_product=False: tot cadrul e generat după adâncime (varianta primei rulări).
    first: fotografia de pornire (pasul 3a). Primul cadru e ea, păstrat întreg (mască neagră); modelul continuă
    de acolo, în stilul ei, în loc să pornească doar de la adâncimea unui desen."""
    video, masks = [], []
    for i, (g, m, d) in enumerate(zip(pack["guide"], pack["mask"], depth)):
        if i == 0 and first is not None:
            video.append(first.resize((GEN_W, GEN_H), Image.LANCZOS))
            masks.append(Image.new("L", (GEN_W, GEN_H), 0))
            continue
        if not keep_product:
            video.append(d)
            masks.append(Image.new("L", (GEN_W, GEN_H), 255))
            continue
        keep = keep_mask(m, (GEN_W, GEN_H))
        real = Image.fromarray(g).resize((GEN_W, GEN_H), Image.LANCZOS)
        video.append(Image.composite(real, d, keep))
        masks.append(Image.eval(keep, lambda v: 255 - v))  # negru = păstrează produsul, alb = generează
    return video, masks


def reference_image(pack: dict) -> Image.Image:
    """Imaginea de referință pentru VACE. Cu fotografia de pornire: ea (scena întreagă, deci stilul de fotografie).
    Altfel, produsul decupat, centrat pe alb: la a treia rulare, cu mâna cerută doar prin text, modelul a desenat
    atunci produsul a doua oară, în mână; la a patra, fără nicio imagine, mâna n-a mai apărut deloc."""
    if pack.get("photo") is not None:
        return pack["photo"].resize((GEN_W, GEN_H), Image.LANCZOS)
    product = pack["product"]
    canvas = Image.new("RGB", (GEN_W, GEN_H), (255, 255, 255))
    scale = min(GEN_W * 0.9 / product.width, GEN_H * 0.9 / product.height)
    item = product.resize((max(1, round(product.width * scale)), max(1, round(product.height * scale))), Image.LANCZOS)
    canvas.paste(item, ((GEN_W - item.width) // 2, (GEN_H - item.height) // 2), item)
    return canvas


def negative_prompt(meta: dict) -> str:
    extra = meta.get("negative_prompt") or ""
    return f"{NEGATIVE}, {extra}" if extra else NEGATIVE


def encode_prompt(prompt: str, negative: str):
    """Textul: encoderul UMT5 (11 GB) rulează o singură dată, pe procesor, în bf16. În fp16 poate da valori infinite,
    iar pe T4 n-ar încăpea lângă modelul video. După codare îl eliberăm."""
    import torch
    from diffusers import WanVACEPipeline

    t0 = time.time()
    encoder = WanVACEPipeline.from_pretrained(MODEL_ID, transformer=None, vae=None, torch_dtype=torch.bfloat16)
    with torch.no_grad():
        embeds = encoder.encode_prompt(
            prompt=prompt, negative_prompt=negative, do_classifier_free_guidance=True,
            max_sequence_length=512, device=torch.device("cpu"), dtype=torch.bfloat16)
    del encoder
    gc.collect()
    print(f"prompt codat în {time.time() - t0:.0f} s")
    return embeds


def generate(pack: dict, control: list[Image.Image], masks: list[Image.Image], embeds, *, dtype, steps: int,
             seed: int, conditioning: float) -> list[np.ndarray]:
    import torch
    from diffusers import AutoencoderKLWan, WanVACEPipeline
    from diffusers.schedulers.scheduling_unipc_multistep import UniPCMultistepScheduler

    prompt_embeds, negative_embeds = embeds
    vae = AutoencoderKLWan.from_pretrained(MODEL_ID, subfolder="vae", torch_dtype=torch.float32)
    pipe = WanVACEPipeline.from_pretrained(MODEL_ID, vae=vae, text_encoder=None, tokenizer=None, torch_dtype=dtype)
    pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config, flow_shift=3.0)  # 3.0 pentru 480p
    pipe.to("cuda")
    if hasattr(pipe.vae, "enable_tiling"):
        pipe.vae.enable_tiling()

    n = len(control)
    t0 = time.time()
    try:
        frames = pipe(
            video=control,
            mask=masks,
            reference_images=[reference_image(pack)] if pack.get("use_reference") else None,
            conditioning_scale=conditioning,
            prompt_embeds=prompt_embeds.to("cuda", dtype),
            negative_prompt_embeds=negative_embeds.to("cuda", dtype),
            height=GEN_H, width=GEN_W, num_frames=n,
            num_inference_steps=steps, guidance_scale=5.0,
            generator=torch.Generator().manual_seed(seed),
            output_type="np",
        ).frames[0]
    finally:
        del pipe, vae
        gc.collect()
        torch.cuda.empty_cache()
    print(f"video generat în {(time.time() - t0) / 60:.1f} min ({dtype})")
    return frames


def realistic(pack: dict, control: list[Image.Image], masks: list[Image.Image], *, steps: int, seed: int,
              conditioning: float):
    """Pasul 3 cu plasă de siguranță: pe plăcile fără bf16 (T4, P100) încearcă fp16; dacă iese stricat (NaN sau
    imagine uniformă), reia în fp32, mai lent, dar stabil."""
    import torch

    assert torch.cuda.is_available(), "Pasul 3 are nevoie de GPU (în Kaggle: Settings → Accelerator → GPU T4)."
    major, _ = torch.cuda.get_device_capability()
    print(f"GPU: {torch.cuda.get_device_name()}")
    embeds = encode_prompt(pack["meta"]["prompt"], negative_prompt(pack["meta"]))
    for dtype in ([torch.bfloat16] if major >= 8 else [torch.float16, torch.float32]):
        frames = generate(pack, control, masks, embeds, dtype=dtype, steps=steps, seed=seed, conditioning=conditioning)
        if np.isfinite(frames).all() and frames.std() > 0.02:
            return [(np.clip(f, 0, 1) * 255).astype(np.uint8) for f in frames]
        print(f"rezultatul în {dtype} e stricat (NaN sau imagine uniformă); reiau")
    raise RuntimeError("Generarea a eșuat și în fp32.")


# ---------- pasul 4: produsul real înapoi + verificarea ----------

def soft_mask(mask: np.ndarray, frame: np.ndarray) -> tuple[np.ndarray, bool]:
    """Unde punem produsul real înapoi: zona albă, strânsă pe margini (shrink_edges) și netezită.

    Zona gri (bucata de produs lăsată modelului, ca s-o cuprindă mâna) intră și ea, ca plasă de siguranță, dacă
    modelul n-a desenat acolo o mână: la a patra rulare, fără mână, capătul mânerului devenise un căpăcel
    portocaliu. Al doilea rezultat spune dacă plasa a fost folosită."""
    grip = grip_zone(mask)
    rescued = bool(grip.sum() >= 50 and not has_hand(frame, grip))
    fixed = (mask > FIXED) | (grip if rescued else False)
    img = shrink_edges(Image.fromarray(np.where(fixed, 255, 0).astype(np.uint8))).filter(ImageFilter.GaussianBlur(1.0))
    return np.asarray(img, dtype=np.float32)[..., None] / 255.0, rescued


def edges(gray: np.ndarray) -> np.ndarray:
    gx = np.zeros_like(gray)
    gy = np.zeros_like(gray)
    gx[:, 1:-1] = gray[:, 2:] - gray[:, :-2]
    gy[1:-1, :] = gray[2:, :] - gray[:-2, :]
    return np.hypot(gx, gy)


def product_drift(generated: np.ndarray, guide: np.ndarray, mask: np.ndarray) -> dict:
    """Cât a schimbat modelul produsul, în zona lui: culoare (diferența medie) și formă/textură (cât de diferite
    sunt contururile). 0 = identic."""
    inside = np.asarray(Image.fromarray(mask).filter(ImageFilter.MinFilter(5))) > FIXED
    if inside.sum() < 50:
        return {"pixeli": int(inside.sum()), "culoare": None, "contur": None}
    g = generated.astype(np.float32)
    r = guide.astype(np.float32)
    color = float(np.abs(g - r)[inside].mean() / 255)
    eg = edges(g.mean(axis=2))[inside]
    er = edges(r.mean(axis=2))[inside]
    cosine = float((eg * er).sum() / (np.linalg.norm(eg) * np.linalg.norm(er) + 1e-6))
    return {"pixeli": int(inside.sum()), "culoare": round(color, 4), "contur": round(1 - cosine, 4)}


def finish(pack: dict, generated: list[np.ndarray], out: Path) -> dict:
    """Aduce generarea la rezoluția ghidului, pune produsul real înapoi și scrie videourile + raportul."""
    guide, mask = pack["guide"], pack["mask"]
    h, w = guide[0].shape[:2]
    raw, final, compare, drift = [], [], [], []
    rescued_frames = 0
    for g, m, gen in zip(guide, mask, generated):
        up = np.asarray(Image.fromarray(gen).resize((w, h), Image.LANCZOS))
        alpha, rescued = soft_mask(m, up)
        rescued_frames += rescued
        composed = (up * (1 - alpha) + g * alpha).astype(np.uint8)
        raw.append(up)
        final.append(composed)
        drift.append(product_drift(up, g, m))
        small = [np.asarray(Image.fromarray(x).resize((w // 2, h // 2), Image.LANCZOS)) for x in (g, up, composed)]
        compare.append(np.concatenate(small, axis=1))

    out.mkdir(parents=True, exist_ok=True)
    write_video(out / "final.mp4", final)
    write_video(out / "brut.mp4", raw)
    write_video(out / "comparatie.mp4", compare, block=8)  # 3 × 360 = 1080 px: se împarte la 8, nu la 16
    Image.fromarray(final[len(final) // 2]).save(out / "cadru-final.png")

    measured = [d for d in drift if d["culoare"] is not None]
    summary = {
        "cadre": len(final),
        "rezolutie": [w, h],
        "fps": FPS,
        "deviere_produs_fara_pasul_4": {
            "culoare_medie": round(float(np.mean([d["culoare"] for d in measured])), 4) if measured else None,
            "contur_mediu": round(float(np.mean([d["contur"] for d in measured])), 4) if measured else None,
            "cadre_cu_deviere_mare": sum(1 for d in measured if d["contur"] > 0.35 or d["culoare"] > 0.15),
        },
        "cadre_cu_maner_apucat": sum(1 for m in mask if grip_zone(m).sum() >= 50),
        "cadre_fara_mana_in_zona_gri": rescued_frames,  # acolo s-a pus înapoi și bucata gri, din produsul real
        "pe_cadru": drift,
        "fisiere": {
            "final.mp4": "scena generată + produsul real pus înapoi (de folosit în reclamă)",
            "brut.mp4": "ce a generat modelul, fără pasul 4",
            "comparatie.mp4": "ghid | brut | final, unul lângă altul",
        },
    }
    (out / "raport.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    return summary


# ---------- tot lanțul ----------

def run(input_root: Path, out: Path, *, only: list[str] | None = None, **settings) -> list[dict]:
    """Toate scenele din pachet, pe rând. Fiecare are folderul ei în out (out/2-frecare/...), iar clipurile finale
    sunt copiate și unul lângă altul (out/final-1-praf.mp4, final-2-frecare.mp4…), ca să le descarci și să le încarci
    în pagină toate odată. O scenă care eșuează e notată în raport, iar celelalte merg mai departe: rularea durează
    1–2 ore și nu trebuie pierdută toată pentru o eroare."""
    import shutil
    import traceback

    folders = find_packages(input_root)
    if only:
        folders = [f for f in folders if any(key in f.name for key in only)]
    print(f"{len(folders)} scene: {', '.join(f.name for f in folders)}")
    out.mkdir(parents=True, exist_ok=True)
    summaries = []
    for i, folder in enumerate(folders, 1):
        name = folder.name if len(folders) > 1 or folder.name[:1].isdigit() else "scena"
        print(f"\n===== scena {i} din {len(folders)}: {name} =====")
        try:
            summary = run_scene(folder, out / name, **settings)
            shutil.copyfile(out / name / "final.mp4", out / f"final-{name}.mp4")
            summaries.append({"scena": name, **{k: v for k, v in summary.items() if k != "pe_cadru"}})
        except Exception as error:  # noqa: BLE001 – o scenă stricată nu oprește restul
            traceback.print_exc()
            summaries.append({"scena": name, "eroare": f"{type(error).__name__}: {error}"})
        (out / "raport-scene.json").write_text(json.dumps(summaries, ensure_ascii=False, indent=2), encoding="utf-8")
    return summaries


def run_scene(folder: Path, out: Path, *, steps: int = 25, seed: int = 42, conditioning: float = 0.7,
              keep_product: bool = True, reference: bool = True, photo: bool = True, photo_conditioning: float = 0.7,
              proba: bool = False) -> dict:
    pack = load_package(folder)
    pack["use_reference"] = reference
    print(f"pachet: {folder} · scena „{pack['meta'].get('scene')}” · {len(pack['guide'])} cadre · "
          f"control {conditioning} · produs păstrat: {'da' if keep_product else 'nu'} · "
          f"imagine de referință: {'da' if reference else 'nu'} · fotografie de pornire: {'da' if photo else 'nu'}")
    out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    if proba:
        # Fără modele: adâncimea e luminozitatea ghidului, „fotografia” e primul cadru estompat, iar „generarea” e
        # ghidul micșorat, cu culorile alterate. Verifică restul lanțului: intrările, compoziția, rapoartele.
        depth = [Image.fromarray(f).convert("L").convert("RGB").resize((GEN_W, GEN_H)) for f in pack["guide"]]
        if photo:
            guide0 = Image.fromarray(pack["guide"][0])
            pack["photo"] = put_product_back(guide0.filter(ImageFilter.GaussianBlur(6)), guide0, pack["mask"][0])
        generated = [np.ascontiguousarray(np.asarray(
            Image.fromarray(f).resize((GEN_W, GEN_H)).filter(ImageFilter.GaussianBlur(2)))[..., ::-1])
            for f in pack["guide"]]
    else:
        depth = depth_video(pack["guide"])
        depth[0].save(out / "adancime-0.png")
        if photo:
            pack["photo"] = photo_frame(pack, depth[0], steps=30, seed=seed, conditioning=photo_conditioning)
    if pack.get("photo") is not None:
        pack["photo"].save(out / "poza-1.png")
    control, masks = vace_inputs(pack, depth, keep_product, first=pack.get("photo"))
    control[len(control) // 2].save(out / "control-mijloc.png")
    masks[len(masks) // 2].save(out / "masca-control-mijloc.png")
    if not proba:
        generated = realistic(pack, control, masks, steps=steps, seed=seed, conditioning=conditioning)
    summary = finish(pack, generated, out)
    summary["setari"] = {"pasi": steps, "seed": seed, "control": conditioning, "produs_pastrat": keep_product,
                         "imagine_referinta": "fotografia" if reference and photo else reference,
                         "fotografie_de_pornire": photo, "control_fotografie": photo_conditioning if photo else None}
    summary["durata_min"] = round((time.time() - t0) / 60, 1)
    (out / "raport.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in summary.items() if k != "pe_cadru"}, ensure_ascii=False, indent=2))
    return summary


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8")  # consola Windows; pe Kaggle e deja UTF-8
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("intrare", type=Path, help="folderul sau ZIP-ul cu pachetul din pagina VideoGen")
    parser.add_argument("--iesire", type=Path, default=Path("rezultat"))
    parser.add_argument("--pasi", type=int, default=25)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--control", type=float, default=0.7, help="cât de strict urmează ghidul (0.5–1.0)")
    parser.add_argument("--fara-fotografie", action="store_true",
                        help="nu face fotografia de pornire (varianta rulărilor 1–5, doar din ghidul desenat)")
    parser.add_argument("--control-fotografie", type=float, default=0.7,
                        help="cât de strict urmează fotografia forma din ghid (0.4–0.9)")
    parser.add_argument("--genereaza-tot", action="store_true",
                        help="nu fixa produsul la generare (varianta primei rulări)")
    parser.add_argument("--fara-referinta", action="store_true", help="nu-i da modelului poza produsului decupat")
    parser.add_argument("--proba", action="store_true", help="fără modele, doar pe procesor")
    parser.add_argument("--doar", nargs="*", help="doar scenele ale căror nume conțin aceste cuvinte (ex. frecare)")
    a = parser.parse_args()
    root = a.intrare
    if root.suffix == ".zip":
        with zipfile.ZipFile(root) as z:
            z.extractall(a.iesire.parent / "pachet")
        root = a.iesire.parent / "pachet"
    run(root, a.iesire, only=a.doar, steps=a.pasi, seed=a.seed, conditioning=a.control, keep_product=not a.genereaza_tot,
        reference=not a.fara_referinta, photo=not a.fara_fotografie, photo_conditioning=a.control_fotografie,
        proba=a.proba)
