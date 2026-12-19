import assert from "node:assert/strict";
import test from "node:test";
import { image, packet, service, shutter } from "../../modules/camera/protocol.js";

test("live viewer requests one frame at a time and ignores late data after stop", async (t) => {
	const ui = {};
	const writes = [];
	let receive;
	const data = {
		async startNotifications() {},
		addEventListener(_, handler) {
			receive = handler;
		},
		removeEventListener() {},
	};
	const command = {
		async writeValueWithResponse(bytes) {
			if (bytes.length === 3) {
				writes.push([...bytes]);
				return;
			}
			const [id] = bytes;
			writes.push(id);
		},
	};
	const camera = {
		async getCharacteristic(uuid) {
			return { [image]: data, [shutter]: command }[uuid];
		},
	};
	const gatt = {
		async connect() {
			return this;
		},
		async getPrimaryService(uuid) {
			assert.equal(uuid, service);
			return camera;
		},
		disconnect() {},
	};
	const device = { gatt, addEventListener() {}, removeEventListener() {} };
	globalThis.document = {
		querySelector(key) {
			ui[key] ??= { hidden: true, setAttribute() {} };
			return ui[key];
		},
	};
	globalThis.Image = class {
		async decode() {}
	};
	Object.defineProperty(navigator, "bluetooth", {
		configurable: true,
		value: {
			async requestDevice() {
				return device;
			},
		},
	});
	t.after(() => {
		if (ui.a?.href) URL.revokeObjectURL(ui.a.href);
		Reflect.deleteProperty(navigator, "bluetooth");
		Reflect.deleteProperty(globalThis, "document");
		Reflect.deleteProperty(globalThis, "Image");
	});
	await import("../../examples/camera-m5atom-s3r-m12/web/viewer.mjs");
	const live = ui["#live"],
		shoot = ui["#shoot"];
	await ui["#connect"].onclick();
	t.after(() => {
		if (!live.disabled) ui["#connect"].onclick();
	});
	const deliver = (id, offset) =>
		receive({ target: { value: new DataView(packet(new Uint8Array(30), id, offset, 20).buffer) } });
	live.onclick();
	assert.equal(shoot.disabled, true);
	await deliver(1, 0);
	assert.deepEqual(writes, [1]);
	const decoding = deliver(1, 15);
	assert.deepEqual(writes, [1]);
	await decoding;
	assert.deepEqual(writes, [1, 2]);
	const photo = ui.img.src;
	assert.match(photo, /^blob:/);
	await deliver(2, 0);
	live.onclick();
	await deliver(2, 15);
	assert.equal(ui.img.src, photo);
	assert.equal(shoot.disabled, false);
	await shoot.onclick();
	await deliver(3, 0);
	await deliver(3, 15);
	assert.deepEqual(writes, [1, 2, 3]);
	assert.notEqual(ui.img.src, photo);
	live.onclick();
	for (let offset = 0; offset < 956; offset += 239) {
		await receive({ target: { value: new DataView(packet(new Uint8Array(1500), 4, offset, 244).buffer) } });
	}
	await ui["#connect"].onclick();
	assert.equal(live.disabled, true);
	await deliver(4, 0);
	assert.deepEqual(writes, [1, 2, 3, 4]);
});
