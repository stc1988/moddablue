# SwitchBot monitor

Use a BLE-capable ESP32 board, a USB data cable and a nearby SwitchBot Meter (TH S1) or Meter Pro CO₂.
Both can be monitored together.
No display, pairing, Wi-Fi or SwitchBot Hub is required. The simulator cannot receive real advertisements.

With the Moddable SDK and ESP-IDF environment active, build for M5 AtomS3R from this directory.

```sh
mcconfig -d -m -p esp32/m5atom_s3r -t build
```

To flash the board and see the output in xsdb, run the following command.
Replace the target with your board's SDK target if needed.

```sh
mcconfig -dl -m -p esp32/m5atom_s3r
```

Example output with illustrative values

```text
Scanning for SwitchBot Meter (TH S1) and Meter Pro CO₂...
AA:BB:CC:DD:EE:FF/00  23.5 °C  48% RH  battery 95%  RSSI -62 dBm
AA:BB:CC:DD:EE:01/00  27.7 °C  36% RH  CO₂ 725 ppm  battery 100%  RSSI -67 dBm
```

Repeated readings are expected. Use the address to distinguish meters. RSSI is omitted when unavailable.
If only the startup message appears, check the meter's battery, move it closer and disconnect any app
actively connected to it. See [supported advertisements](../../modules/switchbot-meter/).
