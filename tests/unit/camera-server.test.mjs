import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("../resolve.mjs", import.meta.url, {
	data: {
		"moddablue/camera/protocol": "../modules/camera/protocol.js",
		"embedded:io/bluetoothle/peripheral":
			"data:text/javascript,export class GATTServer {static properties={};constructor(options){globalThis.cameraOptions=options;} }",
		timer: "data:text/javascript,export default {set:(f,d)=>setTimeout(f,d),clear:t=>clearTimeout(t)}",
	},
});
const { default: CameraServer } = await import("../../modules/camera/CameraServer.js");

test("camera waits for indication confirmation and ignores late completion after disconnect", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const server = new CameraServer();
	const options = globalThis.cameraOptions;
	Reflect.deleteProperty(globalThis, "cameraOptions");
	const [command, image] = options.services[0].characteristics;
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
	assert.equal(calls.length, 2);
});
