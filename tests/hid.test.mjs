import assert from "node:assert/strict";
import test from "node:test";
import Codex from "../modules/codex-controller/HIDCodexControllerServer.ts";
import Keyboard from "../modules/hid-keyboard/HIDKeyboardServer.ts";
import Media from "../modules/hid-media-control/HIDMediaControlServer.ts";
import { host } from "./gatt.mjs";
import Timer from "./timer.mjs";

test("keyboard combines US Shift with Control and releases all keys", () => {
	const keyboard = new Keyboard();
	const { report, connection, reports } = host();
	assert.equal(keyboard.notifyCharacter("a"), false);
	report(1).onSubscribe(connection);
	assert.equal(keyboard.notifyCharacter("あ"), false);
	assert.equal(keyboard.notifyCharacter("A", 1), true);
	assert.deepEqual(reports, [[3, 0, 4, 0, 0, 0, 0, 0]]);
	Timer.flush();
	assert.deepEqual(reports[1], Array(8).fill(0));
});

test("consumer usages use little endian and reject out-of-range values", () => {
	const media = new Media();
	const { report, connection, reports } = host();
	report(1).onSubscribe(connection);
	assert.throws(() => media.pressUsage(1024), RangeError);
	media.pressUsage(0x301);
	media.notifyUsage(Media.USAGE.PLAY_PAUSE);
	Timer.flush();
	assert.deepEqual(reports, [
		[1, 3],
		[205, 0],
		[0, 0],
	]);
});

test("Codex sends a padded channel 2 report only to subscribed hosts", () => {
	const controller = new Codex();
	const { report, connection, reports } = host();
	assert.equal(controller.sendAgent("AG01", true), false);
	report(1, 6).onSubscribe(connection);
	assert.throws(() => controller.sendAgent("AG06", true), RangeError);
	assert.equal(controller.sendAgent("AG01", true), true);
	Timer.flush();
	const bytes = Buffer.from('{"m":"v.oai.hid","p":{"k":"AG01","act":1}}\r\n');
	assert.deepEqual(reports, [[2, bytes.length, ...bytes, ...Array(61 - bytes.length).fill(0)]]);
});

test("Codex resets invalid frames and reassembles UTF-8 across reports", () => {
	const controller = new Codex();
	const { report, connection } = host();
	const apps = [];
	controller.onFocusedApp = (name) => apps.push(name);
	const write = (bytes) => report(2, 6).onWrite(Uint8Array.from(bytes).buffer, connection);
	write([2, 1, 123]);
	write([2, 62]);
	const bytes = Buffer.from(JSON.stringify({ m: "host.focused_app", p: { appName: '図}"書' } }));
	const split = bytes.indexOf("図") + 1;
	write([2, split, ...bytes.subarray(0, split)]);
	assert.deepEqual(apps, []);
	write([2, bytes.length - split, ...bytes.subarray(split)]);
	assert.deepEqual(apps, ['図}"書']);
});

test("Codex splits device status across reports and preserves request ID zero", () => {
	new Codex({ batteryLevel: 73 });
	const { report, connection, reports } = host();
	report(1, 6).onSubscribe(connection);
	const request = Buffer.from('{"id":0,"method":"device.status"}\r\n');
	report(2, 6).onWrite(Uint8Array.of(2, request.length, ...request).buffer, connection);
	Timer.flush();
	assert.ok(reports.length > 1);
	const payload = reports.flatMap(([channel, length, ...bytes], index) => {
		assert.equal(channel, 2);
		assert.equal(bytes.length, 61);
		assert.ok(length > 0 && length <= 61);
		if (index < reports.length - 1) assert.equal(length, 61);
		assert.ok(bytes.slice(length).every((byte) => byte === 0));
		return bytes.slice(0, length);
	});
	const text = Buffer.from(payload).toString();
	assert.ok(text.endsWith("\r\n"));
	const response = JSON.parse(text);
	assert.equal(response.id, 0);
	assert.equal(response.method, "device.status");
	assert.equal(response.result.battery, 73);
});
