# Jurnalul proiectului: etapele, pe rând

Ce am încercat, ce a mers, ce am lăsat deoparte și de ce. Ținut la zi pe parcurs, ca material pentru explicația
către client (și pentru nota vocală: „de ce soluția asta, ce am încercat și am renunțat, unde dă greș”).
Detaliile tehnice sunt în [arhitectura.md](arhitectura.md).

---

## Etapa 1: brief-ul și principiul (21.12.2026)

**Cerința:** link de produs → câte clipuri vrei → reclame verticale 9:16 de 30–50 s, gata de urcat pe Meta și
TikTok, fără editare manuală. Produsul trebuie să arate exact ca în realitate, pentru orice produs, sub 1 $ pe
clip, fără generatoare video plătite și fără clipuri stock.

**Decizia de bază:** pixelii produsului nu sunt generați de AI. Vin din pozele reale ale produsului și doar sunt
mutați, scalați, animați. AI-ul are voie doar în jurul produsului (scena, lumina, mâna).

**De ce:** orice model video care „desenează” produsul îl schimbă puțin (forme, texte, degete). Dacă produsul nu
trece prin model, problema dispare din construcție, nu din noroc.

## Etapa 2: citirea paginii de produs (21.12.2026)

**Încercat:** descărcarea automată a paginii periei de pe un magazin mare.
**Rezultat:** magazinul blochează cererile automate (protecție anti-bot). Mulți retaileri mari fac la fel.
**Soluția:** un buton „Fă reclamă” (bookmarklet) pe care îl apeși pe pagina produsului, în browserul tău. Citește
numele, prețul, descrierea și pozele din pagina deja deschisă. Nu ocolim nicio protecție și merge pe orice
magazin. Plus varianta fără buton: încarci tu poze sau clipuri.

## Etapa 3: primul montaj, pe server (21.12.2026)

**Făcut:** un lanț Python + FFmpeg care face reclama din poze: mișcare de cameră, texte, preț, îndemn la
cumpărare, mai multe variante diferite din același produs.
**Problema:** un server înseamnă fie un calculator de-al nostru pornit tot timpul, fie un cont plătit în cloud.
Pentru demo voiam cost 0 și fără conturi. Varianta server rămâne în repo ca drum spre producție.

## Etapa 4: totul în browser, publicat gratuit (22.12.2026)

**Făcut:** aceeași logică rescrisă să ruleze integral în browserul celui care folosește pagina (Chrome, Edge).
Montajul video se face pe calculatorul utilizatorului, iar pagina e găzduită gratuit pe GitHub Pages.
**Câștig:** cost zero la orice volum, niciun furnizor, pozele nu pleacă de pe calculatorul clientului.
**Pierdere:** nu poți lipi direct un link (browserul nu are voie să citească alt site; de asta există butonul), iar
modelele AI mari nu încap în browser.
**Rezultat:** link public, testat cap-coadă: din pagina unui produs ies reclame MP4 1080×1920 de ~33 s.

## Etapa 5: prioritatea devine mișcarea (22.12.2026)

Clientul: vocea nu e o problemă acum (există servicii bune), **partea grea e mișcarea**, adică produsul arătat în
acțiune, generat cu modele AI open-source. Vocea a fost amânată, tot efortul a mers pe mișcare.

**Ideea:** la fel ca randarea 3D + video-to-video folosită de client, dar pornind direct de la poza reală:
**mișcarea o decide codul, iar modelul video doar o face realistă.** Patru pași:
1. decupăm produsul din poză;
2. îl animăm prin cod (de exemplu, peria intră între elementele caloriferului, freacă, se îndoaie);
3. un model video open-source transformă animația-schiță într-o scenă realistă;
4. punem produsul real înapoi peste fiecare cadru generat.

## Etapa 6: decuparea produsului (22.12.2026)

**Încercat:** decupare cu AI direct în browser (un model open-source de eliminare a fundalului).
**Rezultat:** pe placa video integrată pică la rulare, pe procesor rămâne fără memorie; variantele care ar merge au
sute de MB, iar cea mai bună are licență necomercială. **Renunțat** în browser.
**Soluția:** decupare clasică pe fundal uniform (pozele de magazin sunt aproape mereu pe alb), cu alegerea automată
a pozei curate (fără texte sau cote în jur). Decuparea cu AI se mută pe GPU, în varianta de producție.

## Etapa 7: animația ghid (22.12.2026)

**Făcut:** produsul real e mișcat prin cod pe o traiectorie. Un obiect flexibil, cum e peria, e tăiat în felii
și așezat pe o curbă, deci se îndoaie fără să se lungească.
**Probleme rezolvate pe drum:** prima formulă de îndoire lungea peria cu până la 15%, rescrisă; între felii apăreau
dungi fine, rezolvat prin suprapunere.
**Rezultat:** din pagină ies un ghid video (720×1280, 5 s) și masca produsului, cadru cu cadru, împachetate ca
intrare pentru modelul video. Animația ghid intră și direct în reclame, drept cadru „în acțiune” sigur.

## Etapa 8: modelul video, pe GPU gratuit (22.12.2026)

**Constrângere:** fără GPU pe calculatorul nostru, fără plată, fără risc de factură.
**Soluția:** Kaggle, care oferă gratuit câteva ore de GPU pe săptămână (o placă T4), fără card; la limită se
oprește, nu facturează. Modelul: **Wan 2.1 VACE 1.3B** (open-source, Apache 2.0), varianta care încape pe T4.
Pentru producție, același cod cu **Wan 2.2** pe o placă mai mare.
**Cum lucrează:** din ghid se calculează adâncimea fiecărui cadru (Depth Anything V2, open-source); modelul
generează o scenă realistă care respectă forma și mișcarea din ghid. Apoi produsul real e pus înapoi și se
măsoară cât l-ar fi schimbat modelul, ca dovadă.

## Etapa 9: prima rulare reală (23.12.2026)

**Setări:** tot cadrul generat de model după adâncime, urmând strict ghidul.

**Ce a mers:**
- scena a ieșit mult mai realistă decât schița (lumină moale, plintă, parchet);
- forma caloriferului și mișcarea periei au fost respectate;
- produsul final e peria reală, cu perii, spirala și mânerul din poză.

**Ce n-a mers:**
- **modelul a reinventat produsul:** perii dintre elemente au devenit o baghetă de lemn, iar mânerul, o lingură.
  E exact problema de care se plânge clientul la generatoarele video. Pasul 4 a corectat-o, pentru că produsul
  real e pus înapoi;
- a rămas o dungă subțire de lemn pe lângă perie, acolo unde bagheta inventată era mai lată decât peria;
- nu a apărut nicio mână: urmând strict ghidul, modelul doar l-a copiat.

**Concluzie:** dovada că „produsul nu trece prin model” e necesar, nu opțional. Fără pasul 4, clipul ar fi arătat
un alt produs.

## Etapa 10: a doua rulare, cu produsul fix (23.12.2026)

**Schimbat:**
- modelul primește produsul real ca zonă pe care nu are voie să o modifice și pictează doar scena din jurul lui,
  deci nu mai are unde inventa o baghetă;
- modelul e lăsat mai liber față de ghid (0.7 în loc de 1.0), ca să aibă loc să adauge mâna care ține peria.

**Ce a mers:**
- **produsul a rămas el însuși chiar și în ce a generat modelul:** peria are perii ei, fără baghetă de lemn, iar
  dunga de pe margine a dispărut;
- **a apărut o mână care ține peria de mâner**, cu o poziție naturală și degete corecte, pe aproape tot clipul.
  E prima oară când modelul adaugă ceva ce nu era în ghid.

**Ce n-a mers:**
- **caloriferul a devenit un gard alb** (scânduri plate cu vârf rotunjit, șipci orizontale), iar fundalul s-a
  albit (fără perete și parchet). Lăsat mai liber, modelul a interpretat schița caloriferului altfel;
- mânerul iese des din cadru pe sus, deci mâna se vede pe jumătate;
- în final, mânerul real e pus peste degetele generate: se vede că mâna e „în spatele” mânerului, nu îl apucă.
  E limita cunoscută a pasului 4.

**Concluzie:** produsul fix rezolvă fidelitatea și la generare, nu doar după. Gradul de libertate al modelului e
un compromis: mai liber înseamnă mână, dar și scenă reinterpretată.

## Etapa 11: a treia rulare, mâna care apucă mânerul (28.12.2026)

**Schimbat, pe baza rulării a doua:**
- **caloriferul:** scena e descrisă mai precis („calorifer din fontă pe perete, deasupra parchetului, într-o
  cameră”), iar modelului i se spune explicit ce să evite: gard, scânduri, exterior, fundal alb gol. Libertatea
  față de ghid urcă la 0.8, la mijloc între „copiază schița” (1.0) și „gard” (0.7);
- **încadrarea:** peria e mai scurtă în cadru și caloriferul mai jos, ca mânerul să nu mai iasă din imagine și mâna
  să încapă întreagă;
- **degetele:** capătul mânerului, unde îl apucă mâna (cam 12% din lungimea periei), e lăsat modelului, care
  desenează acolo mâna în jurul mânerului. Restul periei rămâne 100% din poza reală. Zona aceea ar fi oricum
  acoperită de mână în realitate.

**Ce a mers:**
- **caloriferul e acum un calorifer adevărat:** elemente rotunjite cu nipluri metalice între ele, perete, plintă,
  parchet, umbră pe perete. Cea mai realistă scenă de până acum;
- peria rămâne cea reală pe toată lungimea fixată, iar mânerul nu mai iese din cadru;
- mâna apare din primele cadre și rămâne stabilă până la final, fără să pâlpâie.

**Ce n-a mers:**
- **modelul a pus în mână un al doilea obiect:** un smoc de peri negri, ca un cap de perie. Mâna ține obiectul
  inventat, iar capătul mânerului real stă lângă ea, neapucat. Probabil a combinat promptul („mâna ține o perie cu
  peri negri”) cu imaginea de referință a produsului, pe care i-o dăm separat, și a mai desenat produsul o dată;
- peretele a ieșit gri, puțin mohorât (efectul secundar al lui „fără fundal alb gol”).

**Concluzie:** scena e rezolvată. Rămâne mâna: zona pe care o lăsăm liberă modelului e exact locul unde inventează.

## Etapa 12: a patra rulare, fără imaginea de referință (28.12.2026)

**Schimbat:** modelul nu mai primește poza produsului, iar mâna e descrisă fără „peri negri” („ține doar capătul
subțire de lemn, nimic altceva în mână”).

**Ce a mers:**
- nu mai apare niciun obiect inventat în mână;
- peretele e acum cald, deschis la culoare, iar caloriferul rămâne realist. Cea mai frumoasă scenă de până acum.

**Ce n-a mers:**
- **mâna a dispărut cu totul:** peria se mișcă singură. Fără poza de referință, doar textul nu a fost de ajuns ca
  modelul mic (1.3B) să deseneze o mână;
- **capătul mânerului, lăsat liber modelului, a devenit un căpăcel portocaliu**, ca la un creion. Fără mână care
  să-l acopere, produsul se vede schimbat exact în zona pe care i-am dat-o modelului;
- **mânerul real, subțire, a ieșit decolorat** în clipul final: marginea măștii e strânsă cu un pixel, ca să nu
  rămână contur din schiță, iar la o piesă atât de subțire strângerea mănâncă aproape tot mânerul.

**Concluzie:** promptul singur nu controlează mâna. Orice zonă de produs lăsată liberă modelului e o zonă în care
produsul se poate schimba, deci trebuie o plasă de siguranță. Mâna trebuie dată modelului ca formă, la fel ca
pe calorifer.

## Etapa 13: a cincea rulare, mâna desenată în ghid (28.12.2026)

**Schimbat, pe baza rulărilor 2–4:**
- **mâna e desenată de noi în ghid,** ca o schiță: un pumn care strânge mânerul, cu degetele peste el și antebrațul
  spre colțul din dreapta-sus. Modelul primește forma mâinii prin harta de adâncime, la fel ca forma caloriferului,
  și trebuie doar s-o facă realistă. E aceeași idee ca la randarea 3D a clientului: noi decidem forma, modelul o
  îmbracă;
- bucata de mâner acoperită de degete e ascunsă chiar în ghid, deci nu mai lăsăm modelului nicio parte din produs;
- **poza de referință a produsului revine** (fără ea, la rularea a patra, mâna n-a apărut);
- **mânerul decolorat, reparat:** piesele subțiri nu mai sunt strânse la contur;
- **plasă de siguranță:** dacă o scenă lasă totuși modelului o bucată de produs și el nu desenează acolo o mână,
  bucata e pusă înapoi din poza reală. Un căpăcel inventat, ca la rularea a patra, n-ar mai ajunge în clip.

**Ce a mers:**
- mâna apare în toate cadrele, strânge mânerul și urcă și coboară odată cu peria;
- produsul e identic cu poza reală în fiecare cadru, iar mânerul nu mai e decolorat;
- nu apare niciun obiect inventat.

**Ce n-a mers:**
- **totul arată ca un desen animat:** perete plat, calorifer gri-albăstrui ca o ilustrație vectorială, mână ca de
  personaj animat. Nu seamănă deloc cu o filmare reală.

**De ce:** modelul copiază stilul ghidului pe care i-l dăm. Ghidul e un desen cu forme geometrice perfecte și culori
plate, iar modelul mic (1.3B) doar îl „netezește”: mișcarea și forma le respectă, dar aspectul de fotografie nu-l
inventează singur. Cu cât îi dăm mai mult control (mâna desenată), cu atât rezultatul seamănă mai mult cu desenul.

**Concluzie:** compoziția și mișcarea sunt rezolvate; problema rămasă e aspectul. Ca să pară filmat, modelul trebuie
să pornească de la o imagine care deja arată ca o fotografie, nu de la un desen.

## Etapa 14: a șasea rulare, întâi o fotografie, apoi mișcarea (28–29.12.2026)

**Schimbat, pe baza rulării a cincea:**
- **primul cadru e pictat ca fotografie** de un model de imagini open-source (RealVisXL V5, făcut pe fotografii
  reale; licența permite folosire comercială). Desenul nostru îi dă doar așezarea: unde e caloriferul, unde e
  mâna. Pixelii produsului nu sunt atinși, rămân cei din poză;
- **modelul video pornește de la această fotografie**, nu de la desen: primul cadru e chiar fotografia, iar el
  trebuie s-o continue în mișcare. Ghidul desenat îi spune doar forma și mișcarea, cu un control mai slab
  (0.7 în loc de 0.8);
- **peria e deja între elemente din primul cadru,** ca mâna să se vadă în fotografie de la început;
- **fotografia se salvează separat** (`poza-1.png`), ca să se poată judeca înaintea clipului.

**Ce nu s-a schimbat:** produsul tot nu e generat de AI, ci pus înapoi din poza reală în fiecare cadru. Totul
rulează tot pe GPU-ul gratuit din Kaggle, cu cost 0.

**Varianta de rezervă,** dacă mâna tot nu se ține realist în mișcare: fotografia animată doar prin mișcare de
cameră și adâncime, plus praf și lumină. Arată mereu realist, chiar dacă e mai puțin spectaculos.

**Ce a mers, primul rezultat care arată a filmare:**
- **mâna e reală:** piele cu pori și fire de păr, verighetă, încheietură; strânge mânerul în pumn în toate cadrele
  și urcă și coboară odată cu peria;
- **scena e o cameră reală:** perete tencuit, calorifer de fontă cu robinet și țeavă, plintă, parchet, lumină
  naturală. Nimic din aspectul de desen animat de la a cincea rulare;
- **produsul e identic cu poza** în fiecare cadru, iar mânerul de lemn se vede între pumn și peri;
- nu apare niciun obiect inventat.

**Ce n-a mers încă:**
- **antebrațul își pierde detaliile spre final:** în primele cadre are textura din fotografie, apoi devine tot mai
  neted și mai închis la culoare. Modelul mic „uită” treptat fotografia de pornire;
- **praful care cade lipsește;**
- clipul e generat la 480×848 și mărit, deci e puțin moale la detalii.

**Concluzie:** direcția e confirmată. Fotografia de pornire rezolvă aspectul, iar ghidul programat rezolvă forma,
mișcarea și produsul. Ce rămâne sunt finisaje, nu probleme de principiu.

## Etapa 15: prima reclamă cu clipul realist (29.12.2026)

**Făcut:** clipul de la a șasea rulare, încărcat în pagină la „Clipuri cu produsul”, împreună cu pozele perii.
Pagina a montat singură o reclamă verticală de 32,5 s, cu texte, voce, preț și „Comandă acum”; clipul realist o
deschide și revine la mijloc.

**Corectat pe drum:** reclama punea lângă clipul realist și animația desenată (ghidul), iar amestecul de filmare
cu desen arăta prost. Acum, când există un clip realist, ghidul desenat nu mai intră în reclamă; rămâne doar plasa
de siguranță pentru produsele fără clip.

**De făcut:** previzualizarea e făcută din panoul din dreapta al comparației (jumătate din rezoluție); varianta
finală se face din `final.mp4`, descărcat de pe Kaggle.

**Verdict: arată a „AI slop”.** Clipul realist a fost bun, dar reclama din jurul lui nu. De ce:
- **montajul e un slideshow:** pozele de magazin, orizontale, puse pe un fundal estompat și mișcate lent, de trei
  ori aceeași; așa arată reclamele făcute automat, nu cele filmate;
- **doar 5 s de mișcare reală într-o reclamă de 32 s,** reluate de trei ori;
- **primul cadru taie mâna:** încadrarea pentru text lasă în cadru doar antebrațul, care, mărit de trei ori,
  arată ca un băț de lemn. Exact secunda care trebuie să oprească scroll-ul e cea mai artificială;
- **textele sunt fraze copiate din descriere,** în etichete generice;
- **fără voce și fără muzică** (vocea e amânată, la cererea clientului), deci reclama e mută;
- clipul a fost luat din comparație, la jumătate din rezoluție: sesiunea Kaggle s-a închis, iar fișierele dintr-o
  sesiune interactivă se pierd. Data viitoare: **Save Version**, ca rezultatele să rămână.

**Concluzie:** acum problema nu mai e modelul video, ci montajul. O reclamă care nu pare făcută de AI are nevoie de
mai multe cadre filmate diferite (problema, folosirea, rezultatul), tăiate scurt, pe tot ecranul, cu texte puține,
în stilul TikTok, nu de poze de catalog.

## Etapa 16: patru scene și montaj în stil TikTok (29.12.2026, în curs)

**Schimbat, pe baza verdictului de la etapa 15:**
- **patru scene pentru același produs,** desenate de cod și trimise la GPU într-un singur pachet, în ordinea unei
  reclame filmate:
  1. **problema:** prim-plan cu praful și scamele dintre elementele caloriferului (fără produs);
  2. **folosirea:** peria intră și freacă (scena de la rularea a șasea);
  3. **rezultatul:** prim-plan jos, praful cade de sub calorifer și se strânge pe parchet;
  4. **produsul arătat:** mâna ține peria de mâner și o leagănă, iar peria se îndoaie (se vede cât e de flexibilă).

  Toate patru descriu aceeași cameră (perete cald, calorifer de fontă, parchet deschis, mână de bărbat), ca să
  pară din aceeași filmare;
- **montajul nou,** când există clipuri realiste: doar filmare, pe tot ecranul, tăiată la 2–2,6 s; reclama începe
  cu problema („Uite cât praf se ascunde în calorifer”); texte de cel mult 6 cuvinte, albe cu contur negru, peste
  filmare, care apar cu un mic „pop”, ca în TikTok; prețul peste filmare; pozele de catalog doar la final, la
  „Comandă acum”;
- **pe Kaggle,** notebook-ul face toate scenele pe rând (1,5–2 ore) și se pornește cu **Save Version**, ca
  rezultatele să nu se mai piardă. O scenă care eșuează nu le oprește pe celelalte.

**Rezultat:** urmează.

