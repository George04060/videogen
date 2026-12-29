# VideoGen: propunere de arhitectură

*Draft 2, 22.12.2026.*

## 1. Problema

Intră un link de produs și un număr N. Ies N reclame verticale 9:16, de 30–50 s, cu script, voce și subtitrări,
gata de urcat pe Meta și TikTok. Fără intervenție umană, sub 1 $ pe clip, doar cu modele open-source rulate de noi.

Cerința grea e **fidelitatea produsului**. Orice model video generativ redesenează produsul la fiecare cadru, deci
în timp forma, eticheta și proporțiile alunecă. Clientul a ales intenționat peria de calorifer: obiect lung și
flexibil, care interacționează fizic cu mediul. Acolo eșuează vizibil toate modelele generative.

## 2. Principiul de design

> **Pixelii produsului nu sunt niciodată inventați. Vin din pozele reale de pe pagină sau sunt deformați geometric
> din ele. AI-ul generativ produce doar ce e în jurul produsului: decor, lumină, mâini, mișcare de cameră.**

Din principiul ăsta rezultă trei decizii:

1. **Reclama e un montaj de cadre scurte (2–5 s), nu un video generat dintr-o bucată.** Fiecare cadru are un tip,
   iar fiecare tip are un risc de fidelitate cunoscut (secțiunea 4).
2. **Fiecare cadru generativ trece printr-o poartă automată de calitate.** Dacă pică, se regenerează. Dacă pică
   din nou, e înlocuit de un cadru sigur. Pipeline-ul poate produce o reclamă completă și fără niciun cadru
   generativ: varianta „sigură” e mai puțin spectaculoasă, dar nu e niciodată slop.
3. **Regia ocolește fizica pe care modelele n-o stăpânesc.** Pentru perie nu arătăm 5 secunde continue cu peria
   trecând prin calorifer. Arătăm problema (calorifer prăfuit, cadru generat fără produs, deci fără risc de
   fidelitate), produsul (cadru real), un gest scurt de introducere și rezultatul (praful jos, calorifer curat).
   Montajul publicitar clasic face oricum asta, iar tăieturile ascund exact momentele pe care AI-ul le strică.

## 3. Pipeline

```
 link + N
   │
   ▼
[1] Extragere pagină ── Playwright → JSON-LD Product / OpenGraph / Shopify .json / fallback DOM
   │                    → titlu, preț, descriere, beneficii, recenzii, toate imaginile
   ▼
[2] Înțelegere produs ─ VLM open-source pe imagini + text:
   │                    categorie, cum se folosește, dimensiune, ce imagini sunt packshot curat
   │                    vs. lifestyle vs. detaliu; rigid / flexibil; „interacțiune grea” da/nu
   ▼
[3] Asset-uri produs ── decupare fundal (BiRefNet) pe packshot-uri, deduplicare, upscale unde trebuie
   │                    → „biblioteca de referință” a produsului (folosită și de QC)
   ▼
[4] Strategie ×N ────── LLM: N unghiuri distincte de marketing (problemă-soluție, demo, „3 motive”,
   │                    înainte/după, obiecție-răspuns, UGC-style), câte un hook pentru fiecare
   ▼
[5] Script + storyboard ─ LLM → JSON strict: replici voce + listă de cadre {tip, durată, descriere,
   │                    asset-uri, text pe ecran}; validat de schemă, durată țintă 30–50 s
   ▼
[6] Generare cadre ──── pe worker GPU (detalii în secțiunea 4)
   │                    ↺ poarta de calitate pe fiecare cadru generativ (secțiunea 5)
   ▼
[7] Audio ───────────── TTS → voce; aliniere la nivel de cuvânt (Whisper) → subtitrări;
   │                    muzică de fundal cu ducking sub voce
   ▼
[8] Montaj ──────────── timeline JSON → FFmpeg: 1080×1920, 30 fps, H.264, loudness normalizat,
   │                    subtitrări animate în safe zone TikTok/Meta, CTA final
   ▼
 output/clip_k.mp4 + script.txt + subtitrare.srt + thumbnail + text reclamă (primary text, headline)
```

Pașii 1–5 și 7–8 rulează pe CPU, pe un VPS ieftin. Doar pasul 6 (și opțional TTS-ul) au nevoie de GPU.

## 4. Tipuri de cadre

| Tip | Ce e | Cum se face | Fidelitate produs | Risc slop |
|---|---|---|---|---|
| **A. Packshot hero** | produsul pe un fundal potrivit, cu mișcare de cameră | decupaj real + fundal generat (imagine) + relighting + parallax 2.5D din hartă de adâncime | 100% (pixeli reali) | zero |
| **B. Detaliu** | close-up pe material sau funcție | Ken Burns pe pozele de detaliu de pe pagină | 100% | zero |
| **C. Problemă / context** | caloriferul prăfuit, bucătăria murdară etc. | imagine generată → image-to-video, **fără produs în cadru** | n/a | mic (decorul poate fi imperfect, produsul nu e afectat) |
| **D. Produs în scenă** | produsul așezat în mediu, cameră lentă | compoziție (decupaj real în scenă generată, umbre, relighting) → I2V cu mișcare mică → **re-proiectarea produsului**: urmărim produsul cu SAM2 și lipim decupajul real, deformat geometric, peste fiecare cadru | ~100% pentru obiecte rigide și rotații mici | mediu |
| **E. Produs în mână / în uz** | gestul de folosire (peria intră în calorifer) | I2V cu primul (și ultimul) cadru fixat din compoziția reală, 2–3 s, poartă strictă de calitate | variabilă | **mare**: maxim 1–2 pe reclamă, cu fallback obligatoriu la A/D |
| **F. Text / ofertă / CTA** | beneficii, preț, „comandă acum” | grafică deterministă (tipografie animată) peste cadre A/B | 100% | zero |

Storyboard-ul generat în pasul 5 primește un buget de risc: de exemplu cel mult 25% din durată în cadre E, iar
restul din tipuri sigure. Pentru produse marcate „interacțiune grea” la pasul 2 (peria), regia preferă
înainte/după în locul demo-ului continuu.

**Model video:** **Wan 2.2** (Apache 2.0, fără prag de venit). LTX-2.x e alternativa mai rapidă, dar licența ei
cere licență plătită peste 10 M$ venit anual. Clientul a cerut explicit să nu depindă de o firmă, deci Apache 2.0
e alegerea mai sigură. Modelul stă în spatele unei interfețe `VideoBackend`, deci se poate schimba.

## 5. Poarta de calitate (anti-slop)

Aici e diferențiatorul. Fiecare cadru generativ e verificat automat înainte să intre în montaj:

| Verificare | Metodă | Prinde |
|---|---|---|
| Identitate produs | segmentare (GroundingDINO + SAM2) la fiecare k cadre; similaritate DINOv2 față de biblioteca de referință | produs înlocuit, culoare sau formă schimbată |
| Stabilitate formă | variația raportului de aspect și a ariei măștii după compensarea mișcării | „topire”, alungire, morphing |
| Etichetă | OCR pe produs; comparare cu textul din cadrul 0 sau din poza reală | litere care se strică |
| Mâini | detecție de landmark-uri (MediaPipe); număr de degete și plauzibilitatea pozei | degete ciudate |
| Coerență temporală | flicker și diferențe bruște între cadre | pâlpâire, sărituri |
| Fizică și plauzibilitate | VLM open-source ca judecător pe 4–6 cadre, cu checklist fix („obiectul trece prin alt obiect?”, „se schimbă numărul de elemente?”) | peria prin calorifer, „7000 de grile” |

Regula: pică → încă 2 încercări cu alt seed → apoi fallback la un cadru sigur de același rol narativ. Fiecare
decizie se loghează, de unde rezultă automat statistica „unde dă greș”, pe categorii de produs.

## 6. N clipuri diferite, nu N copii

Pasul 4 generează unghiurile împreună, cu o constrângere de diversitate: hook diferit, structură diferită, voce
diferită, alt tip de deschidere (problemă / rezultat / întrebare), alte fundaluri. Pentru N mare, unghiurile se
reiau cu alt hook și alt prim cadru, adică variantele de A/B testing pe care le vrea oricum Ads Manager.

## 7. Cost estimat pe clip (40 s)

| Componentă | Estimare |
|---|---|
| GPU, cadre generative (~4 × 3–5 s Wan 2.2 5B, cu reîncercări) | ~20–35 min RTX 4090 sau L40S |
| GPU, imagini fundal, relighting, decupaj, adâncime, QC | ~3–5 min |
| GPU la ~0,4–0,8 $/h (Vast.ai / RunPod, preț de piață, de verificat la implementare) | **~0,15–0,50 $** |
| LLM (strategie + script + text reclamă) | ~0,01–0,03 $ (API) sau inclus în GPU (open-weights) |
| TTS, montaj, stocare | ~0,01 $ |
| **Total** | **~0,20–0,55 $ / clip**, sub plafonul de 1 $ chiar în cazul cu reîncercări |

Cifrele de timp GPU vin din benchmark-uri publice pentru Wan 2.2 (~4 min / 5 s la 480p pe 4090, neoptimizat).
Le măsurăm pe produsele reale în prima săptămână. Dacă ies mai mari, avem trei pârghii: model distilat sau mai
puține step-uri, rezoluție de generare mai mică urmată de upscale, mai puține cadre E.

## 8. Infrastructură și „linkul”

- **UI**: o singură pagină, fără conturi: câmp link, N, limbă, buton. Arată progresul pe pași și listează clipurile
  gata (preview + download + script). Accesul se face printr-un link cu token secret, ca să nu poată consuma
  oricine GPU pe banii clientului.
- **API + orchestrare**: FastAPI + coadă de job-uri (SQLite / Redis) pe un VPS CPU. Pașii sunt idempotenți și cu
  cache pe disc, deci un job căzut se reia de unde a rămas.
- **GPU**: worker serverless (RunPod Serverless sau echivalent), cu imagine Docker proprie și scale-to-zero, ca
  să nu plătim GPU când nu se generează nimic. Pipeline-ul de modele e scris direct în Python (diffusers / repo-urile
  oficiale), nu în grafuri ComfyUI, ca să putem explica fiecare linie.
- **Stocare**: S3-compatibil (R2 / Backblaze) pentru asset-uri și clipuri.
- **Cod**: GitHub public, cu README care explică arhitectura, deciziile și limitele.

## 8b. Demo-ul: totul în browser, publicat pe GitHub Pages

Pentru demo am trei constrângeri: cost 0, fără conturi noi la servicii de cloud și fără un calculator de-al
nostru pornit ca server. Singura variantă care le respectă pe toate e ca **aplicația să ruleze integral în
browserul celui care o folosește**. GitHub Pages servește gratuit doar fișierele statice (HTML, JS, fontul);
toată munca se face pe calculatorul utilizatorului.

| Pas | În browser, cu ce |
|---|---|
| Citirea produsului | butonul „Fă reclamă” (bookmarklet) de pe pagina magazinului. Trimite produsul în pagina VideoGen prin `postMessage`. Browserul nu are voie să citească direct paginile altor site-uri (CORS), deci un link lipit nu poate fi citit; în plus, butonul merge și pe magazinele cu anti-bot |
| Poze și clipuri încărcate | citite local (`createImageBitmap`; clipurile decodate cu WebCodecs prin Mediabunny) |
| Planul reclamelor | `web/lib/storyboard.js`, aceleași reguli ca în varianta server |
| Montajul MP4 | `<canvas>` 1080×1920 + WebCodecs: H.264 și AAC, prin Mediabunny (MPL-2.0). Encoderul hardware e încercat întâi; dacă pică, se folosește cel software |
| Mișcarea, pașii 1–2 | produsul decupat din poză și animat de cod (secțiunea 8d), plus pachetul pentru modelul video |
| Vocea (amânată) | nu e prioritatea clientului acum; în browser ar merge Supertonic 3 (ONNX Runtime Web, știe română) |

**Ce câștigăm:**
- cost zero la orice volum;
- nicio dependență de un furnizor;
- pozele clientului nu pleacă de pe calculatorul lui.

**Ce pierdem:**
- linkul lipit direct (îl înlocuiește butonul);
- funcționează complet doar în Chrome și Edge pe desktop (Firefox nu codează AAC);
- modelele mari nu încap: scenariul scris de LLM și cadrele generate rămân pentru varianta cu GPU.

Varianta server (`app/`, Python + FFmpeg) rămâne în repo. Ea e drumul spre producție: un GPU închiriat pentru
voce, LLM și cadre generative, cu costul estimat în secțiunea 7.

## 8c. Extragerea paginii: site-uri cu protecție anti-bot

Testat pe 21.12.2026: pagina periei de pe e-jumbo.ro răspunde **403 Access Denied (Akamai)** la cereri automate
de pe server. Mulți retaileri mari fac la fel. Nu ocolim protecția. Extractorul are trei niveluri:

1. **Fetch normal pe server**, cu parsare JSON-LD / OpenGraph / Shopify `.json` / DOM. Merge pe majoritatea
   magazinelor mici și medii (Shopify, WooCommerce).
2. **Bookmarklet „Fă reclamă”** (implementat: [bookmarklet/](../bookmarklet/README.md)): utilizatorul e deja pe pagina produsului, în browserul lui, și apasă
   butonul. Scriptul citește datele și pozele direct din pagina deschisă. Deocamdată le salvează
   într-un fișier JSON; când există aplicația, le va trimite direct (fereastra aplicației + `postMessage`, ca să nu
   depindă de politica CSP a magazinului). Nu există nicio
   cerere automată spre site, iar pentru utilizator rămâne „un click pe pagina produsului”.
3. **Fallback manual**: încarcă pozele + lipește descrierea.

## 8d. Mișcarea: ghid programat, apoi model video

Partea grea e produsul arătat în acțiune. Ideea e aceeași ca la randarea 3D + video-to-video, dar pornind
direct de la poza reală: **mișcarea o decide codul, iar modelul video doar o face realistă.**

| Pas | Ce face | Unde rulează | Stare |
|---|---|---|---|
| 1. Decupare | produsul scos din poza pe fundal uniform; se alege automat poza fără text sau cote în jur; produsul lung e culcat pe axa lui, cu capătul de lucru (partea groasă) în față | browser (`web/lib/cutout.js`) | gata |
| 2. Animație ghid | produsul real e mișcat pe o traiectorie; un obiect flexibil e tăiat în felii și așezat pe o curbă de lungime constantă (se îndoaie, dar nu se lungește). Scena e o schiță (calorifer, studio); la calorifer, schița include și o mână care apucă mânerul. Ieșire: ghid + mască cadru cu cadru, 720×1280, 81 de cadre la 16 fps. În mască, alb = produsul care se vede (fără bucata acoperită de degete); gri = bucată de produs lăsată modelului (nefolosit acum, păstrat cu plasă de siguranță) | browser (`web/lib/motion.js`) | gata; e folosit și direct în reclame, drept cadru „în acțiune” sigur |
| 3a. Fotografia de pornire | primul cadru e pictat ca fotografie de un model de imagini (RealVisXL V5, SDXL antrenat pe fotografii, OpenRAIL++), cu ControlNet de adâncime pe forma primului cadru din ghid; produsul rămâne cel din poză (zonă nepictată), apoi e pus înapoi peste rezultat | GPU (`kaggle/pas3.py`) | rulat o dată, la a șasea rulare: merge |
| 3b. Realism | Wan VACE, video-to-video. Primul cadru e fotografia de la 3a, păstrată întreagă, și ea e și imaginea de referință; în celelalte cadre, pe zona produsului primește pixelii reali din ghid, ca zonă fixă (mască neagră), iar în rest adâncimea fiecărui cadru din ghid (Depth Anything V2 Small), ca zonă de generat, cu control 0.7. Demo: Wan 2.1 VACE 1.3B (încape pe T4-ul gratuit din Kaggle); producție: Wan 2.2, aceeași licență Apache 2.0 | GPU (`kaggle/pas3.py`) | rulat de șase ori pe Kaggle (vezi mai jos) |
| 4. Fidelitate | produsul real (pixelii din ghid) e pus înapoi peste fiecare cadru generat, exact unde spune masca; se măsoară cât a deviat modelul pe zona produsului (culoare, contururi) ca dovadă | CPU (`kaggle/pas3.py`) | scris și verificat (`--proba`) |

De ce produsul e pus înapoi, în loc să sperăm că modelul îl păstrează: știm exact, pe fiecare cadru, unde e
produsul și cum arată, pentru că noi l-am mișcat. Modelul generează doar ce e în jur. Mâna e desenată în ghid
peste mâner, deci bucata acoperită de degete lipsește din mască și degetele generate rămân deasupra produsului.
Dacă o scenă lasă totuși o bucată de produs modelului (zona gri), ea e pusă înapoi din poza reală ori de câte ori
modelul n-a desenat acolo piele. Verificarea vizuală rămâne în `comparatie.mp4`.

**Prima rulare pe Kaggle** (T4 gratuit, peria de calorifer, tot cadrul generat după adâncime, control 1.0): scena
a ieșit mult mai realistă decât schița (lumină moale, plintă, parchet), cu forma caloriferului și mișcarea periei
respectate. Dar modelul a reinventat produsul: perii dintre elemente au devenit o baghetă de lemn, iar mânerul, o
lingură. Pasul 4 a pus peria reală înapoi, deci exact problema „produsul se schimbă” e rezolvată de pas 4. A rămas
o dungă subțire de lemn pe lângă perie, unde bagheta inventată era mai lată decât produsul, și nu a apărut nicio
mână, pentru că la control 1.0 modelul doar copiază ghidul. De aici a doua variantă: produsul e dat modelului ca
pixeli ficși, ca să picteze doar în jurul lui, iar controlul coboară la 0.7, ca să aibă loc mâna.

**A doua rulare** (produsul fix, control 0.7): peria a rămas cea reală chiar și în generare, iar dunga a dispărut.
A apărut o mână naturală care ține mânerul. În schimb, caloriferul a devenit un gard de scânduri, pe un fundal
alb, iar mânerul ieșea din cadru, deci mâna se vedea pe jumătate. În final, mânerul real acoperea degetele.
**A treia variantă:** scenă descrisă precis în prompt, cu lucrurile de evitat (gard, scânduri, exterior), control
0.8, peria mai jos în cadru și capătul mânerului lăsat modelului (zona gri din mască).

**A treia rulare:** caloriferul a ieșit realist (nipluri, perete, plintă, parchet), iar mâna, stabilă pe tot
clipul. Dar modelul a pus în mână un al doilea „cap de perie” și n-a apucat mânerul real. **A patra variantă:**
fără imaginea de referință a produsului și cu mâna descrisă fără „peri negri” („ține doar capătul subțire de lemn,
nimic altceva în mână”), plus a doua perie, mătura și obiectul în mână la lucrurile de evitat.

**A patra rulare:** fără obiect inventat și cu un perete cald, dar fără mână deloc; capătul mânerului lăsat
liber a devenit un căpăcel portocaliu, iar mânerul real, subțire, a ieșit decolorat (strângerea conturului cu un
pixel îl mânca). **A cincea variantă:** mâna e desenată în ghid (pumn peste mâner, antebrațul spre colțul din
dreapta-sus), ca modelul să primească forma ei prin adâncime; poza de referință revine; piesele subțiri nu mai sunt
strânse la contur; zona gri are plasa de siguranță de mai sus.

**A cincea rulare:** mâna apare în toate cadrele și strânge mânerul, produsul e identic cu poza și nu apare niciun
obiect inventat. Dar totul arată a desen animat: perete plat, calorifer ca o ilustrație vectorială, mână de
personaj animat. Modelul video mic copiază stilul a ce primește, iar ghidul e un desen cu forme perfecte și culori
plate; cu cât îl controlăm mai strict (mâna desenată), cu atât rezultatul seamănă mai mult cu desenul.
**A șasea variantă:** înaintea modelului video, un model de imagini pictează primul cadru ca fotografie (pasul 3a),
pe forma din ghid și în jurul produsului real. Modelul video pornește de la fotografie (prim cadru păstrat și
imagine de referință), iar ghidul îi dă doar forma și mișcarea (control 0.7). În ghid, peria e deja băgată între
elemente din primul cadru, ca mâna să se vadă în fotografie. Dacă mâna tot nu se ține realist în mișcare,
varianta de rezervă e fotografia animată doar prin cameră și adâncime (parallax), plus praf și lumină.

**A șasea rulare:** primul rezultat care arată a filmare. Mână reală (piele, verighetă) care strânge mânerul pe tot
clipul, cameră reală (perete tencuit, calorifer de fontă cu robinet, plintă, parchet), produsul identic cu poza.
Rămân finisaje: antebrațul își pierde treptat textura din fotografie spre final, praful nu apare, iar 480p mărit e
puțin moale.

**Prima reclamă cu clipul realist** a arătat a „AI slop”, din cauza montajului, nu a clipului: poze de catalog pe
fundal estompat, 5 s de filmare reluate de trei ori, fraze din descriere în etichete. De aici, **patru scene pe
produs** (la perie: praful dintre elemente, fără produs; frecarea; praful care cade pe parchet; peria arătată în
mână, îndoindu-se), toate în același pachet și făcute pe GPU într-o singură rulare, și **montajul din clipuri**:
când există cel puțin două clipuri realiste, reclama e făcută doar din ele, tăiate la 2–2,6 s, pe tot ecranul, cu
texte de cel mult 6 cuvinte, albe cu contur, peste filmare (ca textele puse direct în TikTok). Problema deschide
reclama; pozele de catalog rămân doar pentru cadrul final. Ghidul desenat rămâne plasa de siguranță pentru
produsele fără clipuri.

Scena e aleasă deocamdată cu reguli (cuvinte din nume și forma produsului): peria lungă merge la calorifer, orice
produs primește și prezentarea în studio. În producție, un VLM alege scena, iar biblioteca de scene crește pe
categorii de produs.

Pagina oferă la final **pachetul pentru modelul video** (ZIP): ghid, mască, primul cadru, produsul decupat,
prompt. Notebook-ul de la pasul 3 pornește exact de la acest pachet.

## 9. Alternative evaluate și respinse (material pentru vocal)

| Variantă | De ce nu |
|---|---|
| Text-to-video pur sau I2V pe tot clipul | exact problema clientului: produsul se deformează, fizica e greșită, regenerare manuală |
| API-uri video plătite (Kling, Veo, Seedance, MiniMax) | interzise explicit; dependență de preț și de politica unei firme |
| Doar motion graphics din poze (tipurile A, B, F) | 100% fidel și ieftin, dar arată a slideshow; pierde realismul pe care îl vrea brandul. **Îl păstrăm ca plasă de siguranță**, nu ca produs |
| 3D-proxy pentru fiecare produs (cum fac ei) | cel mai controlabil, dar image-to-3D din 3–6 poze de magazin e imprecis pe etichete și dimensiuni, iar animația per tip de interacțiune nu se automatizează în 2 săptămâni pentru „orice produs”. E direcția pentru luna 2 (secțiunea 11) |
| Clipuri stock sau de pe TikTok | interzise; în plus, probleme de drepturi |
| LTX-2 ca model principal | bun și rapid, dar licența are prag de venit; Wan 2.2 e Apache 2.0 |
| XTTS-v2 pentru voce | licență non-comercială |
| ComfyUI ca motor | rapid de prototipat, dar grafurile JSON sunt greu de versionat, testat și explicat linie cu linie |
| Decupare cu AI direct în browser (BiRefNet_lite, MIT, prin Transformers.js) | încercat în decembrie 2026: pe WebGPU pică la rulare (eroare de shader în ONNX Runtime, și pe o placă Intel reală), iar pe procesor rămâne fără memorie la 1024 px. Variantele mai mici au 220–470 MB. RMBG are licență necomercială. În browser rămâne decuparea clasică (fundal uniform); decuparea cu AI trece pe GPU, la pasul 3 |

## 10. Unde va da greș (onest)

- **Interacțiuni fizice complexe** (peria în calorifer, turnat lichide, pliat textile): cadrele E vor pica des
  poarta de calitate. Rezultatul e o reclamă corectă, dar cu mai puțin „demo în acțiune”.
- **Produse transparente, reflectorizante sau foarte subțiri**: decupajul și re-proiectarea au erori.
- **Rotații mari ale produsului**: avem pixeli doar pentru unghiurile pozate pe pagină; partea din spate nu există.
- **Pagini cu anti-bot puternic** (e-jumbo.ro confirmat, Amazon, marketplace-uri mari): fetch-ul de pe server
  e blocat. Soluția e bookmarklet-ul sau upload-ul (secțiunea 8c).
- **Pagini cu poze slabe** (lifestyle, fără packshot curat): fidelitatea depinde direct de input.
- **Voce în română**: puține modele open-source au și română de calitate, și licență comercială. FireRedTTS3
  (Apache-2.0) a ieșit primul într-un test orb, dar cu un singur ascultător. Validăm noi pe texte de reclamă
  (secțiunea 8b).
- **Poarta de calitate are fals-pozitive și fals-negative**: VLM-ul-judecător nu e infailibil. Măsurăm pe un set
  de test etichetat manual o singură dată, nu per clip.

## 11. Cu încă o lună

1. **Ramura 3D-proxy pentru categoriile grele**: image-to-3D (TRELLIS, MIT), câteva șabloane de animație pe
   categorie (ține și apasă, introdu în, aplică pe suprafață, toarnă), randare de adâncime și contururi, apoi
   video-to-video controlat (Wan VACE / control) pentru realism. E aceeași idee ca platforma lor, dar automatizată
   pe categorii, nu manual.
2. **LoRA pe produs** antrenat automat din pozele paginii, pentru cadrele E: produsul e generat de model, dar
   „învățat”.
3. **Calibrarea porții de calitate** pe un set etichetat de ~500 de cadre: praguri ajustate, judecător fine-tunat.
4. **Bucla cu Ads Manager**: performanța (CTR, hook rate, CPA) pe unghi, hook și tip de cadru → strategia din
   pasul 4 învață ce funcționează.

## 12. Întrebări deschise pentru client

1. **Limba reclamelor**: română pentru demo (decis); confirmăm dacă vor și engleză.
2. **Muzica**: generată open-source, bibliotecă licențiată proprie sau fără muzică?
3. **Reclama cu peria** la care se referă vocalul: o poate trimite, ca reper de calitate?
4. **Ce site-uri** vor folosi în practică (Shopify, WooCommerce, eMAG, Amazon)? Prioritizează extractorul.

## 13. Plan de implementare (estimativ)

| Etapă | Conținut | Rezultat |
|---|---|---|
| 1 | extractor pagină + înțelegere produs + decupaj; strategie + script (pașii 1–5) | JSON de storyboard bun pe 10 produse diverse |
| 2 | montaj FFmpeg + TTS + subtitrări cu cadre A/B/F | **clip complet „sigur”** end-to-end, fără GPU video |
| 3 | worker GPU: cadre C și D + re-proiectare | realism adăugat, fidelitate păstrată |
| 4 | cadre E + poarta de calitate + fallback | demo „în acțiune” controlat |
| 5 | UI + deploy (VPS + GPU serverless) + README + test pe perie și pe 10 produse aleatoare | link + GitHub + material pentru vocal |

Etapa 2 e prima livrabilă reală: din acel moment sistemul produce reclame complete. Fiecare etapă după ea le face
mai bune fără să le poată strica, pentru că fallback-ul există mereu.
