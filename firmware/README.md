# FLORA Firmware

Arduino sketches for the FLORA ESP32 sensor controller and ESP32-CAM.

## Setup

- Open esp32_main/esp32_main.ino or esp32_cam/esp32_cam.ino in Arduino IDE.
- Set Wi-Fi and MQTT credentials in the settings block near the top of each sketch. The published copies use placeholders.
- ESP32 Main uses MQTT over TLS on port 8883.
- ESP32-CAM posts image inference requests to the Railway /predict endpoint and exchanges scan data and image chunks with ESP32 Main using ESP-NOW.
- The dashboard uses MQTT over WebSocket TLS on port 8084; it subscribes to `florav2/image` and `florav2/vision` to display camera captures and predictions.
- Install the ESP32 board package, PubSubClient, DHT sensor library, and ESP32Servo for ESP32 Main.

Use a private/local copy for real credentials. Do not commit Wi-Fi or broker passwords to a public repository.
