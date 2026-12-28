# SwitchBot Meter

Reads [SwitchBot Meter](https://github.com/OpenWonderLabs/SwitchBotAPI-BLE/blob/latest/devicetypes/meter.md)
(TH S1) and Meter Pro CO₂ advertisements on ESP32 without pairing or a hub.

For Meter Pro CO₂, the scanner remembers the battery level for the 16 most recently identified CO₂
addresses until scanning stops. Manufacturer data must arrive with or after the service data for the
same address. If it arrives first, the scanner waits for the next broadcast. Incomplete readings and
CO₂ concentrations outside 400–9999 ppm are ignored.

From an example directory under `examples/`, include the module after the SDK base manifest.

```json
{
	"include": ["$(MODDABLE)/examples/manifest_base.json", "../../modules/switchbot-meter"],
	"modules": { "*": "./main" }
}
```

```js
import SwitchBotMeter from "moddablue/switchbot-meter";

const meter = new SwitchBotMeter({
	onReading(reading) {
		trace(JSON.stringify(reading), "\n");
	},
	onError(error) {
		trace("Scan failed: ", error, "\n");
	},
});
meter.start();
```

- `start()` starts scanning for all nearby meters. Calling it again while scanning has no effect.
- `stop()` releases the scanner. Call `start()` to resume.
- Required `onReading` receives each matching reading, including repeats. The exported `Reading` type
  contains `model` (`"Meter"` or `"MeterProCO2"`), `address`, `temperature` (°C), `humidity` (% RH), `battery` (%)
  and optional `rssi` (dBm). Only `"MeterProCO2"` readings include `co2` (ppm).
- Optional `onError` receives an asynchronous scan error (Error or numeric code) after scanning stops.
  Invalid callback types throw TypeError during construction.

See the [monitor example](../../examples/switchbot-monitor/).
