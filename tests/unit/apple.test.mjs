import assert from "node:assert/strict";
import test from "node:test";
import { applyPlayerAttribute, applyTrackAttribute, shouldReadFullTrackAttribute } from "moddablue/ams/internal/state";
import {
	makeActionRequest,
	makeAppAttributeRequest,
	makeNotificationAttributeRequest,
	parseAppAttributeResponse,
	parseNotificationAttributeResponse,
	ResponseAccumulator,
} from "moddablue/ancs/internal/protocol";

test("AMS keeps the player separate from the peer and ignores unknown attributes", () => {
	const state = { deviceName: "Phone", player: {}, playback: {}, track: {} };
	assert.equal(applyPlayerAttribute(state, 0, "Music"), true);
	applyPlayerAttribute(state, 2, "0.25");
	applyTrackAttribute(state, 3, "180.5");
	assert.equal(applyTrackAttribute(state, 99, "ignored"), false);
	assert.equal(applyPlayerAttribute(state, 99, "ignored"), false);
	assert.deepEqual(state, {
		deviceName: "Phone",
		player: { name: "Music", volume: 0.25 },
		playback: {},
		track: { duration: 180.5 },
	});
});

test("AMS reads full text attributes and truncated durations", () => {
	for (const id of [0, 1, 2]) assert.equal(shouldReadFullTrackAttribute(id, 0), true);
	assert.equal(shouldReadFullTrackAttribute(3, 0), false);
	assert.equal(shouldReadFullTrackAttribute(3, 1), true);
});

test("ANCS encodes the UID and maximum attribute lengths in little endian", () => {
	assert.deepEqual(
		[...makeNotificationAttributeRequest(0xdeadbeef)],
		[0, 239, 190, 173, 222, 0, 1, 96, 0, 2, 96, 0, 3, 128, 1, 4, 5, 6, 7],
	);
	assert.deepEqual([...makeActionRequest(0xffffffff, 0)], [2, 255, 255, 255, 255, 0]);
	assert.equal(makeActionRequest(0, 2), false);
});

test("ANCS waits for the complete app name including multibyte text", () => {
	const identifier = Buffer.from("app");
	assert.deepEqual([...makeAppAttributeRequest(identifier)], [1, 97, 112, 112, 0, 0]);
	const packet = Uint8Array.of(1, ...identifier, 0, 0, 3, 0, ...Buffer.from("音"));
	const decoder = new TextDecoder();
	for (let end = 0; end < packet.length; end++)
		assert.equal(parseAppAttributeResponse(packet.subarray(0, end), decoder), undefined);
	assert.deepEqual(parseAppAttributeResponse(packet, decoder), { appIdentifier: "app", displayName: "音" });
});

test("ANCS grows and reuses the buffer without exposing previous bytes", () => {
	const buffer = new ResponseAccumulator(0);
	buffer.append(Uint8Array.of(0, 1, 2, 3, 4));
	buffer.append(Uint8Array.of(1, 2, 0, 65));
	assert.equal(parseNotificationAttributeResponse(buffer.view(), new TextDecoder()), undefined);
	assert.deepEqual([...buffer.view()], [0, 1, 2, 3, 4, 1, 2, 0, 65]);
	buffer.clear();
	buffer.append(Uint8Array.of(42));
	assert.deepEqual([...buffer.view()], [42]);
});
