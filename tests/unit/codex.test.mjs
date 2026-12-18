import assert from "node:assert/strict";
import test from "node:test";
import { appendReport, makeReport, takeMessage } from "moddablue/codex-controller/internal/framing";
import {
	isActionKey,
	isAgentKey,
	makeResponse,
	toAgentStatuses,
	toAmbientStatus,
} from "moddablue/codex-controller/internal/protocol";

test("Codex encodes 61 payload bytes per report and pads the last one", () => {
	const payload = Uint8Array.from({ length: 62 }, (_, i) => i + 1);
	assert.deepEqual([...makeReport(payload, 0)], [2, 61, ...payload.slice(0, 61)]);
	assert.deepEqual([...makeReport(payload, 61)], [2, 1, 62, ...Array(60).fill(0)]);
});

test("Codex extracts adjacent messages with nested arrays and escaped delimiters", () => {
	const first = JSON.stringify({ items: [{ text: '"}]\\' }] });
	const bytes = [...Buffer.from(`${first}\r\n{}\r\n{"id":`)];
	assert.equal(Buffer.from(takeMessage(bytes)).toString(), first);
	assert.deepEqual(takeMessage(bytes), [123, 125]);
	assert.equal(takeMessage(bytes), undefined);
	assert.equal(Buffer.from(bytes).toString(), '{"id":');
});

test("Codex preserves partial data on other channels and resets on overflow", () => {
	const bytes = Array(2047).fill(32);
	assert.equal(appendReport(bytes, Uint8Array.of(1, 1, 123)), false);
	assert.equal(appendReport(bytes, Uint8Array.of(2, 1, 123)), true);
	assert.equal(bytes.length, 2048);
	assert.equal(appendReport(bytes, Uint8Array.of(2, 1, 125)), false);
	assert.deepEqual(bytes, []);
});

test("Codex validates agent and action key ranges", () => {
	for (const key of ["AG00", "AG05"]) assert.equal(isAgentKey(key), true);
	for (const key of ["AG06", "AG1", "ag00"]) assert.equal(isAgentKey(key), false);
	for (const key of ["ACT00", "ACT99"]) assert.equal(isActionKey(key), true);
	for (const key of ["ACT100", "ACT-1", "ACT0A"]) assert.equal(isActionKey(key), false);
});

test("Codex filters invalid lighting fields while preserving valid partial updates", () => {
	assert.deepEqual(toAgentStatuses([{ id: 6 }, { id: 5, c: 0xffffff, b: 2, sk: 0, sa: 1 }]), [
		{ key: "AG05", color: 0xffffff, syncKeysBacklight: false, syncAmbient: true },
	]);
	assert.deepEqual(toAmbientStatus({ ambient: { b: 0, c: -1 }, keys: { s: 0.5, e: 7 } }), {
		ambient: { brightness: 0 },
		keys: { speed: 0.5 },
	});
	assert.equal(toAmbientStatus({ ambient: { m: NaN } }), undefined);
});

test("Codex omits notification responses and replies with the built-in version", () => {
	assert.equal(makeResponse(undefined, "device.status", 42), undefined);
	assert.equal(makeResponse(1, "", 42), undefined);
	assert.deepEqual(makeResponse(0, "sys.version", 42), { id: 0, method: "sys.version", result: { version: "v1.0" } });
	assert.deepEqual(makeResponse(3, "host.focused_app", 42), { id: 3, method: "host.focused_app", result: { ok: 1 } });
});
