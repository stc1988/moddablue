# Moddablue

Moddablue is a collection of Bluetooth Low Energy services and applications built with the
[Moddable SDK](https://github.com/Moddable-OpenSource/moddable).

It provides independently buildable examples for using BLE with Moddable, including media and notification integration
with iPhone.

## Modules

| Module                                            | Import                        | Description                                                       |
| ------------------------------------------------- | ----------------------------- | ----------------------------------------------------------------- |
| [`switchbot-meter`](modules/switchbot-meter/)     | `moddablue/switchbot-meter`   | SwitchBot Meter (TH S1) and Meter Pro CO₂ scanner                 |
| [`camera`](modules/camera/)                       | `moddablue/camera`            | Encrypted shutter writes and JPEG delivery over BLE               |
| [`ams`](modules/ams/)                             | `moddablue/ams`               | AMS GATT client and peripheral server for pairing                 |
| [`ancs`](modules/ancs/)                           | `moddablue/ancs`              | ANCS connection, notification retrieval, and notification actions |
| [`hid-keyboard`](modules/hid-keyboard/)           | `moddablue/hid-keyboard`      | BLE HID keyboard peripheral                                       |
| [`hid-media-control`](modules/hid-media-control/) | `moddablue/hid-media-control` | BLE Consumer Control peripheral                                   |
| [`codex-controller`](modules/codex-controller/)   | `moddablue/codex-controller`  | Codex controller contract and BLE HID peripheral                  |

Each module has its own folder, README, and `manifest.json`, matching the corresponding example name. See each module
README for its public imports and include example.

## Examples

| Example                                                                | Service                                  | Target                           | Description                                                                                   |
| ---------------------------------------------------------------------- | ---------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------- |
| [`switchbot-monitor`](examples/switchbot-monitor/)                     | SwitchBot Meter and Meter Pro CO₂        | ESP32                            | Log temperature, humidity, CO₂ (when available), battery level, and signal strength over BLE. |
| [`ble-camera`](examples/ble-camera/)                                   | Custom BLE Camera                        | AtomS3R-M12, AtomS3R-CAM, CoreS3 | Capture JPEG stills and live frames from a Web Bluetooth viewer.                              |
| [`ams-media-player`](examples/ams-media-player/)                       | Apple Media Service (AMS)                | simulator / ESP32                | 240x320 Piu media player. The simulator uses a mock service.                                  |
| [`ancs-notifications`](examples/ancs-notifications/)                   | Apple Notification Center Service (ANCS) | simulator / ESP32                | 240x320 Piu notification viewer with mock data and dismissal actions.                         |
| [`hid-keyboard`](examples/hid-keyboard/)                               | Human Interface Device (HID)             | simulator / ESP32                | 320x240 touch keyboard with a mock service in the simulator and BLE HID on hardware.          |
| [`hid-media-control`](examples/hid-media-control/)                     | Human Interface Device (HID)             | simulator / ESP32                | 320x240 radial touch remote for playback, track, and volume controls.                         |
| [`codex-controller`](examples/codex-controller/)                       | Human Interface Device (HID)             | simulator / ESP32                | 320x240 Codex task, action, and push-to-talk controller using ECMA-419 BLE.                   |
| [`codex-controller-m5atom-s3r`](examples/codex-controller-m5atom-s3r/) | Human Interface Device (HID)             | M5 AtomS3R                       | Physical Codex controller using Unit ByteButton, M5Chain JoyStick, and M5Chain Encoder.       |

Each example has its own `manifest.json`, includes reusable implementations from `modules/`, and can be built
independently. See each example's README for hardware requirements, usage, and limitations.

## Getting Started

Use Moddable SDK 10.1.1 or later, with `MODDABLE` pointing to that SDK checkout and its host build tools on `PATH`.
Rebuild the host tools after updating the SDK. ESP32 builds also require the ESP-IDF environment supported by that SDK.
See the SDK's [Getting Started guide](https://github.com/Moddable-OpenSource/moddable/blob/public/documentation/Moddable%20SDK%20-%20Getting%20Started.md)
for installation instructions.

The project's `@moddable/typings` dependency starts at 10.5.0. Its base TypeScript configuration supplies the ES2025
language target and bundler module resolution; the project adds its own import aliases and checking options.
Example manifests use the SDK's default TypeScript target and the current BLE and HTTP module paths.
Use `npm ci` to install the versions recorded in the lockfile.

### BLE Camera viewer

The [Web Bluetooth viewer](web/ble-camera/) is a static site. From the repository root, run
`npm run dev:web` with Python 3 installed and open [the local viewer](http://127.0.0.1:8000/ble-camera/)
in Chrome. See the [camera guide](examples/ble-camera/README.md) for firmware and controls.

For GitHub Pages, select **Settings → Pages → Build and deployment → Source → GitHub Actions**.
The [Pages workflow](.github/workflows/pages.yml) tests the camera and publishes only `web/`
on changes to that directory or the workflow on `main`. To deploy manually, run **Publish web apps** from **Actions** on `main`. The deployment summary links to the [app directory](web/index.html).
Keep each app in its own subdirectory of `web/` and link to it from the directory using a relative URL.

### AMS media player in the simulator

```sh
npm install
npm run build:sim
```

To start the debugger:

```sh
npm run debug:sim
```

### ANCS notifications in the simulator

```sh
npm run build:ancs:sim
```

### ANCS notifications on ESP32

```sh
cd examples/ancs-notifications
mcconfig -d -m -p esp32/moddable_two
```

### HID keyboard on ESP32

```sh
cd examples/hid-keyboard
mcconfig -d -m -p esp32/moddable_two
```

### HID keyboard in the simulator

```sh
npm run build:hid:sim
```

### HID media control

```sh
npm run build:hid-media:sim
```

For an ESP32 build:

```sh
npm run build:hid-media:esp32
```

### Codex controller

```sh
npm run build:codex:sim
npm run build:codex:esp32
npm run build:codex:m5atom-s3r
```

## Development

The BLE clients and servers manage connections, GATT subscriptions, timers, and callbacks. The following internal
modules handle protocol data independently of the BLE transport.

| Internal module                                                       | Responsibility                                                                              |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [AMSState](modules/ams/AMSState.ts)                                   | Apply player and track attributes and decide when to request full values.                   |
| [ANCSProtocol](modules/ancs/ANCSProtocol.ts)                          | Encode requests, accumulate response fragments, and parse notifications and app attributes. |
| [KeyboardReport](modules/hid-keyboard/KeyboardReport.ts)              | Map US keyboard characters to key codes and encode keyboard reports.                        |
| [MediaControlReport](modules/hid-media-control/MediaControlReport.ts) | Validate consumer usages and encode media reports.                                          |
| [CodexFraming](modules/codex-controller/CodexFraming.ts)              | Encode report chunks, enforce receive limits, and find complete JSON messages.              |
| [CodexProtocol](modules/codex-controller/CodexProtocol.ts)            | Validate keys, convert host state, and construct RPC responses.                             |

Paths containing `/internal/` are implementation details. Applications should use the imports listed in the module READMEs.

### Tests and checks

Run the hardware-independent tests with Node.js (verified with 22.12.0) after `npm ci`:

```sh
npm test
```

The default command runs both suites. You can also run them separately.

- `npm run test:unit` checks AMS state updates, ANCS packets, HID reports, and Codex framing and protocol rules.
  These tests load the TypeScript modules directly without BLE, timer, or XS substitutes.
- `npm run test:integration` exercises the client and server APIs and the notification example with in-memory GATT
  and timer substitutes. Pairing, radio behavior, and real-time scheduling require hardware testing.

To run the notification model assertions on the XS engine as well, put the Moddable SDK's `xst` host tool on
`PATH` and run the following command. It compiles the model and test into `dist/xs/` and exits nonzero on failure.

```sh
npm run test:xs
```

Run repository-wide static checks:

```sh
npm run check
npm run typecheck
```

To apply automatic formatting and safe fixes:

```sh
npm run check:write
```

Implementation responsibilities, validation rules, and relevant Moddable SDK references are documented in
[`AGENTS.md`](AGENTS.md).

## Adding a Module and Example

Add reusable BLE protocol logic under `modules/<service-name>/` together with a manifest and README. Add a usage example
under `examples/<example-name>/` with its own `manifest.json` and README, then include the module manifest. Keep UI and
application-specific state adapters in the example.

## License

Source code is provided under the [MIT License](LICENSE). Bundled fonts and other third-party assets remain subject to
their respective licenses. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for details.
