# Pașii 3–4 pe Kaggle (GPU gratuit)

Din pagina VideoGen descarci **pachetul pentru modelul video** (ZIP). Are câte un folder pe scenă (la peria de
calorifer: `1-praf`, `2-frecare`, `3-rezultat`, `4-flexibil`). Notebook-ul face din fiecare un clip realist în
care produsul rămâne cel real; montajul din pagină le taie apoi scurt, ca pe TikTok.

| Pas | Ce face | Model |
|---|---|---|
| 3a. Fotografia | primul cadru e pictat ca fotografie în jurul produsului real, pe forma din ghid; modelul video pornește de la ea | RealVisXL V5 + ControlNet de adâncime SDXL (OpenRAIL++, permit folosire comercială) |
| 3b. Realism | modelul video primește produsul real ca zonă fixă și adâncimea fiecărui cadru din ghid în rest; pictează doar scena din jurul produsului, respectând forma și mișcarea | Depth Anything V2 Small + Wan 2.1 VACE 1.3B (ambele Apache 2.0); primul cadru = fotografia, păstrată |
| 4. Fidelitate | peste fiecare cadru generat se pune înapoi produsul real (pixelii din poză), exact unde spune masca; se măsoară cât a deviat modelul pe produs | fără model |

De ce 1.3B și nu Wan 2.2: GPU-ul gratuit din Kaggle e un T4 cu 16 GB, fără bf16. Wan 2.2 (14B) cere o placă mai
mare; codul rămâne același, se schimbă doar modelul.

## Cum rulezi

1. Cont gratuit pe kaggle.com. Pentru GPU și internet, Kaggle cere o dată verificarea cu numărul de telefon.
   Nu cere card și nu are nimic de plată: GPU-ul gratuit are o limită de ore pe săptămână, iar după ea se oprește.
2. **Create → Notebook → File → Import Notebook** și alegi [videogen-pas3.ipynb](videogen-pas3.ipynb).
3. **Settings:** *Accelerator* = GPU T4 x2 (sau P100), *Internet* = On.
4. **Add Input → Upload**: ZIP-ul descărcat din pagina VideoGen.
5. **Save Version → Save & Run All (Commit)**, nu *Run all*: rularea merge în fundal, poți închide browserul, iar
   rezultatele rămân salvate în versiune. Într-o sesiune interactivă, fișierele se pierd când se închide sesiunea
   (așa s-a pierdut `final.mp4` la a șasea rulare). Durează aproximativ 1,5–2 ore pentru 4 scene, plus descărcarea
   modelelor (~29 GB), totul pe serverele Kaggle, nu pe calculatorul tău.
6. Rezultatul e în tab-ul *Output* al versiunii: `rezultat/final-1-....mp4` … `final-4-....mp4`. Le încarci pe
   toate odată în pagina VideoGen la „Clipuri cu produsul”; montajul le folosește în ordinea numelor.
   `rezultat/raport-scene.json` spune ce scenă a mers; o scenă care eșuează nu le oprește pe celelalte.

## Setări (celula de dinaintea ultimei)

- `FOTOGRAFIE` (implicit True): primul cadru e întâi pictat ca fotografie, iar modelul video pornește de la el.
  Fără ea (rulările 1–5), modelul video copiază stilul ghidului desenat: la a cincea, totul a ieșit desen animat.
  Fotografia se salvează separat (`rezultat/<scenă>/poza-1.png`), ca s-o poți judeca înaintea clipului.
- `CONTROL_FOTOGRAFIE` (implicit 0.7): cât de strict urmează fotografia forma primului cadru din ghid. Mai mic =
  mai liber, dar caloriferul sau mâna se pot muta față de mișcarea din ghid.
- `CONTROL` (implicit 0.7): cât de strict urmează modelul video ghidul. 1.0 copiază ghidul și nu adaugă nimic; 0.8
  a fost valoarea rulărilor 2–5. Cu fotografia, stilul vine din ea, iar ghidul dă doar forma și mișcarea.
- `PASTREAZA_PRODUSUL` (implicit True): produsul real e dat modelului ca pixeli ficși. Cu False, modelul generează
  tot cadrul; la prima rulare a transformat astfel perii dintre elemente într-o baghetă de lemn.
- `REFERINTA` (implicit True): dacă modelul video primește și o imagine de referință: fotografia, când există;
  altfel, poza produsului decupat. La a treia rulare, cu mâna cerută doar prin text, poza produsului l-a făcut
  pe model să deseneze „ceva cu peri negri” în mână; la a patra, fără nicio imagine, mâna n-a mai apărut.
- `DOAR` (implicit None = toate): o listă de cuvinte, ex. `["frecare"]`, ca să refaci doar scenele respective.
- `PASI`, `SEED`: finețea și varianta generării.

## Fișiere

- `pas3.py`: tot codul. Local, fără GPU, `python kaggle/pas3.py pachet.zip --proba` verifică restul lanțului
  (citirea pachetului, compoziția, raportul), cu o „generare” falsă în locul modelului.
- `build_notebook.py`: construiește notebook-ul din `pas3.py` (`python kaggle/build_notebook.py`).
- `videogen-pas3.ipynb`: notebook-ul pentru Kaggle.
