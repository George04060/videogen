"""Construiește kaggle/videogen-pas3.ipynb din kaggle/pas3.py: codul există o singură dată (în pas3.py, testat local
cu --proba), iar notebook-ul doar îl împachetează în celule, cu instrucțiunile pentru Kaggle.

Rulare: python kaggle/build_notebook.py
"""

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
code = (HERE / "pas3.py").read_text(encoding="utf-8")
code = code[: code.index('if __name__ == "__main__":')].rstrip() + "\n"

INTRO = """# VideoGen – pașii 3–4: animațiile ghid → clipuri realiste, cu produsul real

Pachetul din pagina VideoGen are mai multe scene (la peria de calorifer: praful, frecarea, praful care cade,
peria arătată în mână). Notebook-ul le face pe rând: fotografia de pornire, apoi clipul realist, apoi produsul
real pus înapoi.

**Înainte de rulare:**
1. În dreapta, la **Settings**: *Accelerator* → **GPU T4 x2** (sau P100) și *Internet* → **On**
   (Kaggle cere o dată verificarea contului cu numărul de telefon; e gratuit, fără card).
2. **Add Input → Upload** → alege ZIP-ul descărcat din pagina VideoGen
   („Descarcă pachetul pentru modelul video”) → *Create*, ca dataset **Private**. Numele nu contează.
   Scoate din *Input* pachetele vechi.
3. **Save Version** (sus, dreapta) → **Save & Run All (Commit)** → *Save*. Rularea merge în fundal, poți închide
   browserul, iar rezultatele rămân salvate. (Cu *Run all* în sesiunea interactivă, fișierele se pierd când se
   închide sesiunea.) Durează aproximativ 1,5–2 ore pentru 4 scene, pe serverele Kaggle, nu pe calculatorul tău.
4. La final: **View Active Events** (jos, stânga) sau pagina notebook-ului → versiunea nouă → tab-ul **Output**.

**Rezultatul**, în `rezultat/`: `final-1-....mp4` … `final-4-....mp4` (de încărcat toate odată în pagina VideoGen,
la „Clipuri cu produsul”) și câte un folder pe scenă, cu `poza-1.png` (fotografia de pornire), `comparatie.mp4`
(ghid | generat | final), `brut.mp4`, `raport.json`. `raport-scene.json` spune ce scenă a mers și care nu.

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
# DOAR: None = toate scenele; sau o listă, de exemplu ["frecare"], ca să refaci doar una.
# Promptul vine din pachet (prompt.json).
DOAR = None
PASI = 25
SEED = 42
CONTROL = 0.7
FOTOGRAFIE = True
CONTROL_FOTOGRAFIE = 0.7
PASTREAZA_PRODUSUL = True
REFERINTA = True

raport = run(Path("/kaggle/input"), Path("/kaggle/working/rezultat"), only=DOAR, steps=PASI, seed=SEED, conditioning=CONTROL,
             keep_product=PASTREAZA_PRODUSUL, reference=REFERINTA, photo=FOTOGRAFIE,
             photo_conditioning=CONTROL_FOTOGRAFIE)"""

SHOW = """from IPython.display import Image as Picture, Video, display

# Pentru fiecare scenă: fotografia de pornire, apoi ghid | ce a generat modelul | final (produsul real pus înapoi).
for scena in sorted(p for p in Path("/kaggle/working/rezultat").iterdir() if p.is_dir()):
    print(scena.name)
    if (scena / "poza-1.png").exists():
        display(Picture(str(scena / "poza-1.png"), width=240))
    if (scena / "comparatie.mp4").exists():
        display(Video(str(scena / "comparatie.mp4"), embed=True, width=720))"""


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
