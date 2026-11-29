# KlarView – backplot a editor Heidenhain Klartext

Editor NC programů v dialogu Heidenhain (Klartext) s 3D náhledem dráhy nástroje.
Zatím **webová verze** (ladění GUI) – jeden soubor `www/index.html`, funguje offline v Chrome/Edge na Windows i Androidu.
Obálky pro Windows (Electron) a Android (Capacitor) jsou připravené v historii gitu (commit `81c9b7b`) a vrátí se po doladění GUI.

## Co umí

- **Barevné zvýraznění kódu**: `FMAX` (červeně podbarvené), posuvy `F`, M‑funkce (`M30`/`M2`/`M0` zvlášť), `TOOL CALL`, `CYCL DEF/CALL`, `LBL`,
  dráhové funkce `L C CC CR CT LP CP RND CHF`, osy X/Y/Z odlišnými barvami, `S`, `R0/RL/RR`, `DR±`, Q‑parametry, komentáře `;` a struktury `*`.
- **3D náhled dráhy** (backplot): FMAX čárkovaně červeně, posuv modře, oblouky zeleně, cykly fialově, polotovar z `BLK FORM`.
  Pohledy ISO / XY / XZ / YZ, otáčení, posun, zoom (myš i dotyk – pinch).
- **Klik na dráhu → skok do kódu**: vybraný blok se zvýrazní v editoru i v náhledu a lze ho rovnou upravit.
  Pohyb kurzoru v editoru naopak zvýrazní příslušnou dráhu. Po každé úpravě se náhled sám přepočítá.
- **Simulace** (přehrávání po drahách, krokování, rychlost ¼×–10×) se synchronizací s kódem.
- **Info panel**: nástroje (S, F, délka dráhy, čas), rozsah X/Y/Z, délky posuv/FMAX, odhad času, seznam varování (klik → řádek).
- **Vzhled jako Cimco Edit**: ribbon s kartami *Soubor / Editor / NC funkce / Backplot*, světlý motiv (modrý backplot, bílé dráhy, žluté FMAX) a přepínatelný tmavý motiv,
  panel souřadnic pod náhledem (X, Y, Z, CC X/Y, R, nástroj, posuv, otáčky, dráha, celkem, řádek/blok).
- **Hledat / nahradit** (Ctrl+F, Ctrl+H): počet shod, Aa, celá slova, regulární výrazy se skupinami `$1`, nahrazení ve výběru.
- **Hromadné nahrazení** (Ctrl+Shift+H): více dvojic najednou s náhledem počtů, rozsah celý program / výběr / aktuální nástroj, jeden krok Zpět.
- **Úprava hodnot** (NC funkce): adrese X/Y/Z/F/S/PA/PR/R/Q… přičíst, vynásobit nebo nastavit hodnotu – s náhledem změn, vynechá FMAX, komentáře, BLK FORM a přírůstky IX.
- **Předchozí / další nástroj** (Alt+PgUp / Alt+PgDn, ikony vpravo nahoře), seznam nástrojů, režim *Jen nástroj* ztlumí dráhy ostatních nástrojů.
- **Přejít na** řádek nebo blok `N45` (Ctrl+G).
- **Přečíslování bloků**, hledání/nahrazení (Ctrl+F), zpět/znovu, zachování kódování (UTF‑8 / Windows‑1250) a konců řádků (CRLF).

### Podporovaný Klartext (3 osy)

| Oblast | Podpora |
|---|---|
| Pohyby | `L`, `C` + `CC`, `CR` (R±), `CT`, polární `LP`/`CP` (PA/PR, IPA – i šroubovice), `RND`, `CHF`, absolutně i `IX/IY/IZ` |
| Posuvy | `FMAX` jen v bloku (jako na řízení), `F`, `FAUTO`, `FU`, `FZ` |
| Roviny | `TOOL CALL … Z/Y/X` (kruhy v příslušné rovině) |
| Programování | `LBL`, `CALL LBL`, `CALL LBL n REP m`, podprogramy, `FN 0–13`, vzorce `Q1 = …` (SIN, COS, SQRT …), `FN 9–12` skoky, `QL`/`QR` |
| Transformace | cyklus 7 (posunutí nul. bodu), 8 (zrcadlení), 10 (rotace), 11/26 (měřítko), `TRANS DATUM` |
| Cykly | vrtací 200–209, 240, 241 (208 jako šroubovice), kapsy/čepy 251, 252, 253, 256, 257, rastry 220, 221, `PATTERN DEF` (POS/CIRC/ROW) + `CYCL CALL PAT`, `CYCL CALL POS`, `M99`, `M89`, SL cykly 20–25 (obrysy z `CYCL DEF 14` / `CONTOUR DEF`) |
| Ostatní | `M91/M92` a `M140 MB MAX` jako odjezd do bezpečné výšky, `BLK FORM` kvádr i válec |
| Zjednodušeně | `APPR/DEP` (přímka/oblouk), FK jen s plně zadanými body |
| Nepodporováno | `PLANE`/cyklus 19 (naklápění), externí `CALL PGM`, tabulky bodů a nulových bodů |

Zobrazuje se **programovaný obrys** (bez korekce rádiusu nástroje). Náhled je orientační – vždy ověřte simulací na stroji.

## Spuštění

- **Hotová aplikace**: otevřete `www/index.html` v Chrome nebo Edge (dvojklik, funguje offline).
- **Ladění GUI** (živé obnovení stránky po každé změně v `src/`):

```bash
cd CNC
npm install
npm run dev      # http://localhost:8080 – vypíše i adresu pro mobil ve stejné síti
npm test         # testy interpretu
npm run build    # → www/index.html (jeden soubor, minifikovaný)
```

Na telefonu otevřete adresu `http://<IP počítače>:8080`, kterou `npm run dev` vypíše – stránka se po uložení změny sama obnoví.

Struktura: `src/parser.js` (interpret Klartextu), `src/nctools.js` (hledání, hromadné úpravy, nástroje), `src/findpanel.js` (panel hledání), `src/viewer.js` (3D náhled), `src/klartext.js` (zvýraznění syntaxe),
`src/main.js` (aplikace), `src/index.html` + `src/style.css` (GUI), `samples/DEMO.H` (ukázkový program).

### Ovládání

| | Myš | Dotyk |
|---|---|---|
| Otáčení | levé tlačítko | jeden prst |
| Posun | pravé/prostřední tlačítko, Shift | dva prsty (nebo přepnout v Nastavení) |
| Zoom | kolečko | roztažení dvěma prsty |
| Výběr dráhy | klik | klepnutí |
| Celý program | dvojklik / F | tlačítko ⛶ |
| Simulace | mezerník | ▶ |
