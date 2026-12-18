
#include "secrets.h"
#include "certs.h"

#include <ESP8266WiFi.h>
#include <ESP8266HTTPClient.h>
#include <WiFiClientSecureBearSSL.h>
#include <SoftwareSerial.h>
#include <TinyGPSPlus.h>
#include <time.h>

// GPS TX -> D6 (GPIO12)
SoftwareSerial gpsSerial(12, 14);
TinyGPSPlus gps;

BearSSL::X509List trustAnchors(ROOT_CA);

BearSSL::WiFiClientSecure client;
HTTPClient http;

String sessionId;

// Konfiguration
const unsigned long SEND_INTERVAL = 2000;
const unsigned long WIFI_TIMEOUT = 10000;
const unsigned long WIFI_RETRY_INTERVAL = 10000;
const int MAX_MOBILE_ATTEMPTS = 3;
const time_t MIN_VALID_TIME = 1700000000;

// WiFi state machine
enum class ConnectionState {
  DISCONNECTED,
  CONNECTING_MOBILE,
  CONNECTING_HOME,
  CONNECTED
};

ConnectionState wifiState = ConnectionState::DISCONNECTED;

unsigned long wifiAttemptStarted = 0;
unsigned long lastWifiFailure = 0;
unsigned long lastSend = 0;

int mobileAttempts = 0;
bool wifiRetryPending = false;

struct GPSPosition {
  float latitude;
  float longitude;
  float speed;
  float altitude;
  float hdop;
  float course;
  uint64_t recordedAt;
  uint8_t satellites;
};
const size_t BUFFER_SIZE = 200;

GPSPosition positionBuffer[BUFFER_SIZE];

size_t bufferHead = 0;
size_t bufferTail = 0;
size_t bufferCount = 0;
const size_t BATCH_SIZE = 15;

unsigned long droppedPositions = 0;

void addPosition(const GPSPosition& position) {
  positionBuffer[bufferHead] = position;

  bufferHead = (bufferHead + 1) % BUFFER_SIZE;

  if (bufferCount == BUFFER_SIZE) {
    bufferTail = (bufferTail + 1) % BUFFER_SIZE;

    droppedPositions++;
  } else {
    bufferCount++;
  }
}

// Generera ett unikt sessions-ID
String generateSessionId() {
  char id[33];

  snprintf(
    id,
    sizeof(id),
    "%08lx%08lx%08lx%08lx",
    (unsigned long)ESP.random(),
    (unsigned long)ESP.random(),
    (unsigned long)ESP.random(),
    (unsigned long)ESP.random());

  return String(id);
}

void printBufferStatus() {
  static unsigned long lastPrint = 0;

  if (millis() - lastPrint < 5000) {
    return;
  }

  lastPrint = millis();

  Serial.printf(
    "Buffer: %u/%u | Dropped: %lu | Heap: %u\n",
    (unsigned int)bufferCount,
    (unsigned int)BUFFER_SIZE,
    droppedPositions,
    ESP.getFreeHeap());
}

uint64_t getGpsTimestamp() {
  struct tm timeInfo = {};

  timeInfo.tm_year = gps.date.year() - 1900;
  timeInfo.tm_mon = gps.date.month() - 1;
  timeInfo.tm_mday = gps.date.day();
  timeInfo.tm_hour = gps.time.hour();
  timeInfo.tm_min = gps.time.minute();
  timeInfo.tm_sec = gps.time.second();

  time_t seconds = mktime(&timeInfo);

  return static_cast<uint64_t>(seconds) * 1000
         + gps.time.centisecond() * 10;
}

void collectPosition() {
  static uint32_t lastGpsTime = 0;
  static bool hasLastGpsTime = false;

  if (!gps.location.isValid() || gps.location.age() > 1000 || !gps.time.isValid() || gps.time.age() > 1000 || !gps.date.isValid() || gps.date.year() < 2020) {
    return;
  }

  uint32_t gpsTime = gps.time.value();

  if (hasLastGpsTime && gpsTime == lastGpsTime) {
    return;
  }

  lastGpsTime = gpsTime;
  hasLastGpsTime = true;

  GPSPosition position;

  position.latitude = gps.location.lat();
  position.longitude = gps.location.lng();

  position.speed = gps.speed.isValid()
                     ? gps.speed.kmph()
                     : NAN;

  position.altitude = gps.altitude.isValid()
                        ? gps.altitude.meters()
                        : NAN;

  position.hdop = gps.hdop.isValid()
                    ? gps.hdop.hdop()
                    : NAN;

  position.course = gps.course.isValid()
                      ? gps.course.deg()
                      : NAN;

  position.satellites = gps.satellites.isValid()
                          ? gps.satellites.value()
                          : 255;

  position.recordedAt = getGpsTimestamp();

  addPosition(position);
}
// Las inkommande GPS-data
void readGPS() {
  while (gpsSerial.available()) {
    if (gps.encode(gpsSerial.read())) {
      if (gps.location.isUpdated()) {
        collectPosition();

        gps.location.lat();
        gps.location.lng();
      }
    }
  }
}

// Starta ett WiFi-forsok utan blockerande vantan
void startWiFiConnection(
  const char* ssid,
  const char* password) {
  Serial.print("Ansluter till: ");
  Serial.println(ssid);

  WiFi.disconnect();
  WiFi.begin(ssid, password);

  wifiAttemptStarted = millis();
}

// Logga anslutningsinformation
void printWiFiInfo() {
  Serial.print("Natverk: ");
  Serial.println(WiFi.SSID());

  Serial.print("IP-adress: ");
  Serial.println(WiFi.localIP());

  Serial.print("Signalstyrka: ");
  Serial.print(WiFi.RSSI());
  Serial.println(" dBm");
}

// Hantera WiFi-anslutningen
void handleWiFi() {
  unsigned long now = millis();

  switch (wifiState) {

    case ConnectionState::DISCONNECTED:

      if (wifiRetryPending && now - lastWifiFailure < WIFI_RETRY_INTERVAL) {
        break;
      }

      wifiRetryPending = false;
      mobileAttempts = 1;

      Serial.printf(
        "Mobilforsok %d av %d\n",
        mobileAttempts,
        MAX_MOBILE_ATTEMPTS);

      startWiFiConnection(
        MOBILE_WIFI_SSID,
        MOBILE_WIFI_PASSWORD);

      wifiState = ConnectionState::CONNECTING_MOBILE;
      break;

    case ConnectionState::CONNECTING_MOBILE:

      if (WiFi.status() == WL_CONNECTED && WiFi.SSID() == MOBILE_WIFI_SSID) {

        wifiState = ConnectionState::CONNECTED;

        Serial.println("Mobil ansluten!");
        printWiFiInfo();

      } else if (now - wifiAttemptStarted >= WIFI_TIMEOUT) {

        if (mobileAttempts < MAX_MOBILE_ATTEMPTS) {
          mobileAttempts++;

          Serial.printf(
            "Mobilforsok %d av %d\n",
            mobileAttempts,
            MAX_MOBILE_ATTEMPTS);

          startWiFiConnection(
            MOBILE_WIFI_SSID,
            MOBILE_WIFI_PASSWORD);

        } else {

          Serial.println("Byter till hemnatverk");

          startWiFiConnection(
            WIFI_SSID,
            WIFI_PASSWORD);

          wifiState = ConnectionState::CONNECTING_HOME;
        }
      }

      break;

    case ConnectionState::CONNECTING_HOME:

      if (WiFi.status() == WL_CONNECTED && WiFi.SSID() == WIFI_SSID) {

        wifiState = ConnectionState::CONNECTED;

        Serial.println("Hemnatverk anslutet!");
        printWiFiInfo();

      } else if (now - wifiAttemptStarted >= WIFI_TIMEOUT) {

        WiFi.disconnect();

        lastWifiFailure = millis();
        wifiRetryPending = true;
        wifiState = ConnectionState::DISCONNECTED;

        Serial.println("Inget WiFi tillgangligt");
      }

      break;

    case ConnectionState::CONNECTED:

      if (WiFi.status() != WL_CONNECTED) {
        Serial.println("WiFi-anslutning forlorad");

        http.end();
        client.stop();

        wifiState = ConnectionState::DISCONNECTED;
      }

      break;
  }
}

// Skapa JSON-batch fran ringbuffer
String createBatchJson(size_t count) {
  String json;
  json.reserve(128 + count * 160);

  json = "{\"sessionId\":\"";
  json += sessionId;
  json += "\",\"positions\":[";

  for (size_t i = 0; i < count; i++) {
    size_t index = (bufferTail + i) % BUFFER_SIZE;

    const GPSPosition& position = positionBuffer[index];

    if (i > 0) {
      json += ",";
    }

    json += "{\"latitude\":";
    json += String(position.latitude, 6);

    json += ",\"longitude\":";
    json += String(position.longitude, 6);

    json += ",\"recordedAt\":";
    json += String(position.recordedAt);

    if (!isnan(position.speed)) {
      json += ",\"speed\":";
      json += String(position.speed, 2);
    }

    if (!isnan(position.altitude)) {
      json += ",\"altitude\":";
      json += String(position.altitude, 2);
    }

    if (position.satellites != 255) {
      json += ",\"satellites\":";
      json += String(position.satellites);
    }
    if (isfinite(position.hdop) && position.hdop > 0) {
      json += ",\"hdop\":";
      json += String(position.hdop, 2);
    }

    if (isfinite(position.course) && position.course >= 0 && position.course < 360) {
      json += ",\"course\":";
      json += String(position.course, 2);
    }

    json += "}";
  }

  json += "]}";

  return json;
}

void removePositions(size_t count) {
  if (count > bufferCount) {
    count = bufferCount;
  }

  bufferTail = (bufferTail + count) % BUFFER_SIZE;
  bufferCount -= count;
}

// Skicka GPS-batch till Cloudflare
void sendBufferedPositions() {
  if (bufferCount == 0) {
    return;
  }

  size_t count = bufferCount < BATCH_SIZE
                   ? bufferCount
                   : BATCH_SIZE;

  String json = createBatchJson(count);
  Serial.printf(
    "Sending %u positions (%u bytes)\n",
    (unsigned int)count,
    (unsigned int)json.length());

  if (!http.begin(client, API_URL)) {
    Serial.println("Kunde inte starta HTTP");
    return;
  }

  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-API-Key", API_KEY);

  unsigned long requestStart = millis();

  Serial.printf(
    "Before POST | Heap: %u | Max block: %u | Fragmentation: %u%%\n",
    ESP.getFreeHeap(),
    ESP.getMaxFreeBlockSize(),
    ESP.getHeapFragmentation());
  int status = http.POST(json);

  Serial.printf(
    "HTTP duration: %lu ms\n",
    millis() - requestStart);

  Serial.printf("HTTP-status: %d\n", status);

  if (status == 201) {
    Serial.println(http.getString());

    removePositions(count);

    Serial.printf(
      "Confirmed: %u | Remaining: %u\n",
      (unsigned int)count,
      (unsigned int)bufferCount);

  } else if (status > 0) {
    Serial.println(http.getString());
    Serial.println("Batch retained in buffer");

  } else {
    Serial.println(http.errorToString(status));

    char sslError[256] = { 0 };

    int sslCode = client.getLastSSLError(
      sslError,
      sizeof(sslError));

    Serial.printf(
      "SSL error: %d - %s\n",
      sslCode,
      sslError);

    client.stop();

    Serial.println("Batch retained in buffer");
  }

  http.end();

  Serial.printf(
    "HTTPS connected: %d\n",
    client.connected());

  Serial.printf(
    "Free heap: %u bytes\n",
    ESP.getFreeHeap());
}

unsigned long getSendInterval() {
  if (bufferCount >= 150) {
    return 500;
  }

  if (bufferCount >= 100) {
    return 1000;
  }

  if (bufferCount >= 50) {
    return 2000;
  }

  return SEND_INTERVAL;
}

void configureGPSBaudrate() {
  const uint8_t baud38400[] = {
    0xB5, 0x62,
    0x06, 0x00,
    0x14, 0x00,
    0x01, 0x00, 0x00, 0x00,
    0xD0, 0x08, 0x00, 0x00,
    0x00, 0x96, 0x00, 0x00,
    0x07, 0x00, 0x03, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x93, 0x90
  };

  gpsSerial.write(baud38400, sizeof(baud38400));

  delay(500);

  gpsSerial.end();
  gpsSerial.begin(38400);

  Serial.println("GPS baudrate: 38400");
}
void configureGPS() {
  // UBX-CFG-RATE: 200 ms = 5 Hz
  const uint8_t rate5Hz[] = {
    0xB5, 0x62,
    0x06, 0x08,
    0x06, 0x00,
    0xC8, 0x00,
    0x01, 0x00,
    0x01, 0x00,
    0xDE, 0x6A
  };

  gpsSerial.write(rate5Hz, sizeof(rate5Hz));

  Serial.println("GPS: Konfigurationskommando for 5 Hz skickat");
}
// Uppstart
void setup() {
  client.setTrustAnchors(&trustAnchors);

  http.setTimeout(3000);
  http.setReuse(true);
  Serial.begin(115200);
  gpsSerial.begin(9600);

  delay(1000);

  configureGPSBaudrate();
  configureGPS();

  sessionId = generateSessionId();

  Serial.println();
  Serial.println("GPS Tracker startar");

  Serial.print("Session ID: ");
  Serial.println(sessionId);

  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoConnect(false);
  WiFi.setAutoReconnect(false);
  WiFi.disconnect();

  // Starta tidssynkronisering utan att vanta
  configTime(
    0, 0,
    "pool.ntp.org",
    "time.cloudflare.com");

  Serial.printf(
    "Position size: %u bytes\n",
    (unsigned int)sizeof(GPSPosition));

  Serial.printf(
    "Buffer size: %u bytes\n",
    (unsigned int)sizeof(positionBuffer));
}

// Huvudloop
void loop() {
  readGPS();
  handleWiFi();
  printBufferStatus();

  unsigned long now = millis();

  if (now - lastSend < getSendInterval()) {
    yield();
    return;
  }

  lastSend = now;

  if (bufferCount == 0) {
    Serial.println("No buffered positions");
    yield();
    return;
  }

  if (wifiState != ConnectionState::CONNECTED || WiFi.status() != WL_CONNECTED) {
    Serial.println("WiFi saknas - buffrar positioner");
    yield();
    return;
  }

  if (time(nullptr) < MIN_VALID_TIME) {
    Serial.println("Vantar pa tidssynkronisering");
    yield();
    return;
  }

  sendBufferedPositions();

  yield();
}
