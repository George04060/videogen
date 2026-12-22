"""Pasul 3: produs + materiale → N planuri de reclamă (storyboard + textul vocii).

Versiunea asta e bazată pe reguli, fără AI: hook din șabloane, beneficii extrase din descriere, preț și CTA.
Rolul ei e să avem tot lanțul funcțional cap-coadă. Următorul pas e un LLM open-weights (Qwen, pe GPU-ul nostru)
care primește aceleași date și întoarce același format (AdPlan), cu unghiuri de marketing alese pentru produs.
Restul pipeline-ului nu se schimbă.

Structura unei reclame (30–50 s): hook → beneficii → detalii → preț → CTA. Fiecare variantă (1..N) are alt
hook, altă ordine a materialelor și alte mișcări de cameră.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from itertools import cycle

from .product import Asset, Product

MIN_TOTAL = 32.0
MAX_TOTAL = 48.0

HOOK_S = 3.0
BENEFIT_S = 4.0
DETAIL_S = 3.0
PRICE_S = 3.5
CTA_S = 3.0

MOTIONS = ["zoom_in", "pan_right", "zoom_out", "pan_left"]

# (unghi, șablon hook). {name} = numele scurt al produsului, {benefit} = primul beneficiu.
HOOKS = [
    ("beneficiu direct", "{benefit}"),
    ("curiozitate", "Ai nevoie de asta acasă"),
    ("produsul în prim-plan", "{name}: merită?"),
    ("descoperire", "Nu știai că ai nevoie de asta"),
    ("dovadă socială", "De ce îl cumpără toată lumea?"),
]

BENEFIT_WORDS = re.compile(
    r"ușor|usor|rapid|flexibil|ideal|curat|fără|fara|rezistent|lung|compact|simplu|practic|sigur|eficient|"
    r"durabil|reglabil|universal|ergonomic|economi", re.I,
)
UNIT = re.compile(r"\d+([.,]\d+)?\s?(cm|mm|m|kg|g|l|ml|w|v|mah|buc)\b", re.I)


@dataclass
class Shot:
    asset: Asset
    duration: float
    role: str  # hook | benefit | detail | price | cta
    caption: str | None = None
    motion: str = "zoom_in"
    clip_start: float = 0.0


@dataclass
class AdPlan:
    index: int
    angle: str
    hook: str
    shots: list[Shot] = field(default_factory=list)
    voiceover: list[str] = field(default_factory=list)

    @property
    def duration(self) -> float:
        return sum(s.duration for s in self.shots)

    def script_text(self) -> str:
        lines = [f"Reclama {self.index} – unghi: {self.angle}", f"Durată: {self.duration:.0f} s", "", "VOCE:"]
        lines += [f"  {v}" for v in self.voiceover]
        lines += ["", "CADRE:"]
        t = 0.0
        for s in self.shots:
            text = f" – „{s.caption}”" if s.caption else ""
            lines.append(f"  {t:5.1f}s  {s.role:<8} {s.asset.kind:<5} {s.asset.path.name}{text}")
            t += s.duration
        return "\n".join(lines)


# ---------- text ----------

def short_name(name: str) -> str:
    n = re.sub(r"^set\s+(de\s+)?\d+\s+(bucati|bucăți|buc\.?)\s+", "", name.strip(), flags=re.I)
    n = re.split(r",|\s[-–|]\s|\spentru\s|\scu\s", n, maxsplit=1)[0]
    return " ".join(n.split()[:5]).strip() or name[:40]


def sentences(text: str) -> list[str]:
    text = re.sub(r"(?<=[a-zăâîșț])\.(?=[A-ZĂÂÎȘȚ])", ". ", text or "")
    parts = re.split(r"(?<=[.!?])\s+|\n|•|;", text)
    return [re.sub(r"\s+:", ":", re.sub(r"\s+", " ", p)).strip(" .-–:") for p in parts if p and p.strip()]


def shorten(s: str, limit: int = 60) -> str | None:
    """Frază scurtă, bună de pus pe ecran. Frazele lungi se taie doar la virgulă (păstrăm o idee întreagă);
    dacă nu se poate, fraza e ignorată (None) decât să afișăm o propoziție ruptă."""
    if len(s) <= limit:
        return s
    head = s[:limit]
    if "," in head:
        cut = head.rsplit(",", 1)[0].strip(" ,")
        if len(cut) >= 14:
            return cut
    return None


def benefits(product: Product, limit: int = 4) -> list[str]:
    name = product.name.lower()
    seen: set[str] = set()
    scored: list[tuple[int, int, str]] = []
    for i, s in enumerate(sentences(f"{product.description}\n{product.text}")):
        if s.lower()[:20] in name:
            continue  # numele produsului repetat în descriere nu e un beneficiu
        short = shorten(s)
        if not short or len(short) < 14 or short.lower() in seen:
            continue
        seen.add(short.lower())
        score = (2 if BENEFIT_WORDS.search(short) else 0) + (1 if UNIT.search(short) else 0)
        scored.append((score, i, short))
    best = sorted(scored, key=lambda x: (-x[0], x[1]))[:limit]
    return [s[0].upper() + s[1:] for _, _, s in sorted(best, key=lambda x: x[1])]


def price_text(product: Product) -> str | None:
    if not product.price:
        return None
    try:
        value = f"{float(str(product.price).replace(',', '.')):.2f}".replace(".", ",")
    except ValueError:
        value = str(product.price)
    currency = "lei" if (product.currency or "RON").upper() in ("RON", "LEI") else product.currency
    return f"Doar {value} {currency}"


# ---------- plan ----------

def plan_ads(product: Product, assets: list[Asset], count: int) -> list[AdPlan]:
    if not assets:
        raise ValueError("Nu avem nicio poză sau clip al produsului")
    name = short_name(product.name) if product.name else "Produsul"
    found = benefits(product)
    price = price_text(product)
    return [_plan_one(i, name, found, price, assets) for i in range(count)]


def _rotate(items: list, k: int) -> list:
    return items[k % len(items):] + items[: k % len(items)] if items else []


def _plan_one(variant: int, name: str, found: list[str], price: str | None, assets: list[Asset]) -> AdPlan:
    angle, hook_tpl = HOOKS[variant % len(HOOKS)]
    hook = hook_tpl.format(name=name, benefit=found[0] if found else name)
    if hook_tpl == "{benefit}" and not found:
        angle, hook = "produsul în prim-plan", f"{name}: merită?"

    videos = _rotate([a for a in assets if a.kind == "video"], variant)
    scenes = _rotate([a for a in assets if a.kind == "image" and not a.packshot], variant)
    packshots = _rotate([a for a in assets if a.kind == "image" and a.packshot], variant)
    lively = cycle(videos + scenes + packshots)
    clean_first = cycle(packshots + scenes + videos)
    motions = cycle(_rotate(MOTIONS, variant))
    video_uses: dict[str, int] = {}

    def shot(asset: Asset, duration: float, role: str, caption: str | None) -> Shot:
        start = 0.0
        if asset.kind == "video":
            uses = video_uses.get(asset.path.name, 0)
            video_uses[asset.path.name] = uses + 1
            span = max(asset.duration - duration, 0.0)
            start = ((variant * 2.0) + uses * duration) % span if span > 0 else 0.0
        return Shot(asset=asset, duration=duration, role=role, caption=caption, motion=next(motions), clip_start=start)

    plan = AdPlan(index=variant + 1, angle=angle, hook=hook)
    plan.shots.append(shot(next(lively), HOOK_S, "hook", hook))
    for b in _rotate(found, variant):
        if b != hook:
            plan.shots.append(shot(next(lively), BENEFIT_S, "benefit", b))

    tail = [(PRICE_S, "price", price)] if price else []
    tail.append((CTA_S, "cta", "Comandă acum"))
    tail_duration = sum(d for d, _, _ in tail)
    while plan.duration + tail_duration < MIN_TOTAL:
        plan.shots.append(shot(next(lively), DETAIL_S, "detail", None))
    while plan.duration + tail_duration > MAX_TOTAL and len(plan.shots) > 1:
        plan.shots.pop()
    for duration, role, caption in tail:
        plan.shots.append(shot(next(clean_first), duration, role, caption))

    plan.voiceover = [hook, *[b for b in found if b != hook], *([price] if price else []), f"Comandă acum {name.lower()}!"]
    return plan
