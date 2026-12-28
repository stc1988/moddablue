import assert from "node:assert/strict";
import test from "node:test";
import createDecoder from "moddablue/switchbot-meter/internal/decode";

const scan = createDecoder();
const decode = (data) => scan({ address: "TH", get: () => data });

test("TH S1 service data includes UUID and status bits", () => {
	assert.deepEqual(decode(Uint8Array.of(0, 13, 0x54, 0, 95, 5, 0x97, 48).buffer), {
		model: "Meter",
		temperature: 23.5,
		humidity: 48,
		battery: 95,
	});
	assert.deepEqual(decode(Uint8Array.of(0x3d, 0xfd, 0x54, 1, 0xe4, 0xf3, 0, 0xb2).buffer), {
		model: "Meter",
		temperature: -0.3,
		humidity: 50,
		battery: 100,
	});
});

test("ignores missing, truncated, unrelated and invalid readings", () => {
	assert.equal(decode(undefined), undefined);
	const data = Uint8Array.of(0, 13, 0x54, 0, 95, 5, 0x97, 48);
	assert.equal(decode(data.slice(0, 7).buffer), undefined);
	for (const [index, value] of [
		[1, 0],
		[2, 0x35],
		[4, 101],
		[5, 10],
		[6, 21],
		[6, 0xbc],
		[7, 100],
	]) {
		const packet = data.slice();
		packet[index] = value;
		assert.equal(decode(packet.buffer), undefined);
	}
});

function packet(address, battery, ppm, manufacturer = 0x0969) {
	const data = new Uint8Array(16);
	data.set([7, 0x9b, 0xa4, 0, 55, ppm >> 8, ppm], 8);
	return {
		address,
		get(type) {
			assert.equal(type, 0x16);
			if (battery !== undefined) return Uint8Array.of(0x3d, 0xfd, 0x35, 0, battery).buffer;
		},
		manufacturerData: ppm === undefined ? undefined : { manufacturer, data: data.buffer },
	};
}

test("Meter Pro CO2 decodes combined data and separates scan responses by address", () => {
	const read = createDecoder();
	assert.deepEqual(read(packet("a", 100, 725)), {
		model: "MeterProCO2",
		temperature: 27.7,
		humidity: 36,
		battery: 100,
		co2: 725,
	});
	assert.equal(read(packet("b", undefined, 800)), undefined);
	assert.equal(read(packet("b", 0)), undefined);
	assert.equal(read(packet("a", undefined, 400)).battery, 100);
	assert.equal(read(packet("b", undefined, 9999)).battery, 0);
	assert.equal(createDecoder()(packet("a", undefined, 800)), undefined);
});

test("Meter Pro CO2 ignores invalid ppm, foreign and short manufacturer data", () => {
	const read = createDecoder();
	for (const ppm of [0, 399, 10000, 65535]) assert.equal(read(packet("a", 100, ppm)), undefined);
	assert.equal(read(packet("a", 100, 800, 123)), undefined);
	const short = packet("a", 100, 800);
	short.manufacturerData.data = short.manufacturerData.data.slice(0, 14);
	assert.equal(read(short), undefined);
});

test("only recent CO2 addresses retain battery data", () => {
	const read = createDecoder();
	for (let i = 0; i <= 16; i++) read(packet(String(i), i));
	assert.equal(read(packet("0", undefined, 800)), undefined);
	assert.equal(read(packet("1", undefined, 800)).battery, 1);
});
