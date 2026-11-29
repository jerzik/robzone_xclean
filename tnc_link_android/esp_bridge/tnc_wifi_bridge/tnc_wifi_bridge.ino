/*
  TNC WiFi bridge – transparentní most TCP <-> RS-232 pro Heidenhain TNC
  (ESP8266 i ESP32, Arduino IDE / PlatformIO)

  Telefon s aplikací TNC Link se připojí na <IP ESP>:23 a vše, co pošle,
  jde 1:1 na RS-232 řízení a zpět. XON/XOFF (DC1/DC3) prochází transparentně,
  řeší je aplikace.

  Zapojení: ESP TX/RX -> převodník MAX3232 (3,3 V!) -> DB25/DB9 na TNC.
  ESP32: UART2 (GPIO17 TX, GPIO16 RX), volitelně RTS/CTS (GPIO18/GPIO19).
  ESP8266: UART0 (GPIO1 TX, GPIO3 RX) – při nahrávání firmware převodník odpojte.

  Nastavení UART musí odpovídat rozhraní TNC (MOD -> datové rozhraní):
  typicky 9600 Bd 7E2 (EXT/ME) nebo 115200 8N1 (LSV-2 na novějších řízeních).
*/

#if defined(ESP32)
  #include <WiFi.h>
  #define TNC_SERIAL Serial2
  #define TNC_RX_PIN 16
  #define TNC_TX_PIN 17
  // #define USE_RTS_CTS        // odkomentujte pro hardwarový handshake
  #define TNC_RTS_PIN 18
  #define TNC_CTS_PIN 19
#else
  #include <ESP8266WiFi.h>
  #define TNC_SERIAL Serial
#endif

// ---------------- konfigurace ----------------
const char* WIFI_SSID = "dilna";          // WiFi v dílně (prázdné = jen vlastní AP)
const char* WIFI_PASS = "heslo";
const char* AP_SSID   = "TNC-Bridge";     // záložní vlastní AP (IP 192.168.4.1)
const char* AP_PASS   = "tnc12345";       // min. 8 znaků
const uint16_t TCP_PORT = 23;
const uint32_t BAUD     = 9600;
#if defined(ESP32)
const uint32_t SERIAL_CFG = SERIAL_7E2;   // 7 datových bitů, sudá parita, 2 stop bity
#else
const SerialConfig SERIAL_CFG = SERIAL_7E2;
#endif
// ---------------------------------------------

WiFiServer server(TCP_PORT);
WiFiClient client;

void setup() {
  TNC_SERIAL.setRxBufferSize(1024);  // musí být před begin()
#if defined(ESP32)
  TNC_SERIAL.begin(BAUD, SERIAL_CFG, TNC_RX_PIN, TNC_TX_PIN);
  #ifdef USE_RTS_CTS
  TNC_SERIAL.setPins(TNC_RX_PIN, TNC_TX_PIN, TNC_CTS_PIN, TNC_RTS_PIN);
  TNC_SERIAL.setHwFlowCtrlMode(UART_HW_FLOWCTRL_CTS_RTS, 64);
  #endif
#else
  TNC_SERIAL.begin(BAUD, SERIAL_CFG);
#endif

  WiFi.persistent(false);
  bool sta = false;
  if (strlen(WIFI_SSID) > 0) {
    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) delay(250);
    sta = WiFi.status() == WL_CONNECTED;
  }
  if (!sta) {
    WiFi.mode(WIFI_AP);
    WiFi.softAP(AP_SSID, AP_PASS);
  }
  WiFi.setSleep(false);  // nižší latence
  server.begin();
  server.setNoDelay(true);
}

void loop() {
  // nový klient nahradí starého (telefon se může přepojit)
  if (server.hasClient()) {
    if (client && client.connected()) client.stop();
    client = server.accept();
    client.setNoDelay(true);
    while (TNC_SERIAL.available()) TNC_SERIAL.read();  // zahodit staré znaky
  }

  uint8_t buf[256];
  if (client && client.connected()) {
    // TCP -> RS-232
    int n = client.available();
    if (n > 0) {
      n = client.read(buf, min(n, (int)sizeof(buf)));
      TNC_SERIAL.write(buf, n);
    }
    // RS-232 -> TCP
    n = TNC_SERIAL.available();
    if (n > 0) {
      n = TNC_SERIAL.readBytes(buf, min(n, (int)sizeof(buf)));
      client.write(buf, n);
    }
  } else {
    // bez klienta data z řízení zahazujeme
    while (TNC_SERIAL.available()) TNC_SERIAL.read();
  }
  yield();
}
