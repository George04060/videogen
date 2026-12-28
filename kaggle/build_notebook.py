"""Construiește kaggle/videogen-pas3.ipynb din kaggle/pas3.py: codul există o singură dată (în pas3.py, testat local
cu --proba), iar notebook-ul doar îl împachetează în celule, cu instrucțiunile pentru Kaggle.

Rulare: python kaggle/build_notebook.py
"""

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
code = (HERE / "pas3.py").read_text(encoding="utf-8")
code = code[: code.index('if __name__ == "__main__":')].rstrip() + "\n"

INTRO = """# VideoGen – pașii 3–4: animația ghid → video realist, cu produsul real

**Înainte de Run all:**
1. În dreapta, la **Settings**: *Accelerator* → **GPU T4 x2** (sau P100) și *Internet* → **On**
   (Kaggle cere o dată verificarea contului cu numărul de telefon; e gratuit, fără card).
2. **Add Input → Upload** → alege ZIP-ul descărcat din pagina VideoGen
   („Descarcă pachetul pentru modelul video”) → *Create*. Numele datasetului nu contează.
3. **Run all.** Prima rulare descarcă modelele (~29 GB, pe serverele Kaggle, nu pe calculatorul tău) și
   durează în total aproximativ 35–45 de minute pe T4.

**Rezultatul** apare în `/kaggle/working/rezultat/` (tab-ul *Output*):
`final.mp4` (de încărcat în pagina VideoGen la „Clipuri cu produsul”), `brut.mp4`, `comparatie.mp4`, `raport.json`,
`poza-1.png` (fotografia de pornire, apare după câteva minute, înaintea clipului), plus `control-mijloc.png` și
`masca-control-mijloc.png` (ce a primit modelul video la cadrul din mijloc).

Modele: Wan 2.1 VACE 1.3B și Depth Anything V2 Small (Apache 2.0); pentru fotografie, RealVisXL V5 cu ControlNet
de adâncime SDXL (OpenRAIL++, permit folosire comercială). Codul e explicat în
[kaggle/pas3.py](https://github.com/George04060/videogen/blob/main/kaggle/pas3.py)."""

SETTINGS = """from pathlib import Path

# Setări. PASI: mai mulți = mai fin, dar mai lent. CONTROL: cât de strict urmează modelul video ghidul. 1.0 = îl
# copiază (prima rulare); 0.8 = rulările 2–5. Acum 0.7: stilul îl dă fotografia, ghidul dă doar forma și mișcarea.
# FOTOGRAFIE: True = primul cadru e întâi pictat ca fotografie (RealVisXL), iar modelul video pornește de la el.
# La a cincea rulare, fără ea, totul a ieșit desen animat. CONTROL_FOTOGRAFIE: cât de strict urmează fotografia
# forma primului cadru din ghid (mai mic = mai liber, dar poate muta caloriferul sau mâna).
# PASTREAZA_PRODUSUL: True = modelul primește produsul real ca pixeli ficși și pictează doar scena din jur.
# REFERINTA: True = îi dăm modelului video și o imagine de referință (fotografia, dacă există; altfel produsul).
# Promptul vine din pachet (prompt.json).
PASI = 25
SEED = 42
CONTROL = 0.7
FOTOGRAFIE = True
CONTROL_FOTOGRAFIE = 0.7
PASTREAZA_PRODUSUL = True
REFERINTA = True

raport = run(Path("/kaggle/input"), Path("/kaggle/working/rezultat"), steps=PASI, seed=SEED, conditioning=CONTROL,
             keep_product=PASTREAZA_PRODUSUL, reference=REFERINTA, photo=FOTOGRAFIE,
             photo_conditioning=CONTROL_FOTOGRAFIE)"""

SHOW = """from IPython.display import Image as Picture, Video, display

# fotografia de pornire, apoi: ghid | ce a generat modelul | final (produsul real pus înapoi)
if Path("/kaggle/working/rezultat/poza-1.png").exists():
    display(Picture("/kaggle/working/rezultat/poza-1.png", width=300))
Video("/kaggle/working/rezultat/comparatie.mp4", embed=True, width=900)"""


def cell(kind: str, source: str) -> dict:
    lines = source.splitlines(keepends=True)
    if kind == "markdown":
        return {"cell_type": "markdown", "metadata": {}, "source": lines}
    return {"cell_type": "code", "execution_count": None, "metadata": {}, "outputs": [], "source": lines}


notebook = {
    "nbformat": 4,
    "nbformat_minor": 5,
    "metadata": {
        "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
        "language_info": {"name": "python"},
    },
    "cells": [
        cell("markdown", INTRO),
        cell("code", "!pip install -q -U diffusers transformers accelerate ftfy imageio imageio-ffmpeg"),
        cell("code", code),
        cell("code", SETTINGS),
        cell("code", SHOW),
    ],
}
for i, c in enumerate(notebook["cells"]):
    c["id"] = f"videogen-{i}"

target = HERE / "videogen-pas3.ipynb"
target.write_text(json.dumps(notebook, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(f"scris {target}")
