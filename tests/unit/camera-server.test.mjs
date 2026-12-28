import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { service } from "../../modules/camera/protocol.js";
import { Receiver, unpackJPEG } from "../../web/ble-camera/receiver.js";

register("../resolve.mjs", import.meta.url, {
	data: {
		deflate:
			"data:text/javascript,import {deflateRawSync} from 'node:zlib';export default class Deflate {push(b){this.result=deflateRawSync(b)} close(){}}",
		"moddablue/camera/protocol": "../modules/camera/protocol.js",
		"embedded:io/bluetoothle/peripheral":
			"data:text/javascript,export class GATTServer {static properties={};constructor(options){globalThis.cameraOptions=options;} }",
		time: "data:text/javascript,export default {get ticks(){return Date.now()},delta:(start,end=Date.now())=>end-start}",
		timer: "data:text/javascript,export default {set:(f,d)=>setTimeout(f,d),clear:t=>clearTimeout(t)}",
	},
});
ArrayBuffer.fromString ??= (text) => new TextEncoder().encode(text).buffer;
const { default: CameraServer } = await import("../../modules/camera/CameraServer.js");

test.beforeEach((t) => {
	globalThis.native = () => () => 0;
	t.after(() => Reflect.deleteProperty(globalThis, "native"));
});

test("camera waits for indication confirmation and ignores late completion after disconnect", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const server = new CameraServer();
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image] = options.services.find((entry) => entry.uuid === service).characteristics;
	const packets = [];
	let confirm;
	const peer = {
		maximumWrite: 244,
		notify(_, value, done) {
			packets.push(value);
			confirm = done;
		},
	};
	options.stopAdvertising = options.startAdvertising = () => {};
	options.onConnect(peer);
	image.onSubscribe(peer);
	const write = (...bytes) => command.onWrite(Uint8Array.of(...bytes).buffer, peer);
	write(7);
	const frame = new ArrayBuffer(3000);
	let closed = 0;
	frame.close = () => closed++;
	server.offer(frame);
	assert.equal(packets.length, 1);
	t.mock.timers.tick(500);
	assert.equal(packets.length, 1);
	confirm(0);
	assert.equal(packets.length, 2);
	assert.equal(new DataView(packets[1].buffer).getUint16(1, true), 239);
	options.onDisconnect(peer);
	confirm(0);
	t.mock.timers.tick(60000);
	assert.equal(closed, 1);
	assert.equal(packets.length, 2);
});

test("connection tuning runs once after encryption and stops on disconnect", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const calls = [];
	globalThis.native = (name) => (peer, request) => calls.push([name, peer, request]);
	t.after(() => Reflect.deleteProperty(globalThis, "native"));
	new CameraServer();
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	options.stopAdvertising = options.startAdvertising = () => {};
	const peer = {};
	options.onConnect(peer);
	assert.equal(options.security.immediate, false);
	assert.equal(options.security.bond, true);
	assert.deepEqual(calls.shift(), ["xs_camera_secure_if_needed", peer, undefined]);
	options.onSecured(peer, { encrypted: false });
	t.mock.timers.tick(5000);
	assert.equal(calls.length, 0);
	options.onSecured(peer, { encrypted: true });
	options.onSecured(peer, { encrypted: true });
	t.mock.timers.tick(5000);
	assert.deepEqual(calls, [["xs_camera_connection_interval", peer, true]]);
	t.mock.timers.tick(3000);
	assert.deepEqual(calls[1], ["xs_camera_connection_interval", peer, false]);
	options.onDisconnect(peer);
	options.onConnect(peer);
	options.onSecured(peer, { encrypted: true });
	options.onDisconnect(peer);
	t.mock.timers.tick(8000);
	assert.deepEqual(calls.pop(), ["xs_camera_secure_if_needed", peer, undefined]);
	assert.equal(calls.length, 2);
});

test("pairing and advertising use the same camera name", () => {
	new CameraServer();
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const gap = options.services.find((entry) => entry.uuid === "1800");
	const name = gap.characteristics.find((entry) => entry.uuid === "2a00");
	assert.equal(new TextDecoder().decode(name.value), "BLE Camera");
	const names = [];
	options.startAdvertising = (ad, response) => {
		assert.deepEqual(ad, { flags: 6, services: [service] });
		names.push(response.name);
	};
	options.stopAdvertising = () => {};
	options.onReady();
	const peer = {};
	options.onConnect(peer);
	options.onDisconnect(peer);
	assert.deepEqual(names, ["BLE Camera", "BLE Camera"]);
});

test("camera advertises sensor-specific limits and validates partial writes atomically", () => {
	const values = { brightness: 1, denoise: 4 };
	const changes = [];
	new CameraServer({
		deviceName: "Cam B",
		controls: { brightness: { min: -2, max: 2 }, denoise: { min: 0, max: 8 } },
		readConfiguration: () => values,
		onConfigure(patch) {
			changes.push(patch);
			Object.assign(values, patch);
		},
	});
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [, , caps, config] = options.services.find((entry) => entry.uuid === service).characteristics;
	const peer = {};
	options.stopAdvertising = () => {};
	options.onConnect(peer);
	assert.deepEqual([...caps.onRead()], [1, 1, 254, 2, 5, 0, 8]);
	assert.deepEqual([...config.onRead()], [1, 1, 1, 5, 4]);
	config.onWrite(Uint8Array.of(1, 1, 0).buffer, {});
	for (const bytes of [[1, 1, 3], [1, 1, 0, 5, 9], [1, 1, 0, 1, 1], [2, 1, 0], [1, 2, 1], [1, 5], [1]])
		config.onWrite(Uint8Array.from(bytes).buffer, peer);
	assert.deepEqual(changes, []);
	config.onWrite(Uint8Array.of(1, 1, 254).buffer, peer);
	assert.deepEqual(changes, [{ brightness: -2 }]);
	assert.deepEqual([...config.onRead()], [1, 1, 254, 5, 4]);
});

test("cached GATT layout supports fragmented metadata and configuration readback", async () => {
	const { snapshot, resolutionSnapshot } = await import("../../web/ble-camera/metadata.mjs");
	const values = { brightness: 0 };
	new CameraServer({
		frameInfo: { imageType: "jpeg", width: 320, height: 240 },
		controls: { brightness: { min: -3, max: 3 } },
		readConfiguration: () => values,
		onConfigure: (patch) => Object.assign(values, patch),
	});
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image] = options.services[1].characteristics;
	let listener;
	const peer = {
		maximumWrite: 16,
		notify(_, bytes, done) {
			listener({ target: { value: new DataView(bytes.buffer) } });
			done(0);
		},
	};
	options.stopAdvertising = () => {};
	options.onConnect(peer);
	image.onSubscribe(peer);
	const data = {
		addEventListener(_, fn) {
			listener = fn;
		},
		removeEventListener() {
			listener = undefined;
		},
	};
	const shutter = {
		async writeValueWithResponse(bytes) {
			command.onWrite(bytes.buffer, peer);
		},
	};
	assert.equal((await resolutionSnapshot(shutter, data)).getUint8(0), 0);
	const initial = await snapshot(shutter, data);
	assert.equal(initial.info.getUint16(2, true), 320);
	assert.equal(initial.limits.getInt8(2), -3);
	assert.equal(initial.values.getInt8(2), 0);
	const changed = await snapshot(shutter, data, Uint8Array.of(1, 1, -2));
	assert.equal(changed.values.getInt8(2), -2);
	assert.equal(listener, undefined);
});

test("camera names respect advertising and scan response byte limits", () => {
	for (const name of ["12345678", `${"あ".repeat(9)}ab`]) {
		new CameraServer({ deviceName: name });
		const options = globalThis.cameraOptions;
		Reflect.deleteProperty(globalThis, "cameraOptions");
		options.startAdvertising = (ad, response) => {
			if (name.length === 8) {
				assert.equal(ad.name, name);
				assert.equal(response, undefined);
			} else {
				assert.equal(ad.name, undefined);
				assert.equal(response.name, name);
			}
		};
		options.onReady();
	}
	assert.throws(() => new CameraServer({ deviceName: "あ".repeat(10) }), RangeError);
});

test("raw frames are encoded only on demand and closed before indications finish", () => {
	const server = new CameraServer();
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image] = options.services[1].characteristics;
	let closed = 0,
		encoded = 0,
		confirm;
	const peer = {
		maximumWrite: 244,
		notify(_, bytes, done) {
			assert.deepEqual([...bytes], [7, 0, 0, 4, 0, 255, 216, 255, 217]);
			confirm = done;
		},
	};
	options.stopAdvertising = () => {};
	options.onConnect(peer);
	image.onSubscribe(peer);
	const offer = () =>
		server.offer(
			{
				close() {
					closed++;
				},
			},
			() => {
				encoded++;
				if (encoded === 1) return;
				return Uint8Array.of(255, 216, 255, 217).buffer;
			},
		);
	offer();
	assert.equal(encoded, 0);
	command.onWrite(Uint8Array.of(7).buffer, peer);
	offer();
	offer();
	offer();
	assert.equal(encoded, 2);
	assert.equal(closed, 4);
	confirm(0);
	offer();
	assert.equal(encoded, 2);
	assert.equal(closed, 5);
});

test("frame metrics include final confirmation and exclude aborted transfers", (t) => {
	let now = 0;
	t.mock.method(Date, "now", () => now);
	const logs = [];
	const server = new CameraServer({ log: (message) => logs.push(message) });
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image] = options.services[1].characteristics;
	let confirm;
	const peer = {
		maximumWrite: 20,
		notify(_, _value, done) {
			confirm = done;
		},
	};
	options.stopAdvertising = () => {};
	options.onConnect(peer);
	image.onSubscribe(peer);
	logs.length = 0;
	const start = (id) => command.onWrite(Uint8Array.of(id).buffer, peer);
	start(1);
	now = 20;
	server.offer({ close() {} }, () => {
		now += 68;
		return new ArrayBuffer(16);
	});
	now += 100;
	confirm(0);
	assert.deepEqual(logs, []);
	now += 24;
	confirm(0);
	assert.deepEqual(logs, ["frame id=1 bytes=16 wait_ms=20 encode_ms=68 ble_ms=124 total_ms=212 mode=indicate"]);
	start(2);
	const offer = () => server.offer(Object.assign(new ArrayBuffer(4), { close() {} }));
	offer();
	confirm(1);
	start(3);
	now += 8;
	offer();
	now += 12;
	confirm(0);
	assert.equal(logs.length, 3);
	assert.match(logs[1], /send failed id=2/);
	assert.equal(logs[2], "frame id=3 bytes=4 wait_ms=8 encode_ms=sensor ble_ms=12 total_ms=20 mode=indicate");
});

test("Notify is opt-in and a live unsubscribe cannot interrupt a still", (t) => {
	globalThis.native = () => () => false;
	t.after(() => Reflect.deleteProperty(globalThis, "native"));
	const server = new CameraServer();
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image, , , , live] = options.services[1].characteristics;
	assert.equal(live.uuid, service.replace("0100", "0106"));
	const sent = [];
	let done;
	const peer = {
		maximumWrite: 20,
		notify(channel, value, callback) {
			sent.push([channel === live ? "live" : "still", value[0]]);
			done = callback;
		},
	};
	options.stopAdvertising = () => {};
	options.onConnect(peer);
	image.onSubscribe(peer);
	let closed = 0;
	const capture = (...bytes) => {
		command.onWrite(Uint8Array.from(bytes).buffer, peer);
		server.offer(
			Object.assign(new ArrayBuffer(16), {
				close() {
					closed++;
				},
			}),
		);
	};
	capture(1, 1);
	assert.equal(sent.length, 0);
	live.onSubscribe(peer);
	capture(2, 1);
	assert.deepEqual(sent, [["live", 2]]);
	live.onUnsubscribe(peer);
	done(0);
	assert.equal(closed, 2);
	live.onSubscribe(peer);
	capture(3);
	live.onUnsubscribe(peer);
	done(0);
	done(0);
	assert.deepEqual(sent, [
		["live", 2],
		["still", 3],
		["still", 3],
	]);
	assert.equal(closed, 3);
});

test("Notify pauses after four packets and cancels delayed sends on disconnect", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	globalThis.native = (name) =>
		name === "xs_camera_buffers_busy" ? () => false : (_peer, request) => (request ? 30 : 15);
	t.after(() => Reflect.deleteProperty(globalThis, "native"));
	const server = new CameraServer();
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image, , , , live] = options.services[1].characteristics;
	let packets = 0,
		closed = 0;
	const peer = {
		maximumWrite: 20,
		notify(channel, _bytes, done) {
			assert.equal(channel, live);
			packets++;
			done(0);
		},
	};
	options.startAdvertising = options.stopAdvertising = () => {};
	options.onConnect(peer);
	options.onSecured(peer, { encrypted: true });
	image.onSubscribe(peer);
	live.onSubscribe(peer);
	const send = (id) => {
		command.onWrite(Uint8Array.of(id, 1).buffer, peer);
		server.offer(
			Object.assign(new ArrayBuffer(121), {
				close() {
					closed++;
				},
			}),
		);
	};
	send(1);
	assert.equal(packets, 4);
	t.mock.timers.tick(29);
	assert.equal(packets, 4);
	t.mock.timers.tick(1);
	assert.equal(packets, 8);
	t.mock.timers.tick(30);
	assert.equal(packets, 9);
	assert.equal(closed, 1);
	t.mock.timers.tick(5000);
	t.mock.timers.tick(3000);
	send(2);
	t.mock.timers.tick(14);
	assert.equal(packets, 13);
	t.mock.timers.tick(1);
	assert.equal(packets, 17);
	options.onDisconnect(peer);
	t.mock.timers.tick(60000);
	assert.equal(packets, 17);
	assert.equal(closed, 2);
});

test("continuous JPEG bounds outstanding frames, wraps IDs and releases on stop", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	let busy = false;
	const logs = [];
	let watching = false;
	globalThis.native = (name) => () => {
		if (name === "xs_camera_watch_gap") watching = true;
		return busy;
	};
	t.after(() => Reflect.deleteProperty(globalThis, "native"));
	const server = new CameraServer({ log: (message) => logs.push(message) });
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image, , , , live] = options.services.find((entry) => entry.uuid === service).characteristics;
	options.startAdvertising = options.stopAdvertising = () => {};
	options.onReady();
	assert.equal(watching, true);
	const ids = [];
	let closed = 0;
	const peer = {
		maximumWrite: 244,
		notify(channel, value, done) {
			assert.equal(channel, live);
			ids.push(value[0]);
			done(0);
		},
	};
	options.onConnect(peer);
	image.onSubscribe(peer);
	live.onSubscribe(peer);
	const write = (...bytes) => command.onWrite(Uint8Array.of(...bytes).buffer, peer);
	const offer = () =>
		server.offer(
			Object.assign(new ArrayBuffer(5), {
				close() {
					closed++;
				},
			}),
		);
	busy = true;
	write(0, 2, 255);
	offer();
	t.mock.timers.tick(60);
	assert.equal(ids.length, 0);
	busy = false;
	t.mock.timers.tick(30);
	assert.deepEqual(ids, [255]);
	write(0, 3);
	assert.match(logs.at(-1), /^MJPEG end frames=1 waits=\d+ grant_age_ms=\d+ id=1$/);
	ids.length = 0;
	closed = 0;
	write(0, 2, 255);
	for (let i = 0; i < 4; i++) {
		offer();
		t.mock.timers.tick(30);
	}
	assert.deepEqual(ids, [255, 1]);
	write(0, 4);
	offer();
	offer();
	write(0, 3);
	t.mock.timers.tick(100);
	offer();
	assert.equal(closed, 7);
	assert.deepEqual(ids, [255, 1, 2, 3]);
	write(0, 2, 7);
	t.mock.timers.tick(5000);
	offer();
	assert.equal(ids.length, 4);
	write(0, 2, 10);
	offer();
	offer();
	write(0, 4);
	offer();
	offer();
	offer();
	assert.deepEqual(ids.slice(4), [10, 11, 12, 13]);
	write(0, 4);
	t.mock.timers.tick(29);
	offer();
	assert.equal(ids.length, 8);
	t.mock.timers.tick(1);
	// The frame offered during the pacing delay is ready without another offer.
	assert.equal(ids.at(-1), 14);
	offer();
	assert.equal(ids.at(-1), 15);
	write(0, 3);
});

test("continuous JPEG prepares only one frame and ignores completion after stop", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	globalThis.native = () => () => false;
	t.after(() => Reflect.deleteProperty(globalThis, "native"));
	const server = new CameraServer();
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image, , , , live] = options.services.find((entry) => entry.uuid === service).characteristics;
	options.stopAdvertising = () => {};
	const packets = [];
	let done;
	const peer = {
		maximumWrite: 244,
		notify(channel, value, callback) {
			assert.equal(channel, live);
			packets.push([value[0], value[5]]);
			done = callback;
		},
	};
	options.onConnect(peer);
	image.onSubscribe(peer);
	live.onSubscribe(peer);
	const write = (...bytes) => command.onWrite(Uint8Array.of(...bytes).buffer, peer);
	let closed = 0;
	const offer = (n) =>
		server.offer(
			Object.assign(Uint8Array.of(n).buffer, {
				close() {
					closed++;
					new Uint8Array(this).fill(0);
				},
			}),
		);
	write(0, 2, 1);
	offer(10);
	offer(20);
	offer(30);
	assert.equal(closed, 2);
	done(0);
	assert.deepEqual(packets, [
		[1, 10],
		[2, 20],
	]);
	offer(40);
	write(0, 3);
	done(0);
	t.mock.timers.tick(100);
	assert.equal(closed, 4);
	assert.equal(packets.length, 2);
});

test("adaptive MJPEG shortens pacing and backs off without skipping packets", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	function run(adaptiveMJPEG, blockAt = -1) {
		const offsets = [];
		let blocked = false;
		globalThis.native = (name) => () => {
			if (name !== "xs_camera_buffers_busy" || blocked || offsets.length !== blockAt) return false;
			blocked = true;
			return true;
		};
		const server = new CameraServer({ adaptiveMJPEG });
		const options = globalThis.cameraOptions;
		Reflect.deleteProperty(globalThis, "cameraOptions");
		const [command, image, , , , live] = options.services.find((entry) => entry.uuid === service).characteristics;
		options.startAdvertising = options.stopAdvertising = () => {};
		options.onReady();
		const peer = {
			maximumWrite: 244,
			notify(channel, value, done) {
				assert.equal(channel, live);
				offsets.push(new DataView(value.buffer, value.byteOffset).getUint16(1, true));
				done(0);
			},
		};
		options.onConnect(peer);
		image.onSubscribe(peer);
		live.onSubscribe(peer);
		command.onWrite(Uint8Array.of(0, 2, 1).buffer, peer);
		server.offer(Object.assign(new ArrayBuffer(3200), { close() {} }));
		const counts = [offsets.length];
		for (let i = 0; i < 6; i++) {
			t.mock.timers.tick(15);
			counts.push(offsets.length);
		}
		assert.deepEqual(
			offsets,
			Array.from({ length: 14 }, (_, i) => i * 239),
		);
		command.onWrite(Uint8Array.of(0, 3).buffer, peer);
		return counts;
	}
	assert.deepEqual(run(false), [4, 4, 8, 8, 12, 12, 14]);
	assert.deepEqual(run(true), [4, 9, 14, 14, 14, 14, 14]);
	assert.deepEqual(run(true, 5), [4, 5, 5, 9, 14, 14, 14]);
});

test("adaptive MJPEG holds only the latest sensor JPEG while waiting for credit", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100 });
	const server = new CameraServer({ adaptiveMJPEG: true });
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image, , , , live] = options.services.find((entry) => entry.uuid === service).characteristics;
	options.stopAdvertising = () => {};
	const sent = [];
	const peer = {
		maximumWrite: 244,
		notify(channel, value, done) {
			assert.equal(channel, live);
			sent.push([value[0], value[5]]);
			done(0);
		},
	};
	options.onConnect(peer);
	image.onSubscribe(peer);
	live.onSubscribe(peer);
	const write = (...bytes) => command.onWrite(Uint8Array.of(...bytes).buffer, peer);
	let closed = 0;
	const offer = (n) =>
		server.offer(
			Object.assign(Uint8Array.of(n).buffer, {
				close() {
					closed++;
					new Uint8Array(this).fill(0);
				},
			}),
		);
	write(0, 2, 1);
	for (const n of [10, 20, 30, 40]) offer(n);
	assert.equal(closed, 4);
	assert.deepEqual(sent, [
		[1, 10],
		[2, 20],
	]);
	write(0, 4);
	assert.deepEqual(sent.at(-1), [3, 40]);
	offer(50);
	offer(60);
	t.mock.timers.tick(51);
	write(0, 4);
	assert.equal(sent.length, 4);
	offer(70);
	assert.deepEqual(sent.at(-1), [5, 70]);
	write(0, 3);
	assert.equal(closed, 7);
});

test("MJPEG negotiates raw DEFLATE per stream and preserves the original JPEG bytes", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	globalThis.native = (name) => (bytes, prefix) =>
		name === "xs_camera_same_prefix" && prefix.every((b, i) => bytes[i] === b);
	const server = new CameraServer({ adaptiveMJPEG: true, packedMJPEG: true });
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image, , , , live] = options.services.find((entry) => entry.uuid === service).characteristics;
	options.stopAdvertising = () => {};
	const packets = [];
	const peer = {
		maximumWrite: 244,
		notify(_, value, done) {
			packets.push(new DataView(value.buffer));
			done(0);
		},
	};
	options.onConnect(peer);
	image.onSubscribe(peer);
	live.onSubscribe(peer);
	const write = (...bytes) => command.onWrite(Uint8Array.of(...bytes).buffer, peer);
	const offer = (bytes) => {
		packets.length = 0;
		server.offer(Object.assign(bytes.slice().buffer, { close() {} }));
		for (let i = 0; i < 10; i++) t.mock.timers.tick(30);
	};
	const frame = Uint8Array.from({ length: 2500 }, (_, i) => i % 251);
	write(0, 2, 255);
	offer(frame);
	assert.equal(packets[0].getUint16(1, true), 0);
	const prefix = frame.slice(0, 600);
	write(0, 5);
	frame[601]++;
	offer(frame);
	assert.equal(packets[0].getUint16(1, true), 65535);
	assert.throws(() => new Receiver(1).push(packets[0]));
	const receiver = new Receiver(1);
	let packed;
	for (const part of packets) packed = receiver.push(part, prefix);
	assert.deepEqual(await unpackJPEG(packed, prefix), frame);
	await assert.rejects(unpackJPEG(packed.slice(0, -2), prefix));
	write(0, 4);
	frame[599]++;
	offer(frame);
	assert.equal(packets[0].getUint16(1, true), 0);
	write(0, 2, 4);
	offer(frame);
	offer(frame);
	assert.equal(packets[0].getUint16(1, true), 0);
	// Both original credits are exhausted. Repeating 06 must not grant another pair.
	globalThis.native = (name) => () => {
		if (name === "xs_camera_buffers_busy") return false;
		assert.equal(name, "xs_camera_pack_scan");
		return new ArrayBuffer(6);
	};
	write(0, 6);
	write(0, 6);
	for (let i = 0; i < 2; i++) {
		offer(frame);
		assert.equal(packets[0].getUint16(1, true), 0xfffe);
	}
	offer(frame);
	assert.equal(packets.length, 0);
	write(0, 3);
});

test("adaptive MJPEG counts idle time between partial bursts and releases packed frames early", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100 });
	globalThis.native = (name) => () => name === "xs_camera_same_prefix";
	const server = new CameraServer({ adaptiveMJPEG: true, packedMJPEG: true });
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image, , , , live] = options.services.find((entry) => entry.uuid === service).characteristics;
	options.stopAdvertising = () => {};
	const sent = [];
	let closed = 0;
	let finish;
	const peer = {
		maximumWrite: 244,
		notify(_, value, done) {
			sent.push(value[0]);
			if (value[1] === 255 && value[2] === 255) finish = done;
			else done(0);
		},
	};
	options.onConnect(peer);
	image.onSubscribe(peer);
	live.onSubscribe(peer);
	const write = (...bytes) => command.onWrite(Uint8Array.of(...bytes).buffer, peer);
	const offer = () =>
		server.offer(
			Object.assign(new ArrayBuffer(700), {
				close() {
					closed++;
				},
			}),
		);
	write(0, 2, 1);
	offer();
	t.mock.timers.tick(15);
	offer();
	assert.deepEqual(sent, [1, 1, 1, 2, 2, 2]);
	write(0, 5);
	write(0, 4);
	offer();
	assert.equal(closed, 3);
	finish(0);
	write(0, 3);
	assert.equal(closed, 3);
});

test("async encoder releases frames exactly once and rejects late results across streams", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const server = new CameraServer();
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image, , , , live] = options.services.find((entry) => entry.uuid === service).characteristics;
	options.stopAdvertising = () => {};
	const sent = [];
	const peer = {
		maximumWrite: 244,
		notify(channel, value, done) {
			assert.equal(channel, value[0] === 42 ? image : live);
			sent.push([value[0], value[5]]);
			done(0);
		},
	};
	options.onConnect(peer);
	image.onSubscribe(peer);
	live.onSubscribe(peer);
	const write = (...bytes) => command.onWrite(Uint8Array.of(...bytes).buffer, peer);
	let closed = 0;
	const frame = () => ({ close: () => closed++ });
	let finish;
	const encode = (_, done, continuous) => {
		assert.equal(continuous, true);
		finish = done;
	};
	server.offerAsync(frame(), assert.fail);
	write(0, 2, 1);
	server.offerAsync(frame(), encode);
	server.offerAsync(frame(), assert.fail);
	assert.equal(closed, 1);
	write(0, 3);
	write(0, 2, 9);
	finish(Uint8Array.of(42).buffer);
	finish(Uint8Array.of(43).buffer);
	assert.equal(closed, 3);
	assert.deepEqual(sent, []);
	server.offerAsync(frame(), encode);
	finish(undefined);
	assert.throws(
		() =>
			server.offerAsync(frame(), () => {
				throw Error("busy");
			}),
		/busy/,
	);
	server.offerAsync(frame(), encode);
	finish(Uint8Array.of(7).buffer);
	assert.deepEqual(sent, [[9, 7]]);
	assert.equal(closed, 6);
	write(0, 4);
	server.offerAsync(frame(), encode);
	const first = finish;
	server.offerAsync(frame(), assert.fail);
	server.offerAsync(frame(), encode);
	assert.equal(closed, 7);
	first(Uint8Array.of(8).buffer);
	assert.notEqual(first, finish);
	finish(Uint8Array.of(9).buffer);
	assert.equal(closed, 9);
	assert.deepEqual(sent.slice(1), [
		[10, 8],
		[11, 9],
	]);
	write(0, 3);
	write(42);
	server.offerAsync(frame(), (_, done, continuous) => {
		assert.equal(continuous, false);
		done(Uint8Array.of(50).buffer);
	});
	assert.deepEqual(sent.at(-1), [42, 50]);
	assert.equal(closed, 10);
});

test("still resolution changes release the previous frame and live requests restore defaults", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const widths = [];
	const server = new CameraServer({
		onResolution(width) {
			widths.push(width);
		},
	});
	const options = globalThis.cameraOptions;
	const [command, image, , , , live, resolution] = options.services[1].characteristics;
	assert.deepEqual([...resolution.onRead()], [1]);
	options.stopAdvertising = options.startAdvertising = () => {};
	const peer = { maximumWrite: 244, notify() {} };
	options.onConnect(peer);
	image.onSubscribe(peer);
	live.onSubscribe(peer);
	const write = (...bytes) => command.onWrite(Uint8Array.of(...bytes).buffer, peer);
	write(7, 3);
	const frame = new ArrayBuffer(10);
	frame.close = () => widths.push("closed");
	server.offer(frame);
	write(8, 4);
	write(8, 2);
	write(9);
	write(10, 1);
	write(0, 2, 11);
	assert.deepEqual(widths, [640, "closed", 320, 0, 0, 0]);
	options.onDisconnect(peer);
});

test("only advertised still IDs can change the camera width", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const widths = [];
	const settings = {
		frameInfo: { imageType: "jpeg", width: 160, height: 120 },
		onResolution: (width) => widths.push(width),
		stillSizes: [{ id: 9, width: 640, height: 480 }],
	};
	assert.throws(
		() => new CameraServer({ ...settings, stillSizes: [...settings.stillSizes, ...settings.stillSizes] }),
		RangeError,
	);
	new CameraServer(settings);
	const options = globalThis.cameraOptions;
	const [command, image, , , info, , resolution] = options.services[1].characteristics;
	assert.deepEqual([...info.onRead()], [1, 1, 160, 0, 120, 0]);
	assert.deepEqual([...resolution.onRead()], [2, 9, 128, 2, 224, 1]);
	options.stopAdvertising = options.startAdvertising = () => {};
	const peer = { maximumWrite: 244, notify() {} };
	options.onConnect(peer);
	image.onSubscribe(peer);
	for (const id of [2, 3, 9]) command.onWrite(Uint8Array.of(7, id).buffer, peer);
	assert.deepEqual(widths, [640]);
	options.onDisconnect(peer);
});
