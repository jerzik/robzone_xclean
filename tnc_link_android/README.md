# TNC Link – Android náhrada TNCremo pro RS-232 (WiFi přes ESP nebo USB kabel)

Android aplikace pro přenos NC programů mezi telefonem a řízením **Heidenhain TNC**.
Připojuje se na zadanou **IP adresu ESP** (WiFi ↔ RS-232 most / „virtuální sériový port“),
**USB kabelem** (převodník USB → RS-232 zapojený do telefonu přes OTG redukci USB-C),
případně přímo na ethernetové rozhraní řízení.

```
 Telefon (TNC Link) ──WiFi/TCP──▶ ESP8266/ESP32 ──UART──▶ MAX3232 ──RS-232──▶ TNC
                     IP:23                              (V.24 / DB25 / DB9)

 Telefon (TNC Link) ──USB-C OTG──▶ převodník USB→RS-232 ────────RS-232──▶ TNC
                                   (FTDI, PL2303, CP210x, CH340, CDC-ACM)
```

## USB kabel

* V profilu stroje zvolte **Připojení: USB kabel** a nastavte rychlost, datové bity, paritu a stop
  bity **stejně jako na TNC** (typicky EXT/ME `9600 7E2`, LSV-2 `115200 8N1`).
* Podporované čipy: FTDI (FT232R …), Prolific PL2303, Silicon Labs CP210x, QinHeng CH340/CH341
  a obecná CDC-ACM zařízení (knihovna [usb-serial-for-android](https://github.com/mik3y/usb-serial-for-android)).
* Při prvním připojení se Android zeptá na povolení přístupu k zařízení. Po zasunutí převodníku
  systém rovnou nabídne otevření TNC Link.
* Hardwarový handshake RTS/CTS (nebo DTR/DSR) jde zapnout, pokud ho čip převodníku umí
  (FTDI, CP210x, novější PL2303). U 3drátového kabelu nechte „žádný“ a v textovém režimu XON/XOFF.
* USB převodník funguje s režimy **Text** i **LSV-2 sériově** (LSV-2 Ethernet jen přes WiFi).
* Telefon musí podporovat USB OTG (USB host) – naprostá většina telefonů s USB-C ano.

## Režimy

| Režim | Kdy použít | Nastavení TNC | Funkce |
|---|---|---|---|
| **Text (EXT / ME / FE)** | RS-232 přes ESP nebo USB kabel, všechna řízení | rozhraní `EXT1`/`EXT2` (nebo ME/FE), stejný baud/formát jako ESP | Odeslat program do TNC, přijmout program z TNC |
| **LSV-2 sériově** | RS-232 přes ESP nebo USB kabel, správa souborů jako TNCremo | rozhraní `LSV-2` | Výpis adresářů, stažení, nahrání, mazání, nový adresář |
| **LSV-2 Ethernet** | TNC s RJ45 (iTNC 530, TNC 320/620/640, TNC7) | síť, port 19000 | Totéž jako výše, přímo přes síť |

### Text (EXT/ME) – doporučený režim pro RS-232

* **Odeslání do TNC:** na TNC ve správě souborů spusťte načtení z externího zařízení,
  v aplikaci klepněte na soubor → *Odeslat do TNC*. Aplikace čeká na `DC1` (XON) z řízení,
  pošle program (konce řádků CR LF), respektuje `DC3`/`DC1` (XON/XOFF) a na konci pošle `ETX`.
* **Příjem z TNC:** v aplikaci *Přijmout z TNC*, na TNC spusťte výstup programu.
  Aplikace pošle `DC1`, odpovídá na `NUL` handshake (ME emulace) a ukládá až do `ETX`
  (nebo po nastavené době nečinnosti). Název souboru se odvodí z `0 BEGIN PGM xxx MM` → `xxx.H`,
  resp. `%xxx G71` → `xxx.I`.
* Vše je nastavitelné u profilu stroje: čekání na DC1, XON/XOFF, ETX, konce řádků,
  prodleva mezi řádky (pro řízení bez handshaku), timeouty.

### LSV-2

* Ethernetová varianta (rámec `[délka uint32][příkaz 4 znaky][data]`) a sada příkazů
  (`A_LG`, `R_VR`, `R_PR`, `C_CC`, `R_DI`, `C_DC`, `R_DR`, `R_FI`, `R_FL`, `C_FL`, `S_FL`,
  `T_FD`, `C_FD`, `C_DM`, `C_DD` …) odpovídají otevřené implementaci
  [pyLSV2](https://github.com/drunsinn/pyLSV2).
* **Sériová varianta ověřena na TNC 426/430M** (odposlech TNCremo, 30. 11. 2026): linka `115200 8N1`
  bez handshake, rámování DIN 66019 (`ENQ` → `DLE 0`, `DLE STX … DLE ETX BCC` → `DLE 1`, `EOT`,
  zdvojování `DLE`). **BCC = XOR datových bajtů bez DLE, nakonec XOR `ETX`** (výchozí režim
  „XOR data + ETX“). Např. `R_DR<SOH>` → `0x19`, `T_OK` → `0x0C`.
* Vstup do složky jako TNCremo: `C_DC` + holé jméno + `NUL` (bez `TNC:\`), zpět `C_DC ..`.
  Na TNC 4xx / iTNC 530 má adresář atribut `0x40` (na TNC 6xx je to „chráněno“), složky nemají
  příponu. Ťuknutí na položku bez přípony zkusí `C_DC` – když řízení vrátí `T_OK`, je to složka.

## Ovládání

* **Stroje** – profily (název, WiFi IP/port nebo USB kabel s parametry linky, protokol, parametry
  přenosu) a přehled připojených USB převodníků. Výchozí `192.168.4.1:23`.
* **Soubory** – nahoře složka v telefonu (vyberete systémovým dialogem, např. `Download/NC`),
  dole řízení. Klepnutím na soubor: odeslat / náhled / smazat.
  **Hromadně:** podržením položky se zapne výběr, ťuknutím přidáte další (ikona „vybrat vše“),
  pak „Do telefonu“ / „Do TNC“. Adresář z TNC se stáhne celý i s podadresáři do stejnojmenné
  složky v telefonu (i ikonou stažení u adresáře).
* **Log** – monitor provozu (ASCII se jmény řídicích znaků nebo HEX) a terminál pro ruční
  odeslání (`\r`, `\n`, `\x11`, `<DC1>`, `<ETX>` …). Hodí se pro oživení ESP a kabelu.

Aplikace váže socket na WiFi síť – funguje i když je telefon připojený na AP ESP bez internetu
(Android by jinak posílal data přes mobilní data). Během spojení nezhasíná displej.

## ESP most

Funguje s libovolným transparentním mostem TCP ↔ UART (ESP-Link, ser2net, USR-WIFI232 …).
V `esp_bridge/tnc_wifi_bridge/` je jednoduchý firmware pro ESP8266/ESP32 (Arduino):
WiFi klient s fallbackem na vlastní AP `TNC-Bridge`, TCP port 23, UART dle `BAUD`/`SERIAL_CFG`,
na ESP32 volitelně RTS/CTS. **Mezi ESP (3,3 V) a TNC (±12 V) vždy převodník MAX3232.**

Typická nastavení UART: `9600 7E2` (EXT/ME na starších TNC), `115200 8N1` (LSV-2).
Baud rate a formát na ESP se musí shodovat s nastavením rozhraní na TNC.

## Sestavení

```bash
cd tnc_link_android
./gradlew assembleRelease          # APK: app/build/outputs/apk/release/app-release.apk
./gradlew testDebugUnitTest        # testy protokolů proti emulovanému TNC
```

Vyžaduje JDK 17+ a Android SDK (platforma 35). Release build je pro jednoduchost podepsán
debug klíčem – pro trvalou instalaci a aktualizace si vytvořte vlastní keystore.
Hotové APK je v `release/`.

Android 8.0+ (minSdk 26).
