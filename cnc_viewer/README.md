# KlarView – backplot a editor Heidenhain Klartext

Editor NC programů v dialogu Heidenhain (Klartext) s 3D náhledem dráhy nástroje – pro **Windows** i **Android**.
Funguje offline, bez instalace dalších knihoven.

![princip](assets/icon.svg)

## Co umí

- **Barevné zvýraznění kódu**: `FMAX` (červeně podbarvené), posuvy `F`, M‑funkce (`M30`/`M2`/`M0` zvlášť), `TOOL CALL`, `CYCL DEF/CALL`, `LBL`,
  dráhové funkce `L C CC CR CT LP CP RND CHF`, osy X/Y/Z odlišnými barvami, `S`, `R0/RL/RR`, `DR±`, Q‑parametry, komentáře `;` a struktury `*`.
- **3D náhled dráhy** (backplot): FMAX čárkovaně červeně, posuv modře, oblouky zeleně, cykly fialově, polotovar z `BLK FORM`.
  Pohledy ISO / XY / XZ / YZ, otáčení, posun, zoom (myš i dotyk – pinch).
- **Klik na dráhu → skok do kódu**: vybraný blok se zvýrazní v editoru i v náhledu a lze ho rovnou upravit.
  Pohyb kurzoru v editoru naopak zvýrazní příslušnou dráhu. Po každé úpravě se náhled sám přepočítá.
- **Simulace** (přehrávání po drahách, krokování, rychlost ¼×–10×) se synchronizací s kódem.
- **Info panel**: nástroje (S, F, délka dráhy, čas), rozsah X/Y/Z, délky posuv/FMAX, odhad času, seznam varování (klik → řádek).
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

## Instalace

Hotové soubory sestavuje GitHub Actions (workflow **KlarView build**) – v běhu workflow dole v sekci *Artifacts*:

- **Windows**: `KlarView-windows` → `KlarView-1.0.0-portable.exe` (spustí se bez instalace) nebo `KlarView Setup 1.0.0.exe`
  (instalátor, přiřadí příponu `.h` – dvojklik na program otevře KlarView). Windows SmartScreen může upozornit na nepodepsanou aplikaci → *Další informace → Přesto spustit*.
- **Android**: `KlarView-android` → `KlarView-android.apk`. V telefonu povolte instalaci z neznámých zdrojů.
  Ukládání jde do *Dokumenty/KlarView/*, tlačítkem **Sdílet** pošlete program na Disk, e‑mail, USB…
- **Bez instalace**: `www/index.html` stačí otevřít v Chrome/Edge (funguje offline).

Release se vytvoří po pushnutí tagu `klarview-v1.0.0` (označen jako *pre‑release*, aby nekolidoval s HACS vydáními integrace).

## Vývoj

```bash
cd cnc_viewer
npm install
npm test            # testy interpretu
npm run build       # → www/index.html (jeden soubor)
npm start           # desktop (Electron)
npm run dist:win    # Windows .exe (na Windows)
npx cap add android && node scripts/patch-android.mjs
npm run android:apk # Android APK (potřeba Android SDK + JDK 21)
```

Struktura: `src/parser.js` (interpret Klartextu), `src/viewer.js` (3D náhled), `src/klartext.js` (zvýraznění syntaxe),
`src/main.js` (aplikace), `electron/` (Windows), `capacitor.config.json` (Android), `samples/DEMO.H` (ukázka).

### Ovládání

| | Myš | Dotyk |
|---|---|---|
| Otáčení | levé tlačítko | jeden prst |
| Posun | pravé/prostřední tlačítko, Shift | dva prsty (nebo přepnout v Nastavení) |
| Zoom | kolečko | roztažení dvěma prsty |
| Výběr dráhy | klik | klepnutí |
| Celý program | dvojklik / F | tlačítko ⛶ |
| Simulace | mezerník | ▶ |
