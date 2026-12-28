import SwitchBotMeter from "moddablue/switchbot-meter";

const meter = new SwitchBotMeter({
	onReading(reading) {
		const { address, temperature, humidity, battery, rssi } = reading;
		const gas = reading.model === "MeterProCO2" ? `  CO₂ ${reading.co2} ppm` : "";
		const signal = rssi === undefined ? "" : `  RSSI ${rssi} dBm`;
		trace(`${address}  ${temperature.toFixed(1)} °C  ${humidity}% RH${gas}  battery ${battery}%${signal}\n`);
	},
	onError(error) {
		trace(`BLE scan failed: ${error}\n`);
	},
});
trace("Scanning for SwitchBot Meter (TH S1) and Meter Pro CO₂...\n");
meter.start();
