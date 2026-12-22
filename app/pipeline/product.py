"""Modelul de date comun: produsul și materialele vizuale (poze, clipuri)."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from pathlib import Path


@dataclass
class Product:
    name: str = ""
    brand: str | None = None
    price: str | None = None
    currency: str | None = None
    description: str = ""
    text: str = ""
    breadcrumbs: list[str] = field(default_factory=list)
    url: str | None = None

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class Asset:
    kind: str  # "image" sau "video"
    path: Path
    width: int
    height: int
    source: str  # "page", "upload", "bookmarklet"
    duration: float = 0.0  # doar pentru video
    packshot: bool = False  # poză pe fundal alb/uniform (bună pentru preț și CTA)

    def to_dict(self) -> dict:
        d = asdict(self)
        d["path"] = self.path.name
        return d
