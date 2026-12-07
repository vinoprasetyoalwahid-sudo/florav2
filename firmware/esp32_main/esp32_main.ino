/*
 * ============================================================================
 * FLORA v2 - Autonomous Plant Monitoring, Precision Irrigation & Fire Safety
 * Controller: ESP32 Main Node (Single-File Modular Firmware)
 * ============================================================================
 *
 * Arsitektur:
 * - Finite State Machine (FSM) non-blocking berbasis millis()
 * - Linear carriage (L298N + limit switch kiri/kanan + koordinat virtual)
 * - Continuous rotation servo 360 deg (kontrol arah, kecepatan PWM, estimasi waktu)
 * - Teach & Playback / Recording System persisten via Preferences.h (NVS)
 * - Multi-plant precision auto-watering dengan Moving Average & cooldown
 * - Deteksi dini kebakaran 5 arah (prioritas darurat tertinggi)
 * - Komunikasi ESP-NOW dengan ESP32-CAM (anti-duplikasi sequence ID)
 * - Integrasi MQTT TLS (EMQX port 8883) ke dashboard web FLORA v2
 *
 * CATATAN KEAMANAN & KALIBRASI:
 * 1. Sesuaikan FLAME_*_PIN dengan wiring aktual 5 sensor flame Anda.
 * 2. Servo continuous rotation 360 deg hanya mengendalikan arah dan kecepatan,
 *    bukan sudut absolut. Posisi referensi servo merupakan estimasi durasi.
 * 3. Posisi virtual carriage (X) adalah estimasi berbasis durasi millis() tanpa
 *    encoder fisik; jalankan homing / auto-rehoming secara berkala.
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <Preferences.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <DHT.h>
#include <ESP32Servo.h>

// ============================================================================
// 1. KONFIGURASI JARINGAN, MQTT EMQX CLOUD & PIN PERANGKAT KERAS
// ============================================================================

// --- Wi-Fi ---
#define FLORA_WIFI_SSID                "."
#define FLORA_WIFI_PASSWORD            "01020304"

// --- MQTT Broker (EMQX Cloud TLS Port 8883; Dashboard Web memakai WSS 8084) ---
#define FLORA_MQTT_HOST                "y5901918.ala.asia-southeast1.emqxsl.com"
#define FLORA_MQTT_PORT                8883
#define FLORA_MQTT_USERNAME            "flora123"
#define FLORA_MQTT_PASSWORD            "flora123"

// --- Topik MQTT FLORA v2 ---
#define FLORA_MQTT_TELEMETRY_TOPIC     "florav2/telemetry"
#define FLORA_MQTT_STATUS_TOPIC        "florav2/status"
#define FLORA_MQTT_VISION_TOPIC        "florav2/vision"
#define FLORA_MQTT_IMAGE_TOPIC         "florav2/image"
#define FLORA_MQTT_ALERT_TOPIC         "florav2/alert"
#define FLORA_MQTT_CONTROL_TOPIC       "florav2/control"

// ============================================================================
// KONFIGURASI PIN SENSOR & AKTUATOR
// ============================================================================

// Motor Linear (L298N: IN1 & IN2 saja, tanpa ENA)
#define MOTOR_IN1_PIN                  13
#define MOTOR_IN2_PIN                  12

// Limit Switch
#define LIMIT_LEFT_PIN                 18
#define LIMIT_RIGHT_PIN                19

// Servo Continuous 360
#define SERVO_PIN                      14

// Relay Pompa Air
#define PUMP_PIN                       23

// Sensor Suhu & Kelembapan (DHT22)
#define DHT_PIN                        4

// Sensor Kelembapan Tanah (Soil Moisture - ADC1)
#define SOIL_PIN                       34

// 5 Sensor Api (Flame Sensor)
#define FLAME_FAR_LEFT_PIN             32
#define FLAME_LEFT_PIN                 33
#define FLAME_CENTER_PIN               25
#define FLAME_RIGHT_PIN                26
#define FLAME_FAR_RIGHT_PIN            27

// ============================================================================
// PARAMETER SENSOR, AKTUATOR & KALIBRASI
// ============================================================================
#define FLORA_LIMIT_DEFAULT_ACTIVE     LOW   // LOW = Normally Open ke GND

#define FLORA_SERVO_STOP_US            1500
#define FLORA_SERVO_HALF_SPAN_US       500   // 1000us (Full Left) .. 2000us (Full Right)
#define FLORA_SERVO_DEFAULT_SPEED_PCT  50

#define FLORA_PUMP_ACTIVE_LEVEL        LOW
#define FLORA_PUMP_INACTIVE_LEVEL      HIGH

// Multi-Tanaman & Soil Moisture
#define FLORA_MAX_PLANTS               5
#define FLORA_DEFAULT_PLANT_COUNT      3
// Mode 0: 1 sensor soil bersama pada SOIL_PIN (GPIO 34)
// Mode 1: sensor soil terpisah per tanaman pada pin ADC1 di bawah
#define FLORA_SOIL_MULTI_PIN_MODE      0
static const int8_t PLANT_SOIL_PINS[FLORA_MAX_PLANTS] = { SOIL_PIN, 35, 36, 39, -1 };
#define FLORA_SOIL_MA_WINDOW           8

#define FLORA_FLAME_ACTIVE_LEVEL       LOW   // Modul flame DO umumnya aktif LOW saat ada api
#define FLORA_FLAME_DEBOUNCE_MS        120UL
#define FLORA_FIRE_DEMO_NOZZLE_ENABLED 0     // 1 = aktifkan gerak servo terkalibrasi saat darurat
#define FLORA_FIRE_DEMO_PUMP_ENABLED   0     // 1 = aktifkan pompa singkat saat darurat api (uji demo)
#define FLORA_FIRE_DEMO_PUMP_MS        2000UL

// --- Ambang Batas Sensor & Timing Gerakan ---
#define FLORA_TEMP_LOW_MAX_C           18.0f
#define FLORA_TEMP_HIGH_MIN_C          30.0f
#define FLORA_HUMIDITY_LOW_MAX         40.0f
#define FLORA_HUMIDITY_HIGH_MIN        70.0f
#define FLORA_SOIL_LOW_MAX_PERCENT     30.0f
#define FLORA_SOIL_HIGH_MIN_PERCENT    70.0f
#define FLORA_SOIL_RECOVERY_PERCENT    40.0f

#define FLORA_MOTOR_COMMAND_TIMEOUT_MS 1500UL   // Lease hold tombol web
#define FLORA_MOTOR_DEADTIME_MS        120UL    // Jeda aman pembalikan arah H-bridge
#define FLORA_MOTOR_MAX_CONTINUOUS_MS  15000UL  // Batas aman jalan motor terus-menerus
#define FLORA_MANUAL_ONLY              1        // Nonaktifkan homing, playback berulang, dan siklus siram otomatis
#define FLORA_SERVO_COMMAND_TIMEOUT_MS 1500UL   // Lease hold tombol servo via MQTT
#define FLORA_SERVO_MAX_CONTINUOUS_MS  15000UL  // Batas aman servo manual terus-menerus
#define FLORA_HOMING_TIMEOUT_MS        12000UL  // Batas waktu mencari limit kiri saat homing
#define FLORA_POS_TOLERANCE_MS         120UL
#define FLORA_AUTO_REHOME_MOVES        10

// --- Parameter Penyiraman Otomatis ---
#define FLORA_AUTO_WATERING_ENABLED    0     // Penyiraman hanya lewat tombol manual pada dashboard
#define FLORA_WATERING_MAX_RUN_MS      5000UL
#define FLORA_WATERING_COOLDOWN_MS     900000UL // 15 menit cooldown antar siram tanaman sama
#define FLORA_WATERING_DRY_STREAK      3
#define FLORA_WATERING_ALIGN_SETTLE_MS 250UL

// --- Parameter Recording, Auto Mode & Scanning ---
#define FLORA_MAX_RECORD_STEPS         100
#define FLORA_AUTO_CYCLE_DWELL_MS      5000UL
#define FLORA_PLAYBACK_MAX_TOTAL_MS    120000UL // Satu playback maksimal 2 menit
#define FLORA_CAPTURE_COOLDOWN_MS      2000UL
#define FLORA_SCAN_TIMEOUT_MS          8000UL
#define FLORA_LIMIT_AUTO_CAPTURE       0        // 0 = capture hanya via perintah / scan

// --- Parameter Interval Jaringan & Telemetri ---
#define FLORA_TELEMETRY_INTERVAL_MS    3000UL
#define FLORA_WIFI_RETRY_INTERVAL_MS   8000UL
#define FLORA_MQTT_RETRY_INTERVAL_MS   5000UL
#define FLORA_MQTT_PUBLISH_MIN_GAP_MS  250UL

static_assert(FLORA_MQTT_PORT == 8883, "Gunakan EMQX MQTT over TLS port 8883.");
static_assert(sizeof(FLORA_WIFI_SSID) > 1, "Isi SSID Wi-Fi.");
static_assert(sizeof(FLORA_WIFI_PASSWORD) > 1, "Isi password Wi-Fi.");
static_assert(sizeof(FLORA_MQTT_USERNAME) > 1, "Isi username MQTT.");
static_assert(sizeof(FLORA_MQTT_PASSWORD) > 1, "Isi password MQTT.");

// ============================================================================
// 2. DEFINISI TIPE DATA, ENUM FSM, STRUKTUR RECORDING & TANAMAN
// ============================================================================

enum FsmState {
  STATE_BOOT = 0,
  STATE_HOMING,
  STATE_IDLE,
  STATE_MANUAL,
  STATE_RECORDING,
  STATE_PLAYBACK,
  STATE_AUTO,
  STATE_SCANNING,
  STATE_WATERING,
  STATE_FIRE_EMERGENCY,
  STATE_ERROR
};

enum MotorDirection {
  MOTOR_STOPPED = 0,
  MOTOR_LEFT,
  MOTOR_RIGHT
};

enum ServoDirection {
  SERVO_STOPPED = 0,
  SERVO_LEFT,
  SERVO_RIGHT
};

enum ActuatorType : uint8_t {
  ACTUATOR_WAIT  = 0,
  ACTUATOR_MOTOR = 1,
  ACTUATOR_SERVO = 2
};

enum ActionDirection : uint8_t {
  DIR_STOP  = 0,
  DIR_LEFT  = 1,
  DIR_RIGHT = 2
};

enum PendingPostHomeTask {
  POST_HOME_NONE = 0,
  POST_HOME_CALIBRATE_RIGHT,
  POST_HOME_PLAYBACK,
  POST_HOME_AUTO,
  POST_HOME_WATERING
};

enum HomingSubPhase {
  HOME_PHASE_IDLE = 0,
  HOME_PHASE_SEEK_LEFT,
  HOME_PHASE_SEEK_RIGHT_CAL,
  HOME_PHASE_RETURN_LEFT_CAL
};

enum WateringSubPhase {
  WATER_PHASE_IDLE = 0,
  WATER_PHASE_MOVE_TO_PLANT,
  WATER_PHASE_SERVO_ALIGN,
  WATER_PHASE_PUMPING,
  WATER_PHASE_COOLDOWN_DONE
};

struct __attribute__((packed)) RecordStep {
  uint16_t sequence;
  uint8_t actuator;    // ActuatorType
  uint8_t direction;   // ActionDirection
  uint8_t speed;       // 0..100%
  uint8_t stopAfter;   // 1 = hentikan aktuator saat durasi selesai
  uint16_t reserved;
  uint32_t durationMs;
};

struct __attribute__((packed)) PlantSlot {
  uint8_t active;
  uint8_t servoDirection; // ActionDirection
  uint16_t servoDurationMs;
  uint32_t virtualXMs;
  float moistureThreshold;
  int16_t soilPinOverride;
  uint16_t reserved;
};

struct PlantRuntime {
  int soilRaw;
  float soilMoisture;
  bool soilValid;
  uint8_t dryStreak;
  unsigned long lastWateredAt;
  bool hasWatered;
  int maSamples[FLORA_SOIL_MA_WINDOW];
  uint8_t maCount;
  uint8_t maIndex;
};

// --- ESP-NOW Packet Structs (Harus sinkron dengan ESP32-CAM) ---
#define PACKET_RESULT          1
#define PACKET_IMAGE_START     2
#define PACKET_IMAGE_CHUNK     3
#define PACKET_IMAGE_END       4
#define PACKET_CAPTURE_REQUEST 5
#define IMAGE_CHUNK_SIZE       200

typedef struct __attribute__((packed)) {
  uint8_t packetType;
  uint32_t scanNumber;
  char visionClass[16];
  float confidence;
  float healthy;
  float powdery;
  float rust;
  uint32_t imageSize;
} VisionResultPacket;

typedef struct __attribute__((packed)) {
  uint8_t packetType;
  uint32_t scanNumber;
  uint32_t imageSize;
  uint16_t totalChunks;
} ImageStartPacket;

typedef struct __attribute__((packed)) {
  uint8_t packetType;
  uint32_t scanNumber;
  uint16_t chunkIndex;
  uint16_t dataLength;
  uint8_t data[IMAGE_CHUNK_SIZE];
} ImageChunkPacket;

typedef struct __attribute__((packed)) {
  uint8_t packetType;
  uint32_t scanNumber;
  uint16_t totalChunks;
} ImageEndPacket;

typedef struct __attribute__((packed)) {
  uint8_t packetType;
  uint32_t sequenceId;
} CaptureRequestPacket;

// ============================================================================
// 3. PROTOTIPE FUNGSI (Mencegah error auto-prototype Arduino .ino)
// ============================================================================

const char* fsmStateName(FsmState s);
const char* motorDirName(MotorDirection d);
const char* servoDirName(ServoDirection d);
void transitionState(FsmState next, const char* reason);
void motorStop(const char* reason = "STOP");
bool motorStart(MotorDirection dir, uint8_t speedPct = 100, bool fromMqtt = false);
void servoStop(const char* reason = "SERVO_STOP");
void servoRun(ServoDirection dir, uint8_t speedPct);
void servoStartHome();
void pumpOff();
void pumpOn(bool manualTest = false);
void emergencyStopAll(const char* reason);
void startHomingSequence(bool measureSpan, PendingPostHomeTask nextTask = POST_HOME_NONE);
void startPlayback(bool loopAfter = false);
void stopPlayback(const char* reason = "PLAYBACK_STOPPED");
bool startWateringPlant(uint8_t plantIndex);
void triggerCameraCapture(bool enterScanState);
void executeCommand(const char* rawCmd, bool fromMqtt);
void publishTelemetryMQTT(bool force = false);
void publishAlertMQTT(const char* alertType, const char* detail);

// ============================================================================
// 4. VARIABEL GLOBAL SISTEM
// ============================================================================

// --- Jaringan & Penyimpanan ---
WiFiClientSecure secureClient;
PubSubClient mqttClient(secureClient);
Preferences prefs;

// --- FSM ---
FsmState currentState = STATE_BOOT;
FsmState preScanState = STATE_IDLE;
char errorReason[48] = "NONE";
bool telemetryDirty = true;
unsigned long lastTelemetryPublishAt = 0;
unsigned long lastForcedPublishAt = 0;
unsigned long lastWifiAttemptAt = 0;
unsigned long lastMqttAttemptAt = 0;
bool wifiEverConnected = false;

// --- Linear Carriage & Koordinat Virtual ---
MotorDirection motorState = MOTOR_STOPPED;
MotorDirection lastMotorDirection = MOTOR_STOPPED;
MotorDirection pendingMqttMotorDirection = MOTOR_STOPPED;
uint8_t motorSpeedPct = 100;
unsigned long motorStepLastUpdateAt = 0;
unsigned long motorContinuousStartAt = 0;
unsigned long lastMotorStoppedAt = 0;
unsigned long pendingMotorCommandAt = 0;
unsigned long lastMqttMotorCommandAt = 0;
bool mqttMotorLeaseActive = false;
bool mqttMotorCommandLocked = false;
const char* lastMotorCommand = "NONE";
const char* motorCommandResult = "IDLE";

long virtualPosMs = 0;                 // Estimasi posisi virtual X (ms dari titik kiri)
uint32_t maxTravelMs = 0;              // Rentang kalibrasi kiri <-> kanan (ms)
bool isHomed = false;
bool positionValid = false;
bool rehomingPending = false;
uint16_t movesSinceHoming = 0;
const char* homingStatus = "UNHOMED";
HomingSubPhase homingPhase = HOME_PHASE_IDLE;
PendingPostHomeTask postHomeTask = POST_HOME_NONE;
unsigned long homingPhaseStartedAt = 0;

// --- Target Koordinat Motor (untuk Watering / Goto) ---
bool motorGotoActive = false;
long motorGotoTargetMs = 0;
unsigned long motorGotoStartedAt = 0;

// --- Limit Switch ---
uint8_t limitActiveLevel = FLORA_LIMIT_DEFAULT_ACTIVE;

// --- Servo Continuous Rotation 360 deg ---
Servo headServo;
ServoDirection servoState = SERVO_STOPPED;
uint8_t servoSpeedPct = FLORA_SERVO_DEFAULT_SPEED_PCT;
long servoEstimatedOffsetMs = 0;     // Estimasi durasi kumulatif dari titik tengah kalibrasi
bool servoCalibrated = false;
unsigned long servoLastUpdateAt = 0;
bool servoTimedMoveActive = false;
unsigned long servoTimedStartAt = 0;
unsigned long servoTimedDurationMs = 0;
bool servoManualLeaseActive = false;
bool servoManualCommandLocked = false;
unsigned long servoManualLastCommandAt = 0;
unsigned long servoManualStartedAt = 0;

// --- Pompa & Penyiraman Multi-Tanaman ---
bool pumpActive = false;
bool manualPumpTestActive = false;
unsigned long pumpStartedAt = 0;
uint8_t plantCount = FLORA_DEFAULT_PLANT_COUNT;
PlantSlot plantSlots[FLORA_MAX_PLANTS];
PlantRuntime plantRuntime[FLORA_MAX_PLANTS];
uint8_t activePlantIndex = 0;
WateringSubPhase wateringPhase = WATER_PHASE_IDLE;
uint8_t wateringTargetPlant = 0;
unsigned long wateringPhaseStartAt = 0;

// --- Sensor DHT22 & Soil ---
uint8_t dhtType = DHT22;
DHT dht(DHT_PIN, DHT22);
float currentTemperature = 0.0f;
float currentHumidity = 0.0f;
bool dhtReadingValid = false;
int soilDry = 4000;
int soilWet = 1600;

// --- 5-Channel Flame Sensor ---
static const uint8_t FLAME_PINS[5] = {
  FLAME_FAR_LEFT_PIN,
  FLAME_LEFT_PIN,
  FLAME_CENTER_PIN,
  FLAME_RIGHT_PIN,
  FLAME_FAR_RIGHT_PIN
};
static const char* FLAME_LABELS[5] = {
  "FAR_LEFT", "LEFT", "CENTER", "RIGHT", "FAR_RIGHT"
};
bool flameChannels[5] = { false, false, false, false, false };
unsigned long flameActiveSinceMs[5] = { 0, 0, 0, 0, 0 };
bool flameDetected = false;
const char* fireDirection = "NONE";
bool fireEmergencyLatched = false;
bool fireDemoPumpDone = false;
unsigned long fireEmergencyAt = 0;

// --- Teach & Playback / Recording ---
RecordStep recSteps[FLORA_MAX_RECORD_STEPS];
uint16_t recStepCount = 0;
bool recordingFullWarned = false;

bool recMotorOpen = false;
MotorDirection recMotorDir = MOTOR_STOPPED;
uint8_t recMotorSpeed = 100;
unsigned long recMotorStartAt = 0;

bool recServoOpen = false;
ServoDirection recServoDir = SERVO_STOPPED;
uint8_t recServoSpeed = FLORA_SERVO_DEFAULT_SPEED_PCT;
unsigned long recServoStartAt = 0;

unsigned long recLastIdleStartAt = 0;
bool recIdleGapOpen = false;

bool playbackActive = false;
uint16_t playbackStepIndex = 0;
unsigned long playbackStepStartAt = 0;
unsigned long playbackStartedAt = 0;
bool playbackStepStarted = false;
bool autoLoopEnabled = false;
unsigned long autoDwellStartAt = 0;
bool autoWaitingDwell = false;

// --- ESP32-CAM & ESP-NOW ---
const uint8_t ESP32_CAM_MAC[] = { 0xF8, 0xB3, 0xB7, 0xA6, 0xF3, 0x9C };
uint8_t targetCamMac[6] = { 0xF8, 0xB3, 0xB7, 0xA6, 0xF3, 0x9C };
bool hasLearnedCamMac = false;

uint32_t captureSequenceId = 0;
unsigned long lastCaptureSentAt = 0;
unsigned long scanStartedAt = 0;
const char* captureStatus = "IDLE";

bool visionAvailable = false;
char esp32CamMac[18] = "NOT_CONNECTED";
uint32_t visionScanNumber = 0;
char visionPrediction[16] = "Unknown";
float visionConfidence = 0.0f;
float visionHealthy = 0.0f;
float visionPowdery = 0.0f;
float visionRust = 0.0f;
volatile bool newVisionReady = false;
volatile bool newImageReady = false;

#define MAX_IMAGE_SIZE 60000
uint8_t* imageBuffer = nullptr;
uint32_t currentImageSize = 0;
uint32_t imageScanNumber = 0;
uint16_t expectedChunks = 0;
uint16_t receivedChunks = 0;
bool receivingImage = false;
bool imageReady = false;

// --- Serial Line Buffer ---
char serialLineBuf[96];
uint8_t serialLineLen = 0;

// ============================================================================
// 5. FUNGSI UTILITAS & NAMA STATUS
// ============================================================================

const char* fsmStateName(FsmState s) {
  switch (s) {
    case STATE_BOOT:           return "STATE_BOOT";
    case STATE_HOMING:         return "STATE_HOMING";
    case STATE_IDLE:           return "STATE_IDLE";
    case STATE_MANUAL:         return "STATE_MANUAL";
    case STATE_RECORDING:      return "STATE_RECORDING";
    case STATE_PLAYBACK:       return "STATE_PLAYBACK";
    case STATE_AUTO:           return "STATE_AUTO";
    case STATE_SCANNING:       return "STATE_SCANNING";
    case STATE_WATERING:       return "STATE_WATERING";
    case STATE_FIRE_EMERGENCY: return "STATE_FIRE_EMERGENCY";
    case STATE_ERROR:          return "STATE_ERROR";
    default:                   return "STATE_UNKNOWN";
  }
}

const char* motorDirName(MotorDirection d) {
  switch (d) {
    case MOTOR_LEFT:  return "LEFT";
    case MOTOR_RIGHT: return "RIGHT";
    default:          return "STOPPED";
  }
}

const char* servoDirName(ServoDirection d) {
  switch (d) {
    case SERVO_LEFT:  return "LEFT";
    case SERVO_RIGHT: return "RIGHT";
    default:          return "STOPPED";
  }
}

const char* actuatorName(uint8_t a) {
  switch (a) {
    case ACTUATOR_MOTOR: return "MOTOR";
    case ACTUATOR_SERVO: return "SERVO";
    default:             return "WAIT";
  }
}

const char* actionDirName(uint8_t d) {
  switch (d) {
    case DIR_LEFT:  return "LEFT";
    case DIR_RIGHT: return "RIGHT";
    default:        return "STOP";
  }
}

void transitionState(FsmState next, const char* reason) {
  if (currentState == next) return;
  Serial.printf("[FSM] %s -> %s (%s)\n", fsmStateName(currentState), fsmStateName(next), reason);
  currentState = next;
  telemetryDirty = true;
}

float getVirtualPosPct() {
  if (!positionValid || maxTravelMs == 0) return 0.0f;
  float pct = ((float)virtualPosMs / (float)maxTravelMs) * 100.0f;
  return constrain(pct, 0.0f, 100.0f);
}

inline bool isLimitLeftActive() {
  return digitalRead(LIMIT_LEFT_PIN) == limitActiveLevel;
}

inline bool isLimitRightActive() {
  return digitalRead(LIMIT_RIGHT_PIN) == limitActiveLevel;
}

const char* classifyThreeLevel(float value, float lowMax, float highMin, bool valid) {
  if (!valid || isnan(value)) return "UNKNOWN";
  if (value < lowMax) return "LOW";
  if (value >= highMin) return "HIGH";
  return "MEDIUM";
}

// ============================================================================
// 6. PENYIMPANAN PERSISTEN (Preferences.h - NAMESPACE TERPISAH)
// ============================================================================

void initDefaultPlantSlots() {
  plantCount = FLORA_DEFAULT_PLANT_COUNT;
  for (uint8_t i = 0; i < FLORA_MAX_PLANTS; i++) {
    plantSlots[i].active = (i < plantCount) ? 1 : 0;
    plantSlots[i].servoDirection = DIR_STOP;
    plantSlots[i].servoDurationMs = 0;
    plantSlots[i].virtualXMs = (uint32_t)(i + 1) * 1500UL;
    plantSlots[i].moistureThreshold = FLORA_SOIL_LOW_MAX_PERCENT;
    plantSlots[i].soilPinOverride = PLANT_SOIL_PINS[i];
    plantSlots[i].reserved = 0;

    plantRuntime[i].soilRaw = 0;
    plantRuntime[i].soilMoisture = 0.0f;
    plantRuntime[i].soilValid = false;
    plantRuntime[i].dryStreak = 0;
    plantRuntime[i].lastWateredAt = 0;
    plantRuntime[i].hasWatered = false;
    plantRuntime[i].maCount = 0;
    plantRuntime[i].maIndex = 0;
    memset(plantRuntime[i].maSamples, 0, sizeof(plantRuntime[i].maSamples));
  }
}

void saveCalibrationToPrefs() {
  if (!prefs.begin("flora_cal", false)) return;
  prefs.putULong("maxTravelMs", maxTravelMs);
  prefs.putBool("servoCal", servoCalibrated);
  prefs.putLong("servoCenter", servoEstimatedOffsetMs);
  prefs.putInt("soilDry", soilDry);
  prefs.putInt("soilWet", soilWet);
  prefs.putUChar("limitPol", limitActiveLevel);
  prefs.end();
  Serial.println("[NVS] Konfigurasi kalibrasi disimpan ke namespace 'flora_cal'.");
}

void loadCalibrationFromPrefs() {
  if (!prefs.begin("flora_cal", true)) {
    Serial.println("[NVS] Namespace 'flora_cal' belum ada; memakai default.");
    return;
  }
  maxTravelMs = prefs.getULong("maxTravelMs", 0);
  servoCalibrated = prefs.getBool("servoCal", false);
  servoEstimatedOffsetMs = 0;
  soilDry = prefs.getInt("soilDry", 4000);
  soilWet = prefs.getInt("soilWet", 1600);
  limitActiveLevel = prefs.getUChar("limitPol", FLORA_LIMIT_DEFAULT_ACTIVE);
  prefs.end();
  Serial.printf("[NVS] Kalibrasi dimuat: maxTravelMs=%lu, servoCal=%s, soilDry=%d, soilWet=%d\n",
                (unsigned long)maxTravelMs, servoCalibrated ? "YES" : "NO", soilDry, soilWet);
}

void savePlantsToPrefs() {
  if (!prefs.begin("flora_plants", false)) return;
  prefs.putUChar("count", plantCount);
  prefs.putBytes("slots", plantSlots, sizeof(plantSlots));
  prefs.end();
  Serial.println("[NVS] Koordinat & konfigurasi tanaman disimpan ke namespace 'flora_plants'.");
}

void loadPlantsFromPrefs() {
  initDefaultPlantSlots();
  if (!prefs.begin("flora_plants", true)) {
    Serial.println("[NVS] Namespace 'flora_plants' belum ada; memakai default.");
    return;
  }
  uint8_t savedCount = prefs.getUChar("count", FLORA_DEFAULT_PLANT_COUNT);
  if (savedCount >= 1 && savedCount <= FLORA_MAX_PLANTS) {
    plantCount = savedCount;
  }
  size_t len = prefs.getBytesLength("slots");
  if (len == sizeof(plantSlots)) {
    prefs.getBytes("slots", plantSlots, sizeof(plantSlots));
  }
  prefs.end();
  Serial.printf("[NVS] Data tanaman dimuat (%u slot).\n", plantCount);
}

void saveRecordingToPrefs() {
  if (!prefs.begin("flora_rec", false)) return;
  prefs.putUShort("count", recStepCount);
  if (recStepCount > 0) {
    prefs.putBytes("steps", recSteps, recStepCount * sizeof(RecordStep));
  } else {
    prefs.remove("steps");
  }
  prefs.end();
  Serial.printf("[NVS] %u langkah Recording disimpan ke namespace 'flora_rec'.\n", recStepCount);
}

void loadRecordingFromPrefs() {
  recStepCount = 0;
  if (!prefs.begin("flora_rec", true)) {
    Serial.println("[NVS] Namespace 'flora_rec' belum ada; 0 langkah.");
    return;
  }
  uint16_t cnt = prefs.getUShort("count", 0);
  if (cnt > FLORA_MAX_RECORD_STEPS) cnt = FLORA_MAX_RECORD_STEPS;
  size_t expectedBytes = (size_t)cnt * sizeof(RecordStep);
  if (cnt > 0 && prefs.getBytesLength("steps") == expectedBytes) {
    prefs.getBytes("steps", recSteps, expectedBytes);
    recStepCount = cnt;
  }
  prefs.end();
  Serial.printf("[NVS] Data Recording dimuat: %u langkah.\n", recStepCount);
}

void deleteRecordingFromPrefs() {
  recStepCount = 0;
  recordingFullWarned = false;
  if (prefs.begin("flora_rec", false)) {
    prefs.clear();
    prefs.end();
  }
  telemetryDirty = true;
  Serial.println("[REC] Semua langkah Recording dihapus dari RAM dan NVS.");
}

// ============================================================================
// 7. MODUL TEACH & PLAYBACK (RECORDING)
// ============================================================================

void appendRecordStep(ActuatorType actuator, ActionDirection dir, uint8_t speedPct, uint32_t durationMs, bool stopAfter) {
  if (currentState != STATE_RECORDING) return;
  if (durationMs < 25) return; // Abaikan glitch micro-tap < 25ms

  if (recStepCount >= FLORA_MAX_RECORD_STEPS) {
    if (!recordingFullWarned) {
      recordingFullWarned = true;
      Serial.printf("[REC] PERINGATAN: Kapasitas penuh (%u/%u langkah). Hentikan perekaman.\n",
                    recStepCount, FLORA_MAX_RECORD_STEPS);
    }
    return;
  }

  RecordStep& step = recSteps[recStepCount];
  step.sequence = recStepCount + 1;
  step.actuator = (uint8_t)actuator;
  step.direction = (uint8_t)dir;
  step.speed = speedPct;
  step.stopAfter = stopAfter ? 1 : 0;
  step.reserved = 0;
  step.durationMs = durationMs;
  recStepCount++;
  telemetryDirty = true;

  Serial.printf("[REC] +%02u: %s %s spd=%u%% dur=%lums\n",
                step.sequence, actuatorName(step.actuator), actionDirName(step.direction),
                step.speed, (unsigned long)step.durationMs);
}

void flushIdleGapIfNeeded() {
  if (currentState != STATE_RECORDING || !recIdleGapOpen) return;
  unsigned long gapMs = millis() - recLastIdleStartAt;
  recIdleGapOpen = false;
  if (gapMs >= 250UL && gapMs <= 30000UL && !recMotorOpen && !recServoOpen) {
    appendRecordStep(ACTUATOR_WAIT, DIR_STOP, 0, gapMs, true);
  }
}

void closeMotorRecordStep() {
  if (!recMotorOpen) return;
  unsigned long dur = millis() - recMotorStartAt;
  recMotorOpen = false;
  ActionDirection d = (recMotorDir == MOTOR_LEFT) ? DIR_LEFT : DIR_RIGHT;
  appendRecordStep(ACTUATOR_MOTOR, d, recMotorSpeed, dur, true);
  if (!recServoOpen) {
    recIdleGapOpen = true;
    recLastIdleStartAt = millis();
  }
}

void closeServoRecordStep() {
  if (!recServoOpen) return;
  unsigned long dur = millis() - recServoStartAt;
  recServoOpen = false;
  ActionDirection d = (recServoDir == SERVO_LEFT) ? DIR_LEFT : DIR_RIGHT;
  appendRecordStep(ACTUATOR_SERVO, d, recServoSpeed, dur, true);
  if (!recMotorOpen) {
    recIdleGapOpen = true;
    recLastIdleStartAt = millis();
  }
}

void startRecordingMode() {
  if (currentState != STATE_IDLE && currentState != STATE_MANUAL) {
    Serial.println("[REC] Ditolak: tunggu sistem dalam keadaan idle/manual.");
    return;
  }
  if (pumpActive || motorState != MOTOR_STOPPED || servoState != SERVO_STOPPED ||
      pendingMqttMotorDirection != MOTOR_STOPPED) {
    Serial.println("[REC] Ditolak: matikan pompa dan hentikan semua gerak sebelum merekam.");
    return;
  }
  if (mqttMotorCommandLocked || servoManualCommandLocked) {
    Serial.println("[REC] Ditolak: tekan STOP motor/servo untuk membuka penguncian dahulu.");
    return;
  }
  if (currentState == STATE_FIRE_EMERGENCY || currentState == STATE_ERROR) {
    Serial.println("[REC] Ditolak: Selesaikan kondisi darurat/error terlebih dahulu.");
    return;
  }
  stopPlayback("PRE_RECORD");
  motorStop("PRE_RECORD");
  servoStop("PRE_RECORD");
  recStepCount = 0;
  recordingFullWarned = false;
  recMotorOpen = false;
  recServoOpen = false;
  recIdleGapOpen = false;
  transitionState(STATE_RECORDING, "REC_START");
  Serial.println("[REC] Mode RECORDING aktif! Gerakkan motor/servo secara manual; langkah dicatat otomatis.");
}

void stopRecordingMode() {
  if (currentState != STATE_RECORDING) {
    Serial.println("[REC] Tidak sedang dalam mode Recording.");
    return;
  }
  closeMotorRecordStep();
  closeServoRecordStep();
  motorStop("REC_STOP");
  servoStop("REC_STOP");
  recIdleGapOpen = false;
  transitionState(STATE_IDLE, "REC_STOP");
  Serial.printf("[REC] Selesai merekam. Total %u langkah di buffer. Gunakan SAVE_RECORD untuk menyimpan.\n",
                recStepCount);
}

void printRecordingSteps() {
  Serial.println();
  Serial.println("========================================");
  Serial.printf("RECORDING BUFFER (%u / %u LANGKAH)\n", recStepCount, FLORA_MAX_RECORD_STEPS);
  Serial.println("========================================");
  if (recStepCount == 0) {
    Serial.println("(Kosong)");
  } else {
    for (uint16_t i = 0; i < recStepCount; i++) {
      const RecordStep& s = recSteps[i];
      Serial.printf("#%02u | %-5s | %-5s | Speed: %3u%% | Durasi: %6lu ms | StopAfter: %s\n",
                    s.sequence, actuatorName(s.actuator), actionDirName(s.direction),
                    s.speed, (unsigned long)s.durationMs, s.stopAfter ? "YES" : "NO");
    }
  }
  Serial.println("========================================");
}

// ============================================================================
// 8. KONTROL AKTUATOR (MOTOR DC, SERVO 360 DEG, POMPA RELAY)
// ============================================================================

void writeMotorHardware(MotorDirection dir, uint8_t speedPct) {
  (void)speedPct;
  if (dir == MOTOR_RIGHT) {
    digitalWrite(MOTOR_IN1_PIN, HIGH);
    digitalWrite(MOTOR_IN2_PIN, LOW);
  } else if (dir == MOTOR_LEFT) {
    digitalWrite(MOTOR_IN1_PIN, LOW);
    digitalWrite(MOTOR_IN2_PIN, HIGH);
  } else {
    digitalWrite(MOTOR_IN1_PIN, LOW);
    digitalWrite(MOTOR_IN2_PIN, LOW);
  }
}

void updateVirtualPositionTick() {
  unsigned long now = millis();
  if (motorStepLastUpdateAt == 0) {
    motorStepLastUpdateAt = now;
    return;
  }
  unsigned long dt = now - motorStepLastUpdateAt;
  motorStepLastUpdateAt = now;

  if (motorState == MOTOR_RIGHT) {
    virtualPosMs += (long)dt;
    if (maxTravelMs > 0 && virtualPosMs > (long)maxTravelMs) {
      virtualPosMs = (long)maxTravelMs;
    }
  } else if (motorState == MOTOR_LEFT) {
    virtualPosMs -= (long)dt;
    if (virtualPosMs < 0) virtualPosMs = 0;
  }
}

void motorStop(const char* reason) {
  updateVirtualPositionTick();
  if (motorState != MOTOR_STOPPED) {
    lastMotorDirection = motorState;
    lastMotorStoppedAt = millis();
    if (currentState == STATE_RECORDING) closeMotorRecordStep();
  }
  writeMotorHardware(MOTOR_STOPPED, 0);
  motorState = MOTOR_STOPPED;
  pendingMqttMotorDirection = MOTOR_STOPPED;
  mqttMotorLeaseActive = false;
  motorGotoActive = false;
  motorCommandResult = reason;
  telemetryDirty = true;
}

bool motorStart(MotorDirection dir, uint8_t speedPct, bool fromMqtt) {
  if (dir == MOTOR_STOPPED) {
    motorStop("STOP");
    return true;
  }
  if (currentState == STATE_FIRE_EMERGENCY || currentState == STATE_ERROR) {
    motorStop("BLOCKED_EMERGENCY");
    return false;
  }
  if (pumpActive) {
    motorStop("BLOCKED_PUMP_ACTIVE");
    Serial.println("[MOTOR] Ditolak: pompa sedang aktif.");
    return false;
  }
  if (servoState != SERVO_STOPPED) {
    motorStop("BLOCKED_SERVO_ACTIVE");
    Serial.println("[MOTOR] Ditolak: servo sedang aktif.");
    return false;
  }
  if ((dir == MOTOR_LEFT && isLimitLeftActive()) || (dir == MOTOR_RIGHT && isLimitRightActive())) {
    motorStop("BLOCKED_LIMIT");
    return false;
  }

  updateVirtualPositionTick();

  // Jaga deadtime H-bridge jika membalik arah langsung
  if (motorState != MOTOR_STOPPED && motorState != dir) {
    motorStop("DIRECTION_SWITCH");
  }

  unsigned long now = millis();
  if (currentState == STATE_RECORDING) {
    flushIdleGapIfNeeded();
    if (recMotorOpen && (recMotorDir != dir || recMotorSpeed != speedPct)) {
      closeMotorRecordStep();
    }
    if (!recMotorOpen) {
      recMotorOpen = true;
      recMotorDir = dir;
      recMotorSpeed = constrain(speedPct, 0, 100);
      recMotorStartAt = now;
    }
  }

  motorSpeedPct = constrain(speedPct, 0, 100);
  writeMotorHardware(dir, motorSpeedPct);
  motorState = dir;
  motorStepLastUpdateAt = now;
  motorContinuousStartAt = now;
  if (!fromMqtt) {
    mqttMotorLeaseActive = false;
    mqttMotorCommandLocked = false;
  }
  if (movesSinceHoming < 65535) movesSinceHoming++;
  if (movesSinceHoming >= FLORA_AUTO_REHOME_MOVES) {
    rehomingPending = true;
  }
  motorCommandResult = "MOVING";
  telemetryDirty = true;
  Serial.printf("[MOTOR] >>> %s (speed=%u%%, virtualX=%ldms)\n",
                motorDirName(dir), motorSpeedPct, virtualPosMs);
  return true;
}

void requestMqttMotorDirection(MotorDirection requestedDirection) {
  const unsigned long now = millis();
  const bool left = (requestedDirection == MOTOR_LEFT);
  lastMotorCommand = left ? "LEFT" : "RIGHT";

  if (currentState == STATE_FIRE_EMERGENCY || currentState == STATE_ERROR) {
    motorStop("BLOCKED_EMERGENCY");
    return;
  }
  if (pumpActive) {
    motorStop("BLOCKED_PUMP_ACTIVE");
    Serial.println("[MQTT MOTOR] Ditolak: pompa sedang aktif.");
    return;
  }
  if (servoState != SERVO_STOPPED) {
    motorStop("BLOCKED_SERVO_ACTIVE");
    Serial.println("[MQTT MOTOR] Ditolak: servo sedang aktif.");
    return;
  }

  if ((left && isLimitLeftActive()) || (!left && isLimitRightActive())) {
    motorStop("BLOCKED_LIMIT");
    return;
  }

  if (mqttMotorCommandLocked) return;

  if (currentState == STATE_IDLE) {
    transitionState(STATE_MANUAL, "MQTT_MANUAL_MOTOR");
  }

  if (pendingMqttMotorDirection == requestedDirection) {
    lastMqttMotorCommandAt = now;
    mqttMotorLeaseActive = true;
    return;
  }

  if (motorState == requestedDirection) {
    lastMqttMotorCommandAt = now;
    mqttMotorLeaseActive = true;
    motorCommandResult = "MOVING";
    return;
  }

  const bool oppositeDirection = (motorState != MOTOR_STOPPED && motorState != requestedDirection);
  const bool replacePending = (pendingMqttMotorDirection != MOTOR_STOPPED);
  if (oppositeDirection || replacePending) {
    motorStop("DIRECTION_CHANGE_PENDING");
    pendingMqttMotorDirection = requestedDirection;
    pendingMotorCommandAt = now;
    lastMqttMotorCommandAt = now;
    mqttMotorLeaseActive = true;
    return;
  }

  const bool needsDeadtime = (lastMotorDirection != MOTOR_STOPPED &&
                              lastMotorDirection != requestedDirection &&
                              now - lastMotorStoppedAt < FLORA_MOTOR_DEADTIME_MS);
  if (motorState == MOTOR_STOPPED && needsDeadtime) {
    pendingMqttMotorDirection = requestedDirection;
    pendingMotorCommandAt = now;
    lastMqttMotorCommandAt = now;
    mqttMotorLeaseActive = true;
    motorCommandResult = "DIRECTION_CHANGE_PENDING";
    telemetryDirty = true;
    return;
  }

  if (motorStart(requestedDirection, 100, true)) {
    lastMqttMotorCommandAt = now;
    mqttMotorLeaseActive = true;
  }
}

void serviceMotorMotion() {
  updateVirtualPositionTick();
  unsigned long now = millis();

  // Lease timeout untuk kontrol hold via MQTT
  if (mqttMotorLeaseActive) {
    if (now - lastMqttMotorCommandAt >= FLORA_MOTOR_COMMAND_TIMEOUT_MS) {
      motorStop("COMMAND_TIMEOUT");
      mqttMotorCommandLocked = true;
      Serial.println("[MQTT MOTOR] Lease hold berakhir; motor berhenti.");
      return;
    }

    if (pendingMqttMotorDirection != MOTOR_STOPPED &&
        now - pendingMotorCommandAt >= FLORA_MOTOR_DEADTIME_MS) {
      MotorDirection nextDir = pendingMqttMotorDirection;
      pendingMqttMotorDirection = MOTOR_STOPPED;
      motorStart(nextDir, 100, true);
    }
  }

  // Batas durasi jalan terus-menerus untuk pengamanan L298N (kecuali saat kalibrasi span)
  if (motorState != MOTOR_STOPPED &&
      currentState != STATE_HOMING &&
      now - motorContinuousStartAt >= FLORA_MOTOR_MAX_CONTINUOUS_MS) {
    motorStop("MAX_RUN_REACHED");
    if (mqttMotorLeaseActive) mqttMotorCommandLocked = true;
    Serial.println("[MOTOR] Batas durasi jalan kontinu tercapai; dihentikan demi keselamatan.");
  }

  // Target koordinat virtual (goto)
  if (motorGotoActive && motorState != MOTOR_STOPPED) {
    long diff = motorGotoTargetMs - virtualPosMs;
    if ((motorState == MOTOR_RIGHT && diff <= (long)FLORA_POS_TOLERANCE_MS) ||
        (motorState == MOTOR_LEFT && diff >= -(long)FLORA_POS_TOLERANCE_MS) ||
        (now - motorGotoStartedAt >= FLORA_MOTOR_MAX_CONTINUOUS_MS)) {
      motorStop("TARGET_REACHED");
    }
  }
}

void updateServoOffsetTick() {
  unsigned long now = millis();
  if (servoLastUpdateAt == 0) {
    servoLastUpdateAt = now;
    return;
  }
  unsigned long dt = now - servoLastUpdateAt;
  servoLastUpdateAt = now;

  // Estimasi perpindahan relatif berbobot kecepatan (catatan: bukan sudut absolut)
  long weightedDt = (long)((dt * (unsigned long)servoSpeedPct) / 100UL);
  if (servoState == SERVO_RIGHT) servoEstimatedOffsetMs += weightedDt;
  else if (servoState == SERVO_LEFT) servoEstimatedOffsetMs -= weightedDt;
}

void servoStop(const char* reason) {
  updateServoOffsetTick();
  if (servoState != SERVO_STOPPED && currentState == STATE_RECORDING) {
    closeServoRecordStep();
  }
  if (headServo.attached()) {
    headServo.writeMicroseconds(FLORA_SERVO_STOP_US);
  }
  servoState = SERVO_STOPPED;
  servoTimedMoveActive = false;
  servoManualLeaseActive = false;
  servoManualLastCommandAt = 0;
  servoManualStartedAt = 0;
  telemetryDirty = true;
  if (reason && strcmp(reason, "SILENT") != 0) {
    Serial.printf("[SERVO] STOP (%s) | Est.Offset=%ldms\n", reason, servoEstimatedOffsetMs);
  }
}

void servoRun(ServoDirection dir, uint8_t speedPct) {
  if (dir == SERVO_STOPPED) {
    servoStop("SERVO_STOP");
    return;
  }
  if (currentState == STATE_SCANNING) {
    Serial.println("[SERVO] Ditahan: kamera sedang mengambil gambar.");
    return;
  }
  if (pumpActive) {
    Serial.println("[SERVO] Ditolak: pompa sedang aktif.");
    return;
  }
  if (motorState != MOTOR_STOPPED || pendingMqttMotorDirection != MOTOR_STOPPED) {
    Serial.println("[SERVO] Ditolak: carriage motor sedang aktif.");
    return;
  }

  updateServoOffsetTick();
  uint8_t clampedSpeed = constrain(speedPct, 0, 100);
  if (clampedSpeed == 0) {
    servoStop("SPEED_ZERO");
    return;
  }

  if (currentState == STATE_RECORDING) {
    flushIdleGapIfNeeded();
    if (recServoOpen && (recServoDir != dir || recServoSpeed != clampedSpeed)) {
      closeServoRecordStep();
    }
    if (!recServoOpen) {
      recServoOpen = true;
      recServoDir = dir;
      recServoSpeed = clampedSpeed;
      recServoStartAt = millis();
    }
  }

  int deltaUs = map(clampedSpeed, 0, 100, 0, FLORA_SERVO_HALF_SPAN_US);
  int pulseUs = (dir == SERVO_LEFT) ? (FLORA_SERVO_STOP_US - deltaUs) : (FLORA_SERVO_STOP_US + deltaUs);

  if (headServo.attached()) {
    headServo.writeMicroseconds(pulseUs);
  }
  servoState = dir;
  servoSpeedPct = clampedSpeed;
  servoLastUpdateAt = millis();
  telemetryDirty = true;

  Serial.printf("[SERVO] %s | Speed=%u%% (%dus)\n", servoDirName(dir), servoSpeedPct, pulseUs);
}

void servoStartHome() {
  if (!servoCalibrated) {
    servoStop("NO_REF");
    Serial.println("[SERVO] PERINGATAN: Servo 360 continuous tidak memiliki sensor sudut absolut. "
                   "Atur posisi secara manual lalu jalankan SAVE_CENTER untuk kalibrasi referensi.");
    return;
  }
  long absOffset = abs(servoEstimatedOffsetMs);
  if (absOffset < 40) {
    servoStop("AT_REFERENCE");
    servoEstimatedOffsetMs = 0;
    Serial.println("[SERVO] Sudah berada di sekitar titik referensi estimasi.");
    return;
  }

  ServoDirection returnDir = (servoEstimatedOffsetMs > 0) ? SERVO_LEFT : SERVO_RIGHT;
  unsigned long returnMs = (unsigned long)((absOffset * 100L) / max((int)servoSpeedPct, 25));
  returnMs = constrain(returnMs, 40UL, 5000UL);

  servoTimedMoveActive = true;
  servoTimedStartAt = millis();
  servoTimedDurationMs = returnMs;
  servoRun(returnDir, max((uint8_t)40, servoSpeedPct));
  Serial.printf("[SERVO] SERVO_HOME: menuju referensi estimasi (%s selama %lums)...\n",
                servoDirName(returnDir), returnMs);
}

void serviceServoMotion() {
  updateServoOffsetTick();
  const unsigned long now = millis();
  if (servoManualLeaseActive && servoState != SERVO_STOPPED) {
    if (now - servoManualLastCommandAt >= FLORA_SERVO_COMMAND_TIMEOUT_MS) {
      servoStop("COMMAND_TIMEOUT");
      Serial.println("[SERVO] Lease hold berakhir; servo berhenti.");
      return;
    }
    if (now - servoManualStartedAt >= FLORA_SERVO_MAX_CONTINUOUS_MS) {
      servoStop("MAX_RUN_REACHED");
      servoManualCommandLocked = true;
      telemetryDirty = true;
      Serial.println("[SERVO] Batas durasi putar kontinu tercapai; servo dihentikan.");
      return;
    }
  }

  if (servoTimedMoveActive && servoState != SERVO_STOPPED) {
    if (now - servoTimedStartAt >= servoTimedDurationMs) {
      bool wasHoming = (servoCalibrated && abs(servoEstimatedOffsetMs) < 120);
      servoStop("TIMED_DONE");
      if (wasHoming) servoEstimatedOffsetMs = 0;
    }
  }
}

void pumpOff() {
  digitalWrite(PUMP_PIN, FLORA_PUMP_INACTIVE_LEVEL);
  manualPumpTestActive = false;
  if (pumpActive) {
    pumpActive = false;
    telemetryDirty = true;
    Serial.println("[PUMP] OFF");
  }
}

void pumpOn(bool manualTest) {
  if (currentState == STATE_FIRE_EMERGENCY && !FLORA_FIRE_DEMO_PUMP_ENABLED) {
    pumpOff();
    Serial.println("[PUMP] Ditolak: mode darurat kebakaran aktif.");
    return;
  }
  if (currentState == STATE_ERROR) {
    pumpOff();
    Serial.println("[PUMP] Ditolak: sistem dalam STATE_ERROR.");
    return;
  }
  if (motorState != MOTOR_STOPPED || servoState != SERVO_STOPPED) {
    pumpOff();
    Serial.println("[PUMP] Ditolak: hentikan motor dan servo terlebih dahulu.");
    return;
  }
  digitalWrite(PUMP_PIN, FLORA_PUMP_ACTIVE_LEVEL);
  pumpActive = true;
  manualPumpTestActive = manualTest;
  pumpStartedAt = millis();
  telemetryDirty = true;
  Serial.println("[PUMP] ON");
}

void emergencyStopAll(const char* reason) {
  motorStop(reason);
  servoStop("ESTOP");
  pumpOff();
  playbackActive = false;
  autoLoopEnabled = false;
  autoWaitingDwell = false;
  motorGotoActive = false;
  wateringPhase = WATER_PHASE_IDLE;
  homingPhase = HOME_PHASE_IDLE;
  postHomeTask = POST_HOME_NONE;
  if (currentState == STATE_RECORDING) {
    closeMotorRecordStep();
    closeServoRecordStep();
  }
  telemetryDirty = true;
  Serial.printf("[ESTOP] Semua aktuator dihentikan (%s)\n", reason);
}

// ============================================================================
// 9. LIMIT SWITCH & HOMING + AUTO-CALIBRATION
// ============================================================================

void startHomingSequence(bool measureSpan, PendingPostHomeTask nextTask) {
  if (FLORA_MANUAL_ONLY) {
    Serial.println("[MANUAL ONLY] Homing dan kalibrasi gerak dinonaktifkan.");
    return;
  }
  if (currentState == STATE_FIRE_EMERGENCY || currentState == STATE_ERROR) {
    Serial.println("[HOMING] Ditolak saat darurat/error.");
    return;
  }

  motorStop("PRE_HOME");
  servoStop("PRE_HOME");
  pumpOff();
  playbackActive = false;
  autoWaitingDwell = false;

  if (isLimitLeftActive() && isLimitRightActive()) {
    snprintf(errorReason, sizeof(errorReason), "BOTH_LIMITS_ACTIVE");
    transitionState(STATE_ERROR, "BOTH_LIMITS_ACTIVE");
    return;
  }

  postHomeTask = measureSpan ? POST_HOME_CALIBRATE_RIGHT : nextTask;
  homingPhase = HOME_PHASE_SEEK_LEFT;
  homingPhaseStartedAt = millis();
  homingStatus = "HOMING_LEFT";
  transitionState(STATE_HOMING, measureSpan ? "AUTO_CALIBRATE" : "HOME");

  if (isLimitLeftActive()) {
    virtualPosMs = 0;
    isHomed = true;
    positionValid = true;
    rehomingPending = false;
    movesSinceHoming = 0;
    if (measureSpan) {
      homingPhase = HOME_PHASE_SEEK_RIGHT_CAL;
      homingPhaseStartedAt = millis();
      homingStatus = "CALIBRATING_RIGHT";
      motorStart(MOTOR_RIGHT, 100, false);
    } else {
      homingStatus = "HOMED";
      homingPhase = HOME_PHASE_IDLE;
      PendingPostHomeTask next = postHomeTask;
      postHomeTask = POST_HOME_NONE;
      if (next == POST_HOME_PLAYBACK) startPlayback(false);
      else if (next == POST_HOME_AUTO) startPlayback(autoLoopEnabled);
      else if (next == POST_HOME_WATERING) startWateringPlant(wateringTargetPlant);
      else transitionState(STATE_IDLE, "ALREADY_AT_HOME");
    }
  } else {
    motorStart(MOTOR_LEFT, 100, false);
  }
}

void checkLimitSwitch() {
  bool leftPressed = isLimitLeftActive();
  bool rightPressed = isLimitRightActive();

  static bool prevLeft = false;
  static bool prevRight = false;
  static unsigned long lastCapMs = 0;

  if (leftPressed && rightPressed && currentState != STATE_ERROR) {
    emergencyStopAll("BOTH_LIMITS_ACTIVE");
    snprintf(errorReason, sizeof(errorReason), "BOTH_LIMITS_ACTIVE");
    transitionState(STATE_ERROR, "BOTH_LIMITS_ACTIVE");
    prevLeft = leftPressed;
    prevRight = rightPressed;
    return;
  }

  if (FLORA_LIMIT_AUTO_CAPTURE && ((leftPressed && !prevLeft) || (rightPressed && !prevRight))) {
    if (millis() - lastCapMs > 3000UL && currentState == STATE_MANUAL) {
      lastCapMs = millis();
      triggerCameraCapture(false);
    }
  }
  prevLeft = leftPressed;
  prevRight = rightPressed;

  if (motorState == MOTOR_LEFT && leftPressed) {
    virtualPosMs = 0;
    isHomed = true;
    positionValid = true;
    rehomingPending = false;
    movesSinceHoming = 0;
    motorStop("LIMIT_LEFT");
    Serial.println("[LIMIT] Kiri tersentuh -> X = 0 (Homed).");
  }

  if (motorState == MOTOR_RIGHT && rightPressed) {
    if (homingPhase == HOME_PHASE_SEEK_RIGHT_CAL) {
      unsigned long measured = millis() - homingPhaseStartedAt;
      maxTravelMs = measured;
      virtualPosMs = (long)maxTravelMs;
      motorStop("CAL_RIGHT_REACHED");
      saveCalibrationToPrefs();
      Serial.printf("[CAL] Rentang kiri->kanan terukur: %lu ms.\n", (unsigned long)maxTravelMs);
      homingPhase = HOME_PHASE_RETURN_LEFT_CAL;
      homingPhaseStartedAt = millis();
      homingStatus = "RETURNING_HOME";
      motorStart(MOTOR_LEFT, 100, false);
    } else {
      if (maxTravelMs > 0) virtualPosMs = (long)maxTravelMs;
      motorStop("LIMIT_RIGHT");
      Serial.println("[LIMIT] Kanan tersentuh -> Batas maksimum.");
    }
  }
}

void serviceHomingState() {
  unsigned long now = millis();
  if (homingPhase == HOME_PHASE_SEEK_LEFT) {
    if (isLimitLeftActive()) {
      motorStop("HOME_LEFT_OK");
      virtualPosMs = 0;
      isHomed = true;
      positionValid = true;
      rehomingPending = false;
      movesSinceHoming = 0;

      if (postHomeTask == POST_HOME_CALIBRATE_RIGHT) {
        homingPhase = HOME_PHASE_SEEK_RIGHT_CAL;
        homingPhaseStartedAt = now;
        homingStatus = "CALIBRATING_RIGHT";
        motorStart(MOTOR_RIGHT, 100, false);
        return;
      }

      homingPhase = HOME_PHASE_IDLE;
      homingStatus = "HOMED";
      PendingPostHomeTask next = postHomeTask;
      postHomeTask = POST_HOME_NONE;

      if (next == POST_HOME_PLAYBACK) startPlayback(false);
      else if (next == POST_HOME_AUTO) startPlayback(autoLoopEnabled);
      else if (next == POST_HOME_WATERING) startWateringPlant(wateringTargetPlant);
      else transitionState(STATE_IDLE, "HOMING_COMPLETE");
    } else if (now - homingPhaseStartedAt >= FLORA_HOMING_TIMEOUT_MS) {
      motorStop("HOMING_TIMEOUT");
      isHomed = false;
      positionValid = false;
      homingPhase = HOME_PHASE_IDLE;
      homingStatus = "TIMEOUT_UNHOMED";
      postHomeTask = POST_HOME_NONE;
      Serial.println("[HOMING] PERINGATAN: Limit kiri tidak tercapai dalam batas waktu. "
                     "Sistem tetap masuk IDLE agar kontrol manual dapat diuji.");
      transitionState(STATE_IDLE, "HOMING_TIMEOUT");
    }
  } else if (homingPhase == HOME_PHASE_SEEK_RIGHT_CAL) {
    if (now - homingPhaseStartedAt >= FLORA_HOMING_TIMEOUT_MS) {
      motorStop("CAL_RIGHT_TIMEOUT");
      homingPhase = HOME_PHASE_IDLE;
      homingStatus = "CAL_TIMEOUT";
      postHomeTask = POST_HOME_NONE;
      Serial.println("[CAL] Timeout mencari limit kanan.");
      transitionState(STATE_IDLE, "CAL_TIMEOUT");
    }
  } else if (homingPhase == HOME_PHASE_RETURN_LEFT_CAL) {
    if (isLimitLeftActive()) {
      motorStop("CAL_COMPLETE");
      virtualPosMs = 0;
      isHomed = true;
      positionValid = true;
      rehomingPending = false;
      movesSinceHoming = 0;
      homingPhase = HOME_PHASE_IDLE;
      postHomeTask = POST_HOME_NONE;
      homingStatus = "CALIBRATED_HOMED";
      transitionState(STATE_IDLE, "AUTO_CALIBRATE_DONE");
    } else if (now - homingPhaseStartedAt >= FLORA_HOMING_TIMEOUT_MS) {
      motorStop("CAL_RETURN_TIMEOUT");
      homingPhase = HOME_PHASE_IDLE;
      postHomeTask = POST_HOME_NONE;
      homingStatus = "TIMEOUT_UNHOMED";
      transitionState(STATE_IDLE, "CAL_RETURN_TIMEOUT");
    }
  }
}

// ============================================================================
// 10. SENSOR LINGKUNGAN (DHT22, SOIL MOVING AVERAGE, 5-CH FLAME)
// ============================================================================

bool readDHTDirect(uint8_t pin, float &temp, float &hum) {
  uint8_t data[5] = {0, 0, 0, 0, 0};

  pinMode(pin, OUTPUT);
  digitalWrite(pin, LOW);
  delay(20);
  digitalWrite(pin, HIGH);
  delayMicroseconds(35);
  pinMode(pin, INPUT_PULLUP);

  portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
  portENTER_CRITICAL(&mux);

  uint32_t timeout = 3000;
  while (digitalRead(pin) == HIGH) { if (--timeout == 0) { portEXIT_CRITICAL(&mux); return false; } delayMicroseconds(1); }
  timeout = 3000;
  while (digitalRead(pin) == LOW) { if (--timeout == 0) { portEXIT_CRITICAL(&mux); return false; } delayMicroseconds(1); }
  timeout = 3000;
  while (digitalRead(pin) == HIGH) { if (--timeout == 0) { portEXIT_CRITICAL(&mux); return false; } delayMicroseconds(1); }

  for (int i = 0; i < 40; i++) {
    timeout = 3000;
    while (digitalRead(pin) == LOW) { if (--timeout == 0) { portEXIT_CRITICAL(&mux); return false; } delayMicroseconds(1); }
    uint32_t tStart = micros();
    timeout = 3000;
    while (digitalRead(pin) == HIGH) { if (--timeout == 0) { portEXIT_CRITICAL(&mux); return false; } delayMicroseconds(1); }
    if (micros() - tStart > 40) {
      data[i / 8] |= (1 << (7 - (i % 8)));
    }
  }
  portEXIT_CRITICAL(&mux);

  uint8_t checksum = (data[0] + data[1] + data[2] + data[3]) & 0xFF;
  if (data[4] != checksum) return false;

  if (dhtType == DHT11) {
    hum = (float)data[0] + (float)data[1] * 0.1f;
    temp = (float)data[2] + (float)data[3] * 0.1f;
  } else {
    uint16_t rawHum = ((uint16_t)data[0] << 8) | data[1];
    int16_t rawTemp = (((int16_t)(data[2] & 0x7F)) << 8) | data[3];
    if (data[2] & 0x80) rawTemp = -rawTemp;
    hum = (float)rawHum * 0.1f;
    temp = (float)rawTemp * 0.1f;
  }
  return (hum >= 0.0f && hum <= 100.0f && temp >= -40.0f && temp <= 80.0f);
}

void readDHT() {
  static unsigned long lastDhtAttempt = 0;
  if (millis() - lastDhtAttempt < 2000UL && lastDhtAttempt != 0) return;
  lastDhtAttempt = millis();

  float t = NAN, h = NAN;
  if (!readDHTDirect(DHT_PIN, t, h)) {
    t = dht.readTemperature();
    h = dht.readHumidity();
  }

  if (!isnan(t) && !isnan(h) && t > -40.0f && t < 85.0f && h >= 0.0f && h <= 100.0f) {
    currentTemperature = t;
    currentHumidity = h;
    dhtReadingValid = true;
  } else {
    dhtReadingValid = false;
  }
}

uint8_t findNearestPlantIndex() {
  if (!positionValid || plantCount == 0) return 0;
  uint8_t best = 0;
  long bestDist = LONG_MAX;
  for (uint8_t i = 0; i < plantCount; i++) {
    long dist = abs(virtualPosMs - (long)plantSlots[i].virtualXMs);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

void sampleSoilSlot(uint8_t slotIdx, int8_t pin) {
  if (slotIdx >= FLORA_MAX_PLANTS || pin < 0) return;

  long burst = 0;
  for (int i = 0; i < 8; i++) {
    burst += analogRead(pin);
    delayMicroseconds(100);
  }
  int instantRaw = (int)(burst / 8);

  PlantRuntime& rt = plantRuntime[slotIdx];
  if (instantRaw <= 150) {
    rt.soilRaw = instantRaw;
    rt.soilMoisture = 0.0f;
    rt.soilValid = false;
    rt.dryStreak = 0;
    return;
  }

  // Moving Average Filter
  rt.maSamples[rt.maIndex] = instantRaw;
  rt.maIndex = (rt.maIndex + 1) % FLORA_SOIL_MA_WINDOW;
  if (rt.maCount < FLORA_SOIL_MA_WINDOW) rt.maCount++;

  long maSum = 0;
  for (uint8_t i = 0; i < rt.maCount; i++) maSum += rt.maSamples[i];
  rt.soilRaw = (int)(maSum / rt.maCount);

  float moisture = 0.0f;
  if (soilDry > soilWet) {
    if (rt.soilRaw >= soilDry) moisture = 0.0f;
    else if (rt.soilRaw <= soilWet) moisture = 100.0f;
    else moisture = (float)(soilDry - rt.soilRaw) / (float)(soilDry - soilWet) * 100.0f;
  } else {
    if (rt.soilRaw <= soilDry) moisture = 0.0f;
    else if (rt.soilRaw >= soilWet) moisture = 100.0f;
    else moisture = (float)(rt.soilRaw - soilDry) / (float)(soilWet - soilDry) * 100.0f;
  }
  rt.soilMoisture = constrain(moisture, 0.0f, 100.0f);
  rt.soilValid = true;

  if (rt.soilMoisture < plantSlots[slotIdx].moistureThreshold) {
    if (rt.dryStreak < 255) rt.dryStreak++;
  } else {
    rt.dryStreak = 0;
  }
}

void readSoilSensors() {
  if (FLORA_SOIL_MULTI_PIN_MODE) {
    for (uint8_t i = 0; i < plantCount; i++) {
      int8_t p = plantSlots[i].soilPinOverride >= 0 ? (int8_t)plantSlots[i].soilPinOverride : PLANT_SOIL_PINS[i];
      sampleSoilSlot(i, p);
    }
    activePlantIndex = findNearestPlantIndex();
  } else {
    activePlantIndex = findNearestPlantIndex();
    sampleSoilSlot(activePlantIndex, SOIL_PIN);
  }
}

void checkFireEmergency() {
  unsigned long now = millis();
  bool anyDebouncedFlame = false;
  int activeCount = 0;
  int lastActiveIdx = -1;

  for (int i = 0; i < 5; i++) {
    bool rawActive = (digitalRead(FLAME_PINS[i]) == FLORA_FLAME_ACTIVE_LEVEL);
    if (rawActive) {
      if (flameActiveSinceMs[i] == 0) flameActiveSinceMs[i] = now;
      if (now - flameActiveSinceMs[i] >= FLORA_FLAME_DEBOUNCE_MS) {
        flameChannels[i] = true;
      }
    } else {
      flameActiveSinceMs[i] = 0;
      flameChannels[i] = false;
    }
    if (flameChannels[i]) {
      anyDebouncedFlame = true;
      activeCount++;
      lastActiveIdx = i;
    }
  }

  flameDetected = anyDebouncedFlame;
  if (activeCount == 0) fireDirection = "NONE";
  else if (activeCount == 1) fireDirection = FLAME_LABELS[lastActiveIdx];
  else fireDirection = "MULTIPLE";

  if (flameDetected && currentState != STATE_FIRE_EMERGENCY) {
    bool motorWasRunning = (motorState != MOTOR_STOPPED);
    emergencyStopAll("FIRE_DETECTED");
    if (motorWasRunning) positionValid = false;
    fireEmergencyLatched = true;
    fireDemoPumpDone = false;
    fireEmergencyAt = now;
    transitionState(STATE_FIRE_EMERGENCY, fireDirection);
    publishAlertMQTT("FIRE_DETECTED", fireDirection);
    publishTelemetryMQTT(true);
  }
}

void serviceFireEmergencyState() {
#if FLORA_FIRE_DEMO_NOZZLE_ENABLED
  // Hanya arahkan servo jika servo terkalibrasi; continuous servo 360 tidak punya sudut absolut
  if (servoCalibrated && flameDetected) {
    if (strcmp(fireDirection, "FAR_LEFT") == 0 || strcmp(fireDirection, "LEFT") == 0) {
      if (servoState == SERVO_STOPPED) {
        servoTimedMoveActive = true;
        servoTimedStartAt = millis();
        servoTimedDurationMs = 350UL;
        servoRun(SERVO_LEFT, 50);
      }
    } else if (strcmp(fireDirection, "RIGHT") == 0 || strcmp(fireDirection, "FAR_RIGHT") == 0) {
      if (servoState == SERVO_STOPPED) {
        servoTimedMoveActive = true;
        servoTimedStartAt = millis();
        servoTimedDurationMs = 350UL;
        servoRun(SERVO_RIGHT, 50);
      }
    }
  }
#endif

#if FLORA_FIRE_DEMO_PUMP_ENABLED
  if (!fireDemoPumpDone) {
    if (!pumpActive) pumpOn();
    if (millis() - fireEmergencyAt >= FLORA_FIRE_DEMO_PUMP_MS) {
      pumpOff();
      fireDemoPumpDone = true;
    }
  }
#else
  if (pumpActive) pumpOff();
#endif
}

// ============================================================================
// 11. PENYIRAMAN OTOMATIS PRESISI
// ============================================================================

bool startWateringPlant(uint8_t plantIndex) {
  if (FLORA_MANUAL_ONLY) {
    Serial.println("[MANUAL ONLY] Siklus penyiraman otomatis dinonaktifkan.");
    return false;
  }
  if (plantIndex >= plantCount) return false;
  if (currentState == STATE_FIRE_EMERGENCY || currentState == STATE_ERROR) return false;
  if (maxTravelMs == 0) {
    Serial.println("[WATERING] Ditolak: jalankan AUTO_CALIBRATE sebelum menyiram tanaman.");
    return false;
  }
  if (plantSlots[plantIndex].virtualXMs > maxTravelMs) {
    Serial.printf("[WATERING] Ditolak: koordinat Tanaman #%u melewati rentang carriage.\n", plantIndex + 1);
    return false;
  }

  wateringTargetPlant = plantIndex;

  if (!isHomed || !positionValid || rehomingPending) {
    Serial.println("[WATERING] Posisi carriage belum valid -> homing sebelum menyiram.");
    startHomingSequence(false, POST_HOME_WATERING);
    return currentState == STATE_HOMING || currentState == STATE_WATERING;
  }

  // Posisi telah terkalibrasi; gerakkan carriage ke koordinat tanaman bila perlu.
  if (abs(virtualPosMs - (long)plantSlots[plantIndex].virtualXMs) > (long)FLORA_POS_TOLERANCE_MS) {
    wateringPhase = WATER_PHASE_MOVE_TO_PLANT;
    wateringPhaseStartAt = millis();
    motorGotoTargetMs = (long)plantSlots[plantIndex].virtualXMs;
    motorGotoActive = true;
    motorGotoStartedAt = millis();
    transitionState(STATE_WATERING, "MOVE_TO_PLANT");
    MotorDirection moveDir = (motorGotoTargetMs > virtualPosMs) ? MOTOR_RIGHT : MOTOR_LEFT;
    motorStart(moveDir, 100, false);
    return true;
  }

  wateringPhase = WATER_PHASE_SERVO_ALIGN;
  wateringPhaseStartAt = millis();
  transitionState(STATE_WATERING, "WATERING_AT_POS");
  if (plantSlots[plantIndex].servoDurationMs > 0 && plantSlots[plantIndex].servoDirection != DIR_STOP) {
    ServoDirection sd = (plantSlots[plantIndex].servoDirection == DIR_LEFT) ? SERVO_LEFT : SERVO_RIGHT;
    servoTimedMoveActive = true;
    servoTimedStartAt = millis();
    servoTimedDurationMs = plantSlots[plantIndex].servoDurationMs;
    servoRun(sd, FLORA_SERVO_DEFAULT_SPEED_PCT);
  }
  return true;
}

void serviceWateringState() {
  unsigned long now = millis();
  PlantSlot& slot = plantSlots[wateringTargetPlant];
  PlantRuntime& rt = plantRuntime[wateringTargetPlant];

  if (wateringPhase == WATER_PHASE_MOVE_TO_PLANT) {
    if (!motorGotoActive && motorState == MOTOR_STOPPED) {
      wateringPhase = WATER_PHASE_SERVO_ALIGN;
      wateringPhaseStartAt = now;
      if (slot.servoDurationMs > 0 && slot.servoDirection != DIR_STOP) {
        ServoDirection sd = (slot.servoDirection == DIR_LEFT) ? SERVO_LEFT : SERVO_RIGHT;
        servoTimedMoveActive = true;
        servoTimedStartAt = now;
        servoTimedDurationMs = slot.servoDurationMs;
        servoRun(sd, FLORA_SERVO_DEFAULT_SPEED_PCT);
      }
    }
    return;
  }

  if (wateringPhase == WATER_PHASE_SERVO_ALIGN) {
    if (!servoTimedMoveActive && now - wateringPhaseStartAt >= FLORA_WATERING_ALIGN_SETTLE_MS) {
      wateringPhase = WATER_PHASE_PUMPING;
      wateringPhaseStartAt = now;
      rt.hasWatered = true;
      rt.lastWateredAt = now;
      rt.dryStreak = 0;
      pumpOn();
    }
    return;
  }

  if (wateringPhase == WATER_PHASE_PUMPING) {
    bool recovered = rt.soilValid && (rt.soilMoisture >= FLORA_SOIL_RECOVERY_PERCENT);
    if (recovered || (now - wateringPhaseStartAt >= FLORA_WATERING_MAX_RUN_MS)) {
      pumpOff();
      wateringPhase = WATER_PHASE_IDLE;
      Serial.printf("[WATERING] Tanaman #%u selesai disiram.\n", wateringTargetPlant + 1);
      transitionState(autoLoopEnabled ? STATE_AUTO : STATE_IDLE, "WATERING_DONE");
    }
  }
}

void evaluateAutoWateringTrigger() {
#if FLORA_AUTO_WATERING_ENABLED
  if (currentState != STATE_IDLE) return;
  unsigned long now = millis();
  for (uint8_t i = 0; i < plantCount; i++) {
    PlantRuntime& rt = plantRuntime[i];
    if (!rt.soilValid || rt.dryStreak < FLORA_WATERING_DRY_STREAK) continue;
    if (rt.soilMoisture >= FLORA_SOIL_HIGH_MIN_PERCENT) continue;
    if (rt.hasWatered && (now - rt.lastWateredAt < FLORA_WATERING_COOLDOWN_MS)) continue;

    Serial.printf("[WATERING] Tanaman #%u terdeteksi kering (%.1f%% < %.1f%%).\n",
                  i + 1, rt.soilMoisture, plantSlots[i].moistureThreshold);
    startWateringPlant(i);
    break;
  }
#endif
}

// ============================================================================
// 12. PLAYBACK & MODE OTOMATIS (NON-BLOCKING)
// ============================================================================

bool recordingNeedsMotorHoming() {
  for (uint16_t i = 0; i < recStepCount; i++) {
    if (recSteps[i].actuator == ACTUATOR_MOTOR) return true;
  }
  return false;
}

void stopPlayback(const char* reason) {
  if (!playbackActive && currentState != STATE_PLAYBACK && currentState != STATE_AUTO) return;
  playbackActive = false;
  autoLoopEnabled = false;
  autoWaitingDwell = false;
  playbackStepStarted = false;
  motorStop(reason);
  servoStop("SILENT");
  if (currentState == STATE_PLAYBACK || currentState == STATE_AUTO) {
    transitionState(STATE_IDLE, reason);
  }
}

void startPlayback(bool loopAfter) {
  if (FLORA_MANUAL_ONLY && loopAfter) {
    Serial.println("[MANUAL ONLY] Playback berulang dinonaktifkan; gunakan PLAY_RECORD sekali.");
    return;
  }
  if (currentState != STATE_IDLE && currentState != STATE_MANUAL) {
    Serial.println("[PLAYBACK] Ditolak: sistem harus idle/manual.");
    return;
  }
  if (pumpActive || motorState != MOTOR_STOPPED || servoState != SERVO_STOPPED ||
      pendingMqttMotorDirection != MOTOR_STOPPED) {
    Serial.println("[PLAYBACK] Ditolak: matikan pompa dan hentikan semua gerak dulu.");
    return;
  }
  if (currentState == STATE_FIRE_EMERGENCY || currentState == STATE_ERROR) {
    Serial.println("[PLAYBACK] Ditolak: kondisi darurat/error aktif.");
    return;
  }
  if (recStepCount == 0) {
    Serial.println("[PLAYBACK] Tidak ada data Recording. Jalankan REC_START terlebih dahulu.");
    return;
  }

  if (mqttMotorCommandLocked || servoManualCommandLocked) {
    Serial.println("[PLAYBACK] Ditolak: tekan STOP motor/servo sebelum playback.");
    return;
  }

  autoLoopEnabled = loopAfter;
  if (!FLORA_MANUAL_ONLY && recordingNeedsMotorHoming() && (!isHomed || !positionValid || rehomingPending)) {
    Serial.println("[PLAYBACK] Posisi carriage perlu dipastikan -> menjalankan Homing dulu.");
    startHomingSequence(false, loopAfter ? POST_HOME_AUTO : POST_HOME_PLAYBACK);
    return;
  }

  motorStop("PRE_PLAY");
  servoStop("SILENT");
  playbackActive = true;
  playbackStepIndex = 0;
  playbackStepStarted = false;
  playbackStartedAt = millis();
  autoWaitingDwell = false;
  transitionState(loopAfter ? STATE_AUTO : STATE_PLAYBACK, loopAfter ? "MODE_AUTO" : "PLAY_RECORD");
  Serial.printf("[PLAYBACK] Mulai menjalankan %u langkah (loop=%s).\n",
                recStepCount, loopAfter ? "YES" : "NO");
}

void servicePlaybackAndAutoState() {
  unsigned long now = millis();

  if (playbackActive && now - playbackStartedAt >= FLORA_PLAYBACK_MAX_TOTAL_MS) {
    stopPlayback("MAX_TOTAL_DURATION");
    Serial.println("[PLAYBACK] Batas total 2 menit tercapai; semua gerak dihentikan.");
    return;
  }

  if (autoWaitingDwell) {
    if (now - autoDwellStartAt >= FLORA_AUTO_CYCLE_DWELL_MS) {
      autoWaitingDwell = false;
      startPlayback(true);
    }
    return;
  }

  if (!playbackActive || playbackStepIndex >= recStepCount) {
    if (autoLoopEnabled) {
      motorStop("CYCLE_END");
      servoStop("SILENT");
      autoWaitingDwell = true;
      autoDwellStartAt = now;
      Serial.println("[AUTO] Satu siklus selesai; jeda sebelum pengulangan berikutnya...");
    } else {
      stopPlayback("PLAYBACK_FINISHED");
    }
    return;
  }

  const RecordStep& step = recSteps[playbackStepIndex];
  if (!playbackStepStarted) {
    playbackStepStarted = true;
    playbackStepStartAt = now;
    Serial.printf("[PLAY] Langkah %u/%u: %s %s spd=%u%% dur=%lums\n",
                  playbackStepIndex + 1, recStepCount, actuatorName(step.actuator),
                  actionDirName(step.direction), step.speed, (unsigned long)step.durationMs);

    if (step.actuator == ACTUATOR_MOTOR) {
      MotorDirection md = (step.direction == DIR_LEFT) ? MOTOR_LEFT :
                          (step.direction == DIR_RIGHT) ? MOTOR_RIGHT : MOTOR_STOPPED;
      motorStart(md, step.speed, false);
    } else if (step.actuator == ACTUATOR_SERVO) {
      ServoDirection sd = (step.direction == DIR_LEFT) ? SERVO_LEFT :
                          (step.direction == DIR_RIGHT) ? SERVO_RIGHT : SERVO_STOPPED;
      servoRun(sd, step.speed);
    }
  }

  unsigned long safeStepDurationMs = step.durationMs;
  if (step.actuator == ACTUATOR_MOTOR) {
    safeStepDurationMs = min(safeStepDurationMs, (unsigned long)FLORA_MOTOR_MAX_CONTINUOUS_MS);
  } else if (step.actuator == ACTUATOR_SERVO) {
    safeStepDurationMs = min(safeStepDurationMs, (unsigned long)FLORA_SERVO_MAX_CONTINUOUS_MS);
  } else if (step.actuator == ACTUATOR_WAIT) {
    safeStepDurationMs = min(safeStepDurationMs, 30000UL);
  }

  if (now - playbackStepStartAt >= safeStepDurationMs) {
    if (step.stopAfter) {
      if (step.actuator == ACTUATOR_MOTOR) motorStop("STEP_END");
      else if (step.actuator == ACTUATOR_SERVO) servoStop("SILENT");
    }
    playbackStepIndex++;
    playbackStepStarted = false;
  }
}

// ============================================================================
// 13. INTEGRASI ESP32-CAM VIA ESP-NOW (DENGAN SEQUENCE ID)
// ============================================================================

void printMacAddress(const uint8_t* mac, char* output) {
  sprintf(output, "%02X:%02X:%02X:%02X:%02X:%02X",
          mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

void triggerCameraCapture(bool enterScanState) {
  unsigned long now = millis();
  if (now - lastCaptureSentAt < FLORA_CAPTURE_COOLDOWN_MS) {
    Serial.println("[SCAN] Perintah capture diabaikan (cooldown aktif).");
    return;
  }
  if (currentState == STATE_FIRE_EMERGENCY || currentState == STATE_ERROR) {
    Serial.println("[SCAN] Capture ditolak saat kondisi darurat/error.");
    return;
  }

  // Hentikan carriage & servo agar pengambilan gambar stabil
  motorStop("PRE_CAPTURE");
  servoStop("SILENT");

  lastCaptureSentAt = now;
  captureSequenceId++;
  CaptureRequestPacket req = { PACKET_CAPTURE_REQUEST, captureSequenceId };

  const uint8_t* target = hasLearnedCamMac ? targetCamMac : ESP32_CAM_MAC;
  if (!esp_now_is_peer_exist(target)) {
    esp_now_peer_info_t peer = {};
    memcpy(peer.peer_addr, target, 6);
    peer.channel = 0;
    peer.encrypt = false;
    peer.ifidx = WIFI_IF_STA;
    esp_now_add_peer(&peer);
  }
  esp_err_t resUni = esp_now_send(target, (const uint8_t*)&req, sizeof(req));

  const uint8_t BROADCAST_MAC[] = { 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF };
  if (!esp_now_is_peer_exist(BROADCAST_MAC)) {
    esp_now_peer_info_t bcast = {};
    memcpy(bcast.peer_addr, BROADCAST_MAC, 6);
    bcast.channel = 0;
    bcast.encrypt = false;
    bcast.ifidx = WIFI_IF_STA;
    esp_now_add_peer(&bcast);
  }
  esp_err_t resBcast = esp_now_send(BROADCAST_MAC, (const uint8_t*)&req, sizeof(req));

  if (resUni == ESP_OK || resBcast == ESP_OK) {
    captureStatus = "SENT_WAITING";
    if (enterScanState) {
      preScanState = (currentState == STATE_SCANNING) ? STATE_IDLE : currentState;
      scanStartedAt = now;
      transitionState(STATE_SCANNING, "CAPTURE_REQUEST");
    }
  } else {
    captureStatus = "SEND_FAILED";
  }

  telemetryDirty = true;
  Serial.printf("[ESP-NOW] Capture seq #%lu dikirim (Unicast=%s, Broadcast=%s)\n",
                (unsigned long)captureSequenceId,
                resUni == ESP_OK ? "OK" : "ERR",
                resBcast == ESP_OK ? "OK" : "ERR");
}

void serviceScanningState() {
  if (newVisionReady || newImageReady) {
    captureStatus = "SUCCESS";
    transitionState(preScanState == STATE_SCANNING ? STATE_IDLE : preScanState, "SCAN_RECEIVED");
    return;
  }
  if (millis() - scanStartedAt >= FLORA_SCAN_TIMEOUT_MS) {
    captureStatus = "TIMEOUT";
    Serial.println("[SCAN] Timeout menunggu respon ESP32-CAM.");
    transitionState(preScanState == STATE_SCANNING ? STATE_IDLE : preScanState, "SCAN_TIMEOUT");
  }
}

void processVisionResult(const uint8_t* data, int len) {
  if (len != (int)sizeof(VisionResultPacket)) return;
  VisionResultPacket packet;
  memcpy(&packet, data, sizeof(packet));

  visionAvailable = true;
  visionScanNumber = packet.scanNumber;
  strncpy(visionPrediction, packet.visionClass, sizeof(visionPrediction) - 1);
  visionPrediction[sizeof(visionPrediction) - 1] = '\0';
  visionConfidence = packet.confidence;
  visionHealthy = packet.healthy;
  visionPowdery = packet.powdery;
  visionRust = packet.rust;
  captureStatus = "SUCCESS";
  newVisionReady = true;
}

void processImageStart(const uint8_t* data, int len) {
  if (len != (int)sizeof(ImageStartPacket)) return;
  ImageStartPacket packet;
  memcpy(&packet, data, sizeof(packet));

  if (packet.imageSize == 0 || packet.imageSize > MAX_IMAGE_SIZE) {
    receivingImage = false;
    return;
  }
  if (imageBuffer != nullptr) {
    free(imageBuffer);
    imageBuffer = nullptr;
  }
  imageBuffer = (uint8_t*)malloc(packet.imageSize);
  if (imageBuffer == nullptr) {
    receivingImage = false;
    return;
  }
  currentImageSize = packet.imageSize;
  imageScanNumber = packet.scanNumber;
  expectedChunks = packet.totalChunks;
  receivedChunks = 0;
  receivingImage = true;
  imageReady = false;
  newImageReady = false;
}

void processImageChunk(const uint8_t* data, int len) {
  if (!receivingImage || imageBuffer == nullptr) return;
  ImageChunkPacket packet;
  memset(&packet, 0, sizeof(packet));
  int copyLength = len > (int)sizeof(packet) ? (int)sizeof(packet) : len;
  memcpy(&packet, data, copyLength);

  if (packet.scanNumber != imageScanNumber) return;
  if (packet.chunkIndex >= expectedChunks) return;
  if (packet.dataLength > IMAGE_CHUNK_SIZE) return;

  uint32_t offset = (uint32_t)packet.chunkIndex * IMAGE_CHUNK_SIZE;
  if (offset + packet.dataLength > currentImageSize) return;

  memcpy(imageBuffer + offset, packet.data, packet.dataLength);
  receivedChunks++;
}

void processImageEnd(const uint8_t* data, int len) {
  if (len != (int)sizeof(ImageEndPacket)) return;
  ImageEndPacket packet;
  memcpy(&packet, data, sizeof(packet));
  if (packet.scanNumber != imageScanNumber) return;

  receivingImage = false;
  if (receivedChunks == expectedChunks && currentImageSize > 4 && imageBuffer != nullptr) {
    bool jpegHeader = (imageBuffer[0] == 0xFF && imageBuffer[1] == 0xD8);
    bool jpegFooter = (imageBuffer[currentImageSize - 2] == 0xFF && imageBuffer[currentImageSize - 1] == 0xD9);
    if (jpegHeader && jpegFooter) {
      imageReady = true;
      newImageReady = true;
      captureStatus = "SUCCESS";
      Serial.printf("[IMAGE] JPEG valid diterima (%u bytes)\n", (unsigned int)currentImageSize);
      return;
    }
  }
  imageReady = false;
  newImageReady = false;
}

void onEspNowReceive(const esp_now_recv_info_t* info, const uint8_t* incomingData, int len) {
  if (incomingData == nullptr || len <= 0) return;

  if (info != nullptr && info->src_addr != nullptr) {
    memcpy(targetCamMac, info->src_addr, 6);
    hasLearnedCamMac = true;
    printMacAddress(info->src_addr, esp32CamMac);
    if (!esp_now_is_peer_exist(targetCamMac)) {
      esp_now_peer_info_t peer = {};
      memcpy(peer.peer_addr, targetCamMac, 6);
      peer.channel = 0;
      peer.encrypt = false;
      peer.ifidx = WIFI_IF_STA;
      esp_now_add_peer(&peer);
    }
  }

  switch (incomingData[0]) {
    case PACKET_RESULT:      processVisionResult(incomingData, len); break;
    case PACKET_IMAGE_START: processImageStart(incomingData, len);   break;
    case PACKET_IMAGE_CHUNK: processImageChunk(incomingData, len);   break;
    case PACKET_IMAGE_END:   processImageEnd(incomingData, len);     break;
  }
}

void initESPNow() {
  if (esp_now_init() != ESP_OK) {
    Serial.println("[ESP-NOW] Inisialisasi GAGAL!");
    return;
  }
  esp_now_register_recv_cb(onEspNowReceive);

  esp_now_peer_info_t cameraPeer = {};
  memcpy(cameraPeer.peer_addr, ESP32_CAM_MAC, sizeof(ESP32_CAM_MAC));
  cameraPeer.channel = 0;
  cameraPeer.encrypt = false;
  cameraPeer.ifidx = WIFI_IF_STA;
  if (!esp_now_is_peer_exist(ESP32_CAM_MAC)) {
    esp_now_add_peer(&cameraPeer);
  }
  Serial.printf("[ESP-NOW] Siap | MAC: %s | WiFi Ch: %d\n", WiFi.macAddress().c_str(), WiFi.channel());
}

// ============================================================================
// 14. JARINGAN WI-FI & MQTT NON-BLOCKING (FLORA v2 DASHBOARD)
// ============================================================================

void serviceWiFi() {
  if (WiFi.status() == WL_CONNECTED) {
    if (!wifiEverConnected) {
      wifiEverConnected = true;
      Serial.printf("[WIFI] CONNECTED | IP: %s | Ch: %d\n",
                    WiFi.localIP().toString().c_str(), WiFi.channel());
    }
    return;
  }

  if (wifiEverConnected) {
    wifiEverConnected = false;
    if (currentState == STATE_RECORDING) stopRecordingMode();
    if (playbackActive) stopPlayback("WIFI_LOST");
    if (mqttMotorLeaseActive) {
      motorStop("WIFI_LOST");
      mqttMotorCommandLocked = true;
    }
  }

  unsigned long now = millis();
  if (lastWifiAttemptAt == 0 || now - lastWifiAttemptAt >= FLORA_WIFI_RETRY_INTERVAL_MS) {
    lastWifiAttemptAt = now;
    WiFi.mode(WIFI_STA);
    WiFi.begin(FLORA_WIFI_SSID, FLORA_WIFI_PASSWORD);
    Serial.printf("[WIFI] Menghubungkan ke SSID '%s'...\n", FLORA_WIFI_SSID);
  }
}

void serviceMQTT() {
  if (WiFi.status() != WL_CONNECTED) return;

  if (mqttClient.connected()) {
    mqttClient.loop();
    return;
  }

  if (mqttMotorLeaseActive) {
    motorStop("MQTT_LOST");
    mqttMotorCommandLocked = true;
  }
  if (currentState == STATE_RECORDING) stopRecordingMode();
  if (playbackActive) stopPlayback("MQTT_LOST");

  unsigned long now = millis();
  if (lastMqttAttemptAt != 0 && now - lastMqttAttemptAt < FLORA_MQTT_RETRY_INTERVAL_MS) {
    return;
  }
  lastMqttAttemptAt = now;

  String clientId = "florav2-esp32-";
  String mac = WiFi.macAddress();
  mac.replace(":", "");
  clientId += mac;

  Serial.printf("[MQTT] Menghubungkan ke %s:%d...\n", FLORA_MQTT_HOST, FLORA_MQTT_PORT);
  bool ok = mqttClient.connect(
    clientId.c_str(),
    FLORA_MQTT_USERNAME,
    FLORA_MQTT_PASSWORD,
    FLORA_MQTT_STATUS_TOPIC,
    0,
    true,
    "offline"
  );

  if (ok) {
    Serial.println("[MQTT] CONNECTED KE EMQX!");
    mqttClient.publish(FLORA_MQTT_STATUS_TOPIC, "online", true);
    mqttClient.subscribe(FLORA_MQTT_CONTROL_TOPIC, 1);
    telemetryDirty = true;
    if (flameDetected) {
      publishAlertMQTT("FIRE_DETECTED", fireDirection);
    }
  } else {
    Serial.printf("[MQTT] Gagal konek (state=%d). Retry non-blocking.\n", mqttClient.state());
  }
}

void publishTelemetryMQTT(bool force) {
  if (!mqttClient.connected()) return;
  unsigned long now = millis();
  if (force && now - lastForcedPublishAt < FLORA_MQTT_PUBLISH_MIN_GAP_MS) return;
  if (force) lastForcedPublishAt = now;

  const PlantRuntime& activeSoil = plantRuntime[activePlantIndex];
  const char* tempLvl = classifyThreeLevel(currentTemperature, FLORA_TEMP_LOW_MAX_C, FLORA_TEMP_HIGH_MIN_C, dhtReadingValid);
  const char* humLvl = classifyThreeLevel(currentHumidity, FLORA_HUMIDITY_LOW_MAX, FLORA_HUMIDITY_HIGH_MIN, dhtReadingValid);
  const char* soilLvl = classifyThreeLevel(activeSoil.soilMoisture, FLORA_SOIL_LOW_MAX_PERCENT, FLORA_SOIL_HIGH_MIN_PERCENT, activeSoil.soilValid);

  String payload;
  payload.reserve(1400);
  payload += "{\"system_name\":\"FLORA v2\",";
  payload += "\"fsm_state\":\"" + String(fsmStateName(currentState)) + "\",";
  payload += "\"error_reason\":\"" + String(errorReason) + "\",";
  payload += "\"virtual_pos_ms\":" + String(virtualPosMs) + ",";
  payload += "\"virtual_pos_pct\":" + String(getVirtualPosPct(), 1) + ",";
  payload += "\"max_travel_ms\":" + String(maxTravelMs) + ",";
  payload += "\"is_homed\":" + String(isHomed ? "true" : "false") + ",";
  payload += "\"position_valid\":" + String(positionValid ? "true" : "false") + ",";
  payload += "\"rehoming_pending\":" + String(rehomingPending ? "true" : "false") + ",";
  payload += "\"homing_status\":\"" + String(homingStatus) + "\",";

  payload += "\"motor_state\":\"" + String(motorDirName(motorState)) + "\",";
  payload += "\"motor_speed\":" + String(motorSpeedPct) + ",";
  payload += "\"motor_last_command\":\"" + String(lastMotorCommand) + "\",";
  payload += "\"motor_command_result\":\"" + String(motorCommandResult) + "\",";
  payload += "\"motor_command_locked\":" + String(mqttMotorCommandLocked ? "true" : "false") + ",";
  payload += "\"limit_left\":" + String(isLimitLeftActive() ? "true" : "false") + ",";
  payload += "\"limit_right\":" + String(isLimitRightActive() ? "true" : "false") + ",";

  payload += "\"servo_state\":\"" + String(servoDirName(servoState)) + "\",";
  payload += "\"servo_speed\":" + String(servoSpeedPct) + ",";
  payload += "\"servo_command_locked\":" + String(servoManualCommandLocked ? "true" : "false") + ",";
  payload += "\"servo_offset_ms\":" + String(servoEstimatedOffsetMs) + ",";
  payload += "\"servo_calibrated\":" + String(servoCalibrated ? "true" : "false") + ",";

  payload += "\"temperature\":";
  payload += dhtReadingValid ? String(currentTemperature, 2) : "null";
  payload += ",\"temperature_status\":\"" + String(tempLvl) + "\",";
  payload += "\"humidity\":";
  payload += dhtReadingValid ? String(currentHumidity, 2) : "null";
  payload += ",\"humidity_status\":\"" + String(humLvl) + "\",";

  payload += "\"active_plant_index\":" + String(activePlantIndex) + ",";
  payload += "\"soil_raw\":" + String(activeSoil.soilRaw) + ",";
  payload += "\"soil_moisture\":";
  payload += activeSoil.soilValid ? String(activeSoil.soilMoisture, 2) : "null";
  payload += ",\"soil_status\":\"" + String(soilLvl) + "\",";

  payload += "\"plants\":[";
  for (uint8_t i = 0; i < plantCount; i++) {
    if (i > 0) payload += ",";
    const PlantSlot& s = plantSlots[i];
    const PlantRuntime& r = plantRuntime[i];
    float xPct = (maxTravelMs > 0) ? constrain(((float)s.virtualXMs / (float)maxTravelMs) * 100.0f, 0.0f, 100.0f) : 0.0f;
    payload += "{\"id\":" + String(i) + ",";
    payload += "\"virtual_x_ms\":" + String(s.virtualXMs) + ",";
    payload += "\"virtual_x_pct\":" + String(xPct, 1) + ",";
    payload += "\"soil_moisture\":";
    payload += r.soilValid ? String(r.soilMoisture, 1) : "null";
    payload += ",\"soil_status\":\"" + String(classifyThreeLevel(r.soilMoisture, s.moistureThreshold, FLORA_SOIL_HIGH_MIN_PERCENT, r.soilValid)) + "\",";
    payload += "\"threshold_pct\":" + String(s.moistureThreshold, 0) + "}";
  }
  payload += "],";

  payload += "\"pump_active\":" + String(pumpActive ? "true" : "false") + ",";
  payload += "\"auto_watering_enabled\":false,";
  payload += "\"watering_status\":\"" + String(currentState == STATE_WATERING ? "WATERING" : (pumpActive ? "MANUAL_ON" : "STANDBY")) + "\",";

  payload += "\"fire_detected\":" + String(flameDetected ? "true" : "false") + ",";
  payload += "\"fire_emergency_latched\":" + String(fireEmergencyLatched ? "true" : "false") + ",";
  payload += "\"fire_direction\":\"" + String(fireDirection) + "\",";
  payload += "\"fire_channels\":[";
  for (int i = 0; i < 5; i++) {
    if (i > 0) payload += ",";
    payload += flameChannels[i] ? "true" : "false";
  }
  payload += "],";

  payload += "\"recording_active\":" + String(currentState == STATE_RECORDING ? "true" : "false") + ",";
  payload += "\"recording_steps\":" + String(recStepCount) + ",";
  payload += "\"recording_capacity\":" + String(FLORA_MAX_RECORD_STEPS) + ",";
  payload += "\"playback_active\":" + String(playbackActive ? "true" : "false") + ",";
  payload += "\"playback_step\":" + String(playbackActive ? (playbackStepIndex + 1) : 0) + ",";
  payload += "\"auto_mode\":" + String(currentState == STATE_AUTO ? "true" : "false") + ",";
  payload += "\"auto_loop\":" + String(autoLoopEnabled ? "true" : "false") + ",";

  payload += "\"capture_status\":\"" + String(captureStatus) + "\",";
  payload += "\"capture_seq_id\":" + String(captureSequenceId) + ",";
  payload += "\"vision_connected\":" + String(visionAvailable ? "true" : "false") + ",";
  payload += "\"vision_scan\":" + String(visionScanNumber) + ",";
  payload += "\"vision_prediction\":\"" + String(visionPrediction) + "\",";
  payload += "\"vision_confidence\":" + String(visionConfidence, 2) + ",";
  payload += "\"uptime_seconds\":" + String(millis() / 1000UL);
  payload += "}";

  mqttClient.publish(FLORA_MQTT_TELEMETRY_TOPIC, payload.c_str());
}

void publishVisionMQTT() {
  if (!mqttClient.connected() || !visionAvailable) return;
  String payload;
  payload.reserve(320);
  payload += "{\"system_name\":\"FLORA v2\",";
  payload += "\"scan\":" + String(visionScanNumber) + ",";
  payload += "\"vision_scan\":" + String(visionScanNumber) + ",";
  payload += "\"prediction\":\"" + String(visionPrediction) + "\",";
  payload += "\"vision_prediction\":\"" + String(visionPrediction) + "\",";
  payload += "\"confidence\":" + String(visionConfidence, 2) + ",";
  payload += "\"vision_confidence\":" + String(visionConfidence, 2) + ",";
  payload += "\"healthy\":" + String(visionHealthy, 2) + ",";
  payload += "\"powdery\":" + String(visionPowdery, 2) + ",";
  payload += "\"rust\":" + String(visionRust, 2) + ",";
  payload += "\"vision_connected\":true,";
  payload += "\"image_ready\":" + String(imageReady ? "true" : "false") + ",";
  payload += "\"image_size\":" + String(currentImageSize) + "}";
  mqttClient.publish(FLORA_MQTT_VISION_TOPIC, payload.c_str());
}

void publishAlertMQTT(const char* alertType, const char* detail) {
  if (!mqttClient.connected()) return;
  String payload;
  payload.reserve(280);
  payload += "{\"system_name\":\"FLORA v2\",";
  payload += "\"alert\":\"" + String(alertType) + "\",";
  payload += "\"fire_detected\":" + String(flameDetected ? "true" : "false") + ",";
  payload += "\"fire_direction\":\"" + String(detail) + "\",";
  payload += "\"fire_channels\":[";
  for (int i = 0; i < 5; i++) {
    if (i > 0) payload += ",";
    payload += flameChannels[i] ? "true" : "false";
  }
  payload += "],\"fsm_state\":\"" + String(fsmStateName(currentState)) + "\"}";
  mqttClient.publish(FLORA_MQTT_ALERT_TOPIC, payload.c_str());
}

bool publishImageMQTT() {
  if (!mqttClient.connected() || !imageReady || imageBuffer == nullptr || currentImageSize == 0) return false;

  if (!mqttClient.beginPublish(FLORA_MQTT_IMAGE_TOPIC, currentImageSize, false)) return false;
  size_t remaining = currentImageSize;
  size_t offset = 0;
  bool ok = true;
  while (remaining > 0 && mqttClient.connected()) {
    size_t chunk = remaining > 512 ? 512 : remaining;
    if (mqttClient.write(imageBuffer + offset, chunk) != chunk) {
      ok = false;
      break;
    }
    offset += chunk;
    remaining -= chunk;
  }
  if (!ok || !mqttClient.endPublish()) return false;
  Serial.printf("[MQTT] JPEG %u bytes dikirim ke %s.\n", (unsigned int)currentImageSize, FLORA_MQTT_IMAGE_TOPIC);
  return true;
}

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  if (String(topic) != FLORA_MQTT_CONTROL_TOPIC || length == 0) return;

  char msg[128];
  size_t copyLen = length < sizeof(msg) - 1 ? length : sizeof(msg) - 1;
  memcpy(msg, payload, copyLen);
  msg[copyLen] = '\0';

  // Normalisasi jika payload JSON: {"command":"..."} atau {"cmd":"...","value":50}
  String raw = String(msg);
  raw.trim();
  if (raw.startsWith("{")) {
    String extracted = "";
    int keyIdx = raw.indexOf("\"command\"");
    if (keyIdx == -1) keyIdx = raw.indexOf("\"cmd\"");
    if (keyIdx == -1) keyIdx = raw.indexOf("\"action\"");
    if (keyIdx != -1) {
      int colon = raw.indexOf(':', keyIdx);
      int q1 = raw.indexOf('"', colon + 1);
      int q2 = raw.indexOf('"', q1 + 1);
      if (q1 != -1 && q2 != -1) {
        extracted = raw.substring(q1 + 1, q2);
      }
    }
    int valIdx = raw.indexOf("\"value\"");
    if (valIdx != -1 && extracted.length() > 0) {
      int colon = raw.indexOf(':', valIdx);
      int endPos = raw.indexOf(',', colon + 1);
      if (endPos == -1) endPos = raw.indexOf('}', colon + 1);
      if (endPos != -1) {
        String numStr = raw.substring(colon + 1, endPos);
        numStr.trim();
        extracted += " " + numStr;
      }
    }
    if (extracted.length() > 0) raw = extracted;
  }

  executeCommand(raw.c_str(), true);
}

// ============================================================================
// 15. INTERFACE PERINTAH TERPADU (SERIAL MONITOR & MQTT)
// ============================================================================

void printHelpMenu() {
  Serial.println();
  Serial.println("================ FLORA v2 COMMANDS ================");
  Serial.println("Motor Manual : LEFT (L) | RIGHT (R) | STOP (S)");
  Serial.println("Servo Manual : SERVO_LEFT | SERVO_RIGHT | SERVO_STOP");
  Serial.println("               SERVO_SPEED <0-100> | SERVO_STATUS");
  Serial.println("Record       : REC_START | REC_STOP | SAVE_RECORD | DELETE_RECORD");
  Serial.println("Playback     : PLAY_RECORD (1x) | STOP_PLAYBACK");
  Serial.println("Mode loop, homing, siram otomatis: DINONAKTIFKAN");
  Serial.println("Kalibrasi    : SHOW_POSITION | SAVE_CENTER | SAVE_PLANT <0-4>");
  Serial.println("Pompa & Cam  : PUMP_ON (maks 5 dtk) | PUMP_OFF | CAPTURE (F)");
  Serial.println("Sistem       : STATUS | HELP | ESTOP | CLEAR_EMERGENCY | RESET");
  Serial.println("Diagnostik   : D (sensor) | K (limit) | P (polaritas)");
  Serial.println("               C (soil kering) | W (soil basah) | 1/2 (DHT11/22) | 5/3 (5V/3.3V)");
  Serial.println("===================================================");
}

void printSystemStatus() {
  const PlantRuntime& activeSoil = plantRuntime[activePlantIndex];
  Serial.println();
  Serial.println("================ FLORA v2 STATUS ================");
  Serial.printf("FSM State    : %s (Error: %s)\n", fsmStateName(currentState), errorReason);
  Serial.printf("Wi-Fi / MQTT : %s | %s\n",
                WiFi.status() == WL_CONNECTED ? "CONNECTED" : "OFFLINE",
                mqttClient.connected() ? "CONNECTED" : "OFFLINE");
  Serial.printf("Virtual Pos  : %ld ms (%.1f%%) | MaxSpan: %lu ms | Homed: %s (%s)\n",
                virtualPosMs, getVirtualPosPct(), (unsigned long)maxTravelMs,
                isHomed ? "YES" : "NO", homingStatus);
  Serial.printf("Motor        : %s (Speed=%u%%, Result=%s)\n",
                motorDirName(motorState), motorSpeedPct, motorCommandResult);
  Serial.printf("Limit Switch : Kiri=%s (RAW=%d) | Kanan=%s (RAW=%d) | Polaritas=%s\n",
                isLimitLeftActive() ? "ACTIVE" : "FREE", digitalRead(LIMIT_LEFT_PIN),
                isLimitRightActive() ? "ACTIVE" : "FREE", digitalRead(LIMIT_RIGHT_PIN),
                limitActiveLevel == LOW ? "Active-LOW" : "Active-HIGH");
  Serial.printf("Servo 360    : %s | Speed=%u%% | Est.Offset=%ld ms | Calibrated=%s\n",
                servoDirName(servoState), servoSpeedPct, servoEstimatedOffsetMs,
                servoCalibrated ? "YES" : "NO");
  Serial.printf("DHT (%s)   : %.2f C | %.2f %% (Valid=%s)\n",
                dhtType == DHT22 ? "DHT22" : "DHT11", currentTemperature, currentHumidity,
                dhtReadingValid ? "YES" : "NO");
  Serial.printf("Soil Aktif#%u : RAW=%d | %.1f%% (Valid=%s) | Pump=%s\n",
                activePlantIndex + 1, activeSoil.soilRaw, activeSoil.soilMoisture,
                activeSoil.soilValid ? "YES" : "NO", pumpActive ? "ON" : "OFF");
  Serial.printf("Flame 5-Ch   : %s | Dir=%s [FL:%d L:%d C:%d R:%d FR:%d]\n",
                flameDetected ? "ALERT!" : "CLEAR", fireDirection,
                flameChannels[0], flameChannels[1], flameChannels[2], flameChannels[3], flameChannels[4]);
  Serial.printf("Recording    : %u/%u langkah | Playback=%s | AutoLoop=%s\n",
                recStepCount, FLORA_MAX_RECORD_STEPS,
                playbackActive ? "RUNNING" : "IDLE", autoLoopEnabled ? "ON" : "OFF");
  Serial.printf("ESP32-CAM    : %s | LastScan=#%lu (%s %.1f%%)\n",
                captureStatus, (unsigned long)visionScanNumber, visionPrediction, visionConfidence);
  Serial.println("=================================================");
}

void executeCommand(const char* rawCmd, bool fromMqtt) {
  String cmd = String(rawCmd);
  cmd.trim();
  if (cmd.length() == 0) return;

  String upper = cmd;
  upper.toUpperCase();

  // --- Prioritas Tertinggi: Darurat & Reset ---
  if (upper == "ESTOP") {
    emergencyStopAll("USER_ESTOP");
    if (currentState != STATE_FIRE_EMERGENCY && currentState != STATE_ERROR) {
      transitionState(STATE_IDLE, "ESTOP");
    }
    return;
  }

  if (upper == "RESET") {
    Serial.println("[SYS] Restart ESP32...");
    emergencyStopAll("SYSTEM_RESET");
    delay(150);
    ESP.restart();
    return;
  }

  if (upper == "CLEAR_EMERGENCY") {
    if (flameDetected) {
      Serial.println("[SAFETY] Ditolak: sensor flame masih mendeteksi api!");
      return;
    }
    fireEmergencyLatched = false;
    fireDemoPumpDone = false;
    snprintf(errorReason, sizeof(errorReason), "NONE");
    rehomingPending = true;
    positionValid = false;
    transitionState(STATE_IDLE, "EMERGENCY_CLEARED");
    Serial.println("[SAFETY] Darurat dibersihkan. Periksa area, lalu gunakan kontrol manual atau playback satu kali.");
    return;
  }

  // --- Perintah Baca Status (selalu aman) ---
  if (upper == "STATUS") { printSystemStatus(); return; }
  if (upper == "HELP")   { printHelpMenu(); return; }
  if (upper == "SERVO_STATUS") {
    Serial.printf("[SERVO] State=%s | Speed=%u%% | Est.Offset=%ld ms | Calibrated=%s\n",
                  servoDirName(servoState), servoSpeedPct, servoEstimatedOffsetMs,
                  servoCalibrated ? "YES" : "NO");
    return;
  }
  if (upper == "SHOW_RECORD") { printRecordingSteps(); return; }
  if (upper == "SHOW_POSITION") {
    Serial.printf("[POS] VirtualX=%ld ms (%.1f%%) | MaxTravel=%lu ms | Homed=%s | Valid=%s | Rehome=%s\n",
                  virtualPosMs, getVirtualPosPct(), (unsigned long)maxTravelMs,
                  isHomed ? "YES" : "NO", positionValid ? "YES" : "NO", rehomingPending ? "YES" : "NO");
    return;
  }

  // --- Blokir kontrol aktuator jika masih darurat / error ---
  if (currentState == STATE_FIRE_EMERGENCY || currentState == STATE_ERROR) {
    if (upper == "STOP" || upper == "S") {
      emergencyStopAll("STOP_IN_EMERGENCY");
    } else {
      Serial.printf("[SAFETY] Perintah '%s' ditolak saat %s. Kirim CLEAR_EMERGENCY atau RESET.\n",
                    upper.c_str(), fsmStateName(currentState));
    }
    return;
  }

  // --- Motor Manual ---
  if (upper == "LEFT" || upper == "L") {
    if (currentState == STATE_PLAYBACK || currentState == STATE_AUTO) stopPlayback("MANUAL_OVERRIDE");
    if (fromMqtt) {
      requestMqttMotorDirection(MOTOR_LEFT);
    } else {
      lastMotorCommand = "LEFT";
      if (currentState != STATE_RECORDING) transitionState(STATE_MANUAL, "SERIAL_LEFT");
      motorStart(MOTOR_LEFT, 100, false);
    }
    return;
  }
  if (upper == "RIGHT" || upper == "R") {
    if (currentState == STATE_PLAYBACK || currentState == STATE_AUTO) stopPlayback("MANUAL_OVERRIDE");
    if (fromMqtt) {
      requestMqttMotorDirection(MOTOR_RIGHT);
    } else {
      lastMotorCommand = "RIGHT";
      if (currentState != STATE_RECORDING) transitionState(STATE_MANUAL, "SERIAL_RIGHT");
      motorStart(MOTOR_RIGHT, 100, false);
    }
    return;
  }
  if (upper == "STOP" || upper == "S") {
    lastMotorCommand = "STOP";
    mqttMotorCommandLocked = false;
    if (currentState == STATE_PLAYBACK || currentState == STATE_AUTO) {
      stopPlayback("USER_STOP");
    } else {
      motorStop("USER_STOP");
      if (currentState == STATE_MANUAL && servoState == SERVO_STOPPED && !pumpActive) {
        transitionState(STATE_IDLE, "MOTOR_STOPPED");
      }
    }
    return;
  }

  // --- Servo Manual ---
  if (upper == "SERVO_LEFT") {
    if (servoManualCommandLocked) {
      Serial.println("[SERVO] Batas durasi tercapai; kirim SERVO_STOP sebelum mulai lagi.");
      return;
    }
    if (currentState == STATE_PLAYBACK || currentState == STATE_AUTO) stopPlayback("SERVO_MANUAL_OVERRIDE");
    if (currentState != STATE_RECORDING) transitionState(STATE_MANUAL, "SERVO_LEFT");
    servoTimedMoveActive = false;
    servoRun(SERVO_LEFT, servoSpeedPct);
    if (servoState == SERVO_LEFT) {
      const unsigned long now = millis();
      if (!servoManualLeaseActive) servoManualStartedAt = now;
      servoManualLeaseActive = true;
      servoManualLastCommandAt = now;
    }
    return;
  }
  if (upper == "SERVO_RIGHT") {
    if (servoManualCommandLocked) {
      Serial.println("[SERVO] Batas durasi tercapai; kirim SERVO_STOP sebelum mulai lagi.");
      return;
    }
    if (currentState == STATE_PLAYBACK || currentState == STATE_AUTO) stopPlayback("SERVO_MANUAL_OVERRIDE");
    if (currentState != STATE_RECORDING) transitionState(STATE_MANUAL, "SERVO_RIGHT");
    servoTimedMoveActive = false;
    servoRun(SERVO_RIGHT, servoSpeedPct);
    if (servoState == SERVO_RIGHT) {
      const unsigned long now = millis();
      if (!servoManualLeaseActive) servoManualStartedAt = now;
      servoManualLeaseActive = true;
      servoManualLastCommandAt = now;
    }
    return;
  }
  if (upper == "SERVO_STOP") {
    servoManualCommandLocked = false;
    if (currentState == STATE_PLAYBACK || currentState == STATE_AUTO) {
      stopPlayback("USER_SERVO_STOP");
    } else {
      servoStop("USER_SERVO_STOP");
    }
    if (currentState == STATE_MANUAL && motorState == MOTOR_STOPPED && !pumpActive) {
      transitionState(STATE_IDLE, "SERVO_STOPPED");
    }
    return;
  }
  if (upper.startsWith("SERVO_SPEED ")) {
    int spd = upper.substring(12).toInt();
    servoSpeedPct = (uint8_t)constrain(spd, 0, 100);
    Serial.printf("[SERVO] Kecepatan diatur ke %u%%\n", servoSpeedPct);
    if (servoState != SERVO_STOPPED) {
      servoRun(servoState, servoSpeedPct);
    }
    telemetryDirty = true;
    return;
  }
  // Perekaman dan playback satu kali hanya aktif lewat tombol web/serial yang dipilih pengguna.
  if (upper == "REC_START") { startRecordingMode(); return; }
  if (upper == "REC_STOP") { stopRecordingMode(); return; }
  if (upper == "SAVE_RECORD") {
    if (currentState == STATE_RECORDING) {
      Serial.println("[REC] Hentikan recording sebelum menyimpan.");
    } else {
      saveRecordingToPrefs();
    }
    return;
  }
  if (upper == "DELETE_RECORD") {
    if (currentState == STATE_RECORDING || currentState == STATE_PLAYBACK) {
      Serial.println("[REC] Hentikan recording/playback sebelum menghapus rekaman.");
    } else {
      deleteRecordingFromPrefs();
    }
    return;
  }
  if (upper == "PLAY_RECORD") { startPlayback(false); return; }

  // Mode loop, homing, servo home, dan siklus siram tetap dinonaktifkan.
  if (upper == "SERVO_HOME" || upper == "HOME" || upper == "AUTO_CALIBRATE" ||
      upper == "MODE_AUTO" || upper == "MODE_AUTO_LOOP" || upper.startsWith("WATER_PLANT ")) {
    Serial.printf("[MANUAL ONLY] Perintah '%s' dinonaktifkan; gunakan kontrol manual.", upper.c_str());
    Serial.println();
    return;
  }

  // --- Teach & Playback hanya mempertahankan perintah STOP ---
  if (upper == "STOP_PLAYBACK" || upper == "STOP_AUTO") { stopPlayback("USER_STOP_AUTO"); return; }

  // --- Referensi manual & koordinat tanaman (tanpa menggerakkan aktuator) ---
  if (upper == "SAVE_CENTER") {
    servoStop("SAVE_CENTER");
    servoEstimatedOffsetMs = 0;
    servoCalibrated = true;
    saveCalibrationToPrefs();
    Serial.println("[CAL] Titik referensi estimasi servo (SAVE_CENTER) disimpan.");
    return;
  }
  if (upper.startsWith("SAVE_PLANT ")) {
    int idx = upper.substring(11).toInt();
    if (idx >= 0 && idx < FLORA_MAX_PLANTS) {
      if (idx >= plantCount) plantCount = idx + 1;
      plantSlots[idx].active = 1;
      plantSlots[idx].virtualXMs = (uint32_t)max(0L, virtualPosMs);
      savePlantsToPrefs();
      telemetryDirty = true;
      Serial.printf("[CAL] Koordinat Tanaman #%d disimpan di X = %ld ms.\n", idx + 1, virtualPosMs);
    }
    return;
  }

  // --- Pompa & Penyiraman ---
  if (upper == "PUMP_ON") {
    if ((currentState != STATE_IDLE && currentState != STATE_MANUAL) || pumpActive ||
        motorState != MOTOR_STOPPED || servoState != SERVO_STOPPED ||
        pendingMqttMotorDirection != MOTOR_STOPPED) {
      Serial.printf("[PUMP] Uji pompa ditolak: sistem sibuk (%s) atau aktuator lain masih bergerak.\n",
                    fsmStateName(currentState));
      return;
    }
    if (currentState == STATE_IDLE) transitionState(STATE_MANUAL, "PUMP_ON");
    pumpOn(true);
    return;
  }
  if (upper == "PUMP_OFF") {
    pumpOff();
    if (currentState == STATE_MANUAL && motorState == MOTOR_STOPPED && servoState == SERVO_STOPPED) {
      transitionState(STATE_IDLE, "PUMP_OFF");
    }
    return;
  }
  // --- Kamera ESP32-CAM ---
  if (upper == "CAPTURE" || upper == "F" || (fromMqtt && upper == "C")) {
    if (currentState == STATE_RECORDING || currentState == STATE_PLAYBACK || currentState == STATE_AUTO) {
      Serial.println("[CAMERA] Selesaikan recording/playback sebelum mengambil gambar.");
      return;
    }
    triggerCameraCapture(true);
    return;
  }

  // --- Perintah Diagnostik Serial (Kompatibilitas Penuh) ---
  if (!fromMqtt) {
    if (upper == "D") {
      readDHT();
      readSoilSensors();
      printSystemStatus();
      return;
    }
    if (upper == "C") {
      soilDry = plantRuntime[activePlantIndex].soilRaw;
      saveCalibrationToPrefs();
      Serial.printf("[CAL] Soil KERING diset ke RAW=%d\n", soilDry);
      return;
    }
    if (upper == "W") {
      soilWet = plantRuntime[activePlantIndex].soilRaw;
      saveCalibrationToPrefs();
      Serial.printf("[CAL] Soil BASAH diset ke RAW=%d\n", soilWet);
      return;
    }
    if (upper == "K") {
      Serial.printf("[LIMIT] Kiri GPIO%d RAW=%d (%s) | Kanan GPIO%d RAW=%d (%s) | Polaritas=%s\n",
                    LIMIT_LEFT_PIN, digitalRead(LIMIT_LEFT_PIN), isLimitLeftActive() ? "ACTIVE" : "FREE",
                    LIMIT_RIGHT_PIN, digitalRead(LIMIT_RIGHT_PIN), isLimitRightActive() ? "ACTIVE" : "FREE",
                    limitActiveLevel == LOW ? "Active-LOW" : "Active-HIGH");
      return;
    }
    if (upper == "P") {
      limitActiveLevel = (limitActiveLevel == LOW) ? HIGH : LOW;
      saveCalibrationToPrefs();
      Serial.printf("[LIMIT] Polaritas diubah ke Active-%s\n", limitActiveLevel == LOW ? "LOW" : "HIGH");
      return;
    }
    if (upper == "B") {
      Serial.println("[LIMIT] Safety bypass dinonaktifkan; limit switch selalu aktif.");
      return;
    }
    if (upper == "1") {
      dhtType = DHT11;
      dht = DHT(DHT_PIN, DHT11);
      dht.begin();
      readDHT();
      return;
    }
    if (upper == "2") {
      dhtType = DHT22;
      dht = DHT(DHT_PIN, DHT22);
      dht.begin();
      readDHT();
      return;
    }
    if (upper == "5") { soilDry = 4000; soilWet = 1600; saveCalibrationToPrefs(); return; }
    if (upper == "3") { soilDry = 3000; soilWet = 1350; saveCalibrationToPrefs(); return; }
  }

  Serial.printf("[CMD] Perintah tidak dikenal: '%s'. Ketik HELP.\n", cmd.c_str());
}

void handleSerial() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r' || c == '\n') {
      if (serialLineLen > 0) {
        serialLineBuf[serialLineLen] = '\0';
        executeCommand(serialLineBuf, false);
        serialLineLen = 0;
      }
    } else if (serialLineLen < sizeof(serialLineBuf) - 1) {
      serialLineBuf[serialLineLen++] = c;
    }
  }
}

// ============================================================================
// 16. KOORDINATOR FINITE STATE MACHINE (FSM)
// ============================================================================

void serviceFSM() {
  switch (currentState) {
    case STATE_BOOT:
      transitionState(STATE_IDLE, "MANUAL_ONLY_READY");
      break;

    case STATE_PLAYBACK:
      servicePlaybackAndAutoState();
      break;

    case STATE_AUTO:
    case STATE_HOMING:
    case STATE_WATERING:
      playbackActive = false;
      autoLoopEnabled = false;
      autoWaitingDwell = false;
      playbackStepStarted = false;
      motorStop("MANUAL_ONLY");
      servoStop("MANUAL_ONLY");
      pumpOff();
      transitionState(STATE_IDLE, "MANUAL_ONLY_BLOCK");
      break;

    case STATE_SCANNING:
      serviceScanningState();
      break;

    case STATE_FIRE_EMERGENCY:
      serviceFireEmergencyState();
      break;

    case STATE_MANUAL:
      if (motorState == MOTOR_STOPPED &&
          servoState == SERVO_STOPPED &&
          !pumpActive &&
          !mqttMotorLeaseActive &&
          pendingMqttMotorDirection == MOTOR_STOPPED) {
        transitionState(STATE_IDLE, "MANUAL_IDLE");
      }
      break;

    case STATE_IDLE:
      // Penyiraman otomatis dinonaktifkan; relay hanya lewat PUMP_ON/PUMP_OFF.
      break;

    case STATE_RECORDING:
    case STATE_ERROR:
    default:
      break;
  }
}

// ============================================================================
// 17. SETUP & LOOP UTAMA
// ============================================================================

void setup() {
  // Pastikan relay pompa dalam kondisi OFF secepat mungkin saat boot
  digitalWrite(PUMP_PIN, FLORA_PUMP_INACTIVE_LEVEL);
  pinMode(PUMP_PIN, OUTPUT);

  pinMode(MOTOR_IN1_PIN, OUTPUT);
  pinMode(MOTOR_IN2_PIN, OUTPUT);
  writeMotorHardware(MOTOR_STOPPED, 0);

  Serial.begin(115200);
  delay(800);
  Serial.println();
  Serial.println("========================================");
  Serial.println("FLORA v2 ESP32 MAIN CONTROLLER");
  Serial.println("FSM + Teach/Playback + Fire Safety + MQTT");
  Serial.println("========================================");

  // Muat kalibrasi, koordinat tanaman, dan recording dari Preferences NVS
  loadCalibrationFromPrefs();
  loadPlantsFromPrefs();
  loadRecordingFromPrefs();

  // Limit switch
  pinMode(LIMIT_LEFT_PIN, INPUT_PULLUP);
  pinMode(LIMIT_RIGHT_PIN, INPUT_PULLUP);

  // Servo 360 continuous rotation
  headServo.attach(SERVO_PIN, 500, 2500);
  headServo.writeMicroseconds(FLORA_SERVO_STOP_US);

  // Sensor DHT22
  pinMode(DHT_PIN, INPUT_PULLUP);
  dht.begin();

  // Sensor Soil ADC1
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);
  if (FLORA_SOIL_MULTI_PIN_MODE) {
    for (uint8_t i = 0; i < plantCount; i++) {
      int8_t p = plantSlots[i].soilPinOverride >= 0 ? (int8_t)plantSlots[i].soilPinOverride : PLANT_SOIL_PINS[i];
      if (p >= 0) {
        pinMode(p, INPUT);
        analogSetPinAttenuation(p, ADC_11db);
      }
    }
  } else {
    pinMode(SOIL_PIN, INPUT);
    analogSetPinAttenuation(SOIL_PIN, ADC_11db);
  }

  // 5 Sensor Flame
  uint8_t flameMode = (FLORA_FLAME_ACTIVE_LEVEL == LOW) ? INPUT_PULLUP : INPUT_PULLDOWN;
  for (int i = 0; i < 5; i++) {
    pinMode(FLAME_PINS[i], flameMode);
  }

  // Wi-Fi + ESP-NOW + MQTT TLS
  WiFi.mode(WIFI_STA);
  WiFi.begin(FLORA_WIFI_SSID, FLORA_WIFI_PASSWORD);
  lastWifiAttemptAt = millis();
  initESPNow();

  // Catatan TLS: memakai setInsecure() karena file .crt/.pem CA belum dilampirkan & belum ada NTP sync
  secureClient.setInsecure();
  mqttClient.setServer(FLORA_MQTT_HOST, FLORA_MQTT_PORT);
  mqttClient.setBufferSize(4096);
  mqttClient.setKeepAlive(30);
  mqttClient.setCallback(onMqttMessage);

  // Baca awal sensor & cek darurat api sebelum homing
  checkFireEmergency();
  readDHT();
  readSoilSensors();
  printHelpMenu();
}

void loop() {
  // 1. Prioritas tertinggi: deteksi dini kebakaran 5 arah
  checkFireEmergency();

  // 2. Proteksi fisik limit switch
  checkLimitSwitch();

  // 3. Antarmuka Serial Monitor non-blocking
  handleSerial();

  // 4. Koneksi Wi-Fi & MQTT non-blocking
  serviceWiFi();
  serviceMQTT();

  // 5. Pembaruan pergerakan motor & servo (berbasis millis())
  serviceMotorMotion();
  serviceServoMotion();

  // 6. Mesin Status Berhingga (FSM)
  serviceFSM();

  // 7. Pengamanan durasi maksimum pompa manual
  if (pumpActive && manualPumpTestActive && (millis() - pumpStartedAt >= FLORA_WATERING_MAX_RUN_MS)) {
    pumpOff();
    Serial.println("[PUMP] Pengamanan durasi maksimum tercapai; pompa dimatikan.");
  }

  // 8. Kirim hasil vision / gambar JPEG secepatnya bila diterima dari ESP32-CAM
  if (newImageReady && publishImageMQTT()) {
    newImageReady = false;
    telemetryDirty = true;
  }
  if (newVisionReady) {
    newVisionReady = false;
    publishVisionMQTT();
    telemetryDirty = true;
  }

  // 9. Kirim pembaruan state segera bila ada perubahan penting
  if (telemetryDirty) {
    telemetryDirty = false;
    publishTelemetryMQTT(true);
  }

  // 10. Siklus baca sensor berkala & publish telemetri (tiap 3 detik)
  unsigned long now = millis();
  if (now - lastTelemetryPublishAt >= FLORA_TELEMETRY_INTERVAL_MS) {
    lastTelemetryPublishAt = now;
    readDHT();
    readSoilSensors();
    publishTelemetryMQTT(false);
    if (visionAvailable) {
      publishVisionMQTT();
    }
  }
}
