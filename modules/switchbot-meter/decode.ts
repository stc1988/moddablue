import type { Advertisement } from "embedded:io/bluetoothle/central";

function climate(bytes: Uint8Array, offset: number) {
	const fraction = bytes[offset] & 0x0f;
	const whole = bytes[offset + 1];
	const magnitude = (whole & 0x7f) + fraction / 10;
	const temperature = whole & 0x80 ? magnitude : -magnitude;
	const humidity = bytes[offset + 2] & 0x7f;
	if (fraction > 9 || temperature < -20 || temperature > 60 || humidity > 99) return;
	return { temperature, humidity };
}

export default function createDecoder() {
	// ESP32 can deliver the advertisement and scan response separately.
	const batteries = new Map<string, number>();
	return function decode(ad: Pick<Advertisement, "address" | "get" | "manufacturerData">) {
		const service = ad.get(0x16);
		if (service) {
			if (service.byteLength < 5) return;
			const bytes = new Uint8Array(service);
			const uuid = bytes[0] | (bytes[1] << 8);
			if (uuid !== 0x0d00 && uuid !== 0xfd3d) return;
			const model = bytes[2] & 0x7f;
			const battery = bytes[4] & 0x7f;
			if (battery > 100) return;
			if (model === 0x54 && bytes.length >= 8) {
				const values = climate(bytes, 5);
				if (values) return { model: "Meter" as const, ...values, battery };
				return;
			}
			if (model !== 0x35) return;
			batteries.delete(ad.address);
			if (batteries.size >= 16) {
				const oldest = batteries.keys().next();
				if (!oldest.done) batteries.delete(oldest.value);
			}
			batteries.set(ad.address, battery);
		}
		const battery = batteries.get(ad.address);
		if (battery === undefined) return;
		const manufacturer = ad.manufacturerData;
		if (manufacturer?.manufacturer !== 0x0969 || manufacturer.data.byteLength < 15) return;
		// Offsets exclude the company ID. CO₂ is a big-endian ppm value.
		const bytes = new Uint8Array(manufacturer.data);
		const co2 = (bytes[13] << 8) | bytes[14];
		if (co2 < 400 || co2 > 9999) return;
		const values = climate(bytes, 8);
		if (values) return { model: "MeterProCO2" as const, ...values, battery, co2 };
	};
}
