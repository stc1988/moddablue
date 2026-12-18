import assert from "node:assert/strict";
import test from "node:test";
import { AMSClient, RemoteCommandID } from "../modules/ams/AMSClient.ts";
import ANCSClient from "../modules/ancs/ANCSClient.ts";
import { connect } from "./gatt.mjs";

import Timer from "./timer.mjs";

const remote = "9b3c81d8-57b1-4a8a-b8df-0e56f7ca51c2";
const update = "2f7cabce-808d-411f-9a0c-bb92ba96c102";
test("AMS decodes track titles and playback numbers without GAP device name", () => {
	const client = new AMSClient({});
	const gatt = connect(client);
	assert.deepEqual(gatt.subscriptions, [remote, update]);
	const attribute = "c6b2f38c-23ab-46d8-a6ab-a3a870bbd5d7";
	gatt.values.set(attribute, new TextEncoder().encode("夜空").buffer);
	gatt.receive(update, [2, 2, 1, ...Buffer.from("夜")]);
	assert.equal(client.sample().track.title, undefined);
	Timer.flush();
	assert.deepEqual(gatt.writes.at(-1), { uuid: attribute, bytes: [2, 2], response: true });
	gatt.receive(update, [0, 1, 0, ...Buffer.from("1,1.5,12.25")]);
	assert.equal(client.sample().track.title, "夜空");
	assert.deepEqual(client.sample().playback, { state: 1, rate: 1.5, elapsed: 12.25 });
});

test("AMS sends only currently supported commands", () => {
	const client = new AMSClient({});
	const gatt = connect(client);
	gatt.receive(remote, [3]);
	assert.equal(client.remoteCommand(RemoteCommandID.NEXT_TRACK), true);
	const count = gatt.writes.length;
	assert.deepEqual(gatt.writes.at(-1), { uuid: remote, bytes: [3], response: false });
	gatt.receive(remote, [0]);
	assert.equal(client.remoteCommand(RemoteCommandID.NEXT_TRACK), false);
	assert.equal(gatt.writes.length, count);
});

const source = "9fbf120d-6301-42d9-8c58-25e699a21dbd";
const data = "22eac6e9-24d6-4bb5-be44-b36ace7c7bfb";
const control = "69d1d8f3-45e1-49a8-9821-9bbdfdaad9d9";
const uid = [0x78, 0x56, 0x34, 0xf2];

function response(id) {
	const attributes = ["app", "通知", "", "Hello", "5", "", "Open", ""];
	return [
		0,
		...id,
		...attributes.flatMap((text, index) => {
			const bytes = Buffer.from(text);
			return [index, bytes.length, 0, ...bytes];
		}),
	];
}

test("ANCS buffers fragmented attributes and uses the cached app name without acting", () => {
	const received = [];
	const client = new ANCSClient(
		{ onANCSNotification: (n) => received.push(n) },
		{ appNames: new Map([["app", "Mail"]]) },
	);
	const gatt = connect(client);
	assert.deepEqual(gatt.subscriptions, [data, source]);
	gatt.receive(source, [0, 8, 1, 1, ...uid]);
	const packet = response(uid);
	for (const byte of packet.slice(0, -1)) gatt.receive(data, [byte]);
	assert.equal(received.length, 0);
	gatt.receive(data, packet.slice(-1));
	assert.equal(received.length, 1);
	const [n] = received;
	assert.deepEqual(
		[n.uid, n.appName, n.title, n.message, n.hasPositiveAction, n.hasNegativeAction],
		[0xf2345678, "Mail", "通知", "Hello", true, false],
	);
	assert.equal(gatt.writes.length, 1);
	assert.deepEqual(gatt.writes[0].bytes.slice(0, 5), [0, ...uid]);
});

test("ANCS discards mismatched responses and continues the request queue", () => {
	const errors = [];
	const gatt = connect(
		new ANCSClient({
			onANCSError: (e) => errors.push(e),
			onANCSNotification: () => assert.fail("unexpected delivery"),
		}),
	);
	gatt.receive(source, [0, 0, 1, 1, ...uid]);
	const next = [1, 0, 0, 0];
	gatt.receive(source, [0, 0, 1, 1, ...next]);
	assert.equal(gatt.writes.length, 1);
	gatt.receive(data, response(next));
	assert.deepEqual(errors, ["ANCS response UID mismatch"]);
	assert.deepEqual(gatt.writes[1].bytes.slice(0, 5), [0, ...next]);
});

test("ANCS ignores short events and sends only explicit valid actions", () => {
	const removed = [];
	const client = new ANCSClient({ onANCSNotificationRemoved: (n) => removed.push(n.uid) });
	const gatt = connect(client);
	gatt.receive(source, [2, 0, 0, 0, 1]);
	gatt.receive(source, [2, 0, 0, 0, ...uid]);
	assert.deepEqual(removed, [0xf2345678]);
	assert.equal(client.performAction(removed[0], 2), false);
	assert.equal(client.performAction(removed[0], "negative"), true);
	assert.deepEqual(gatt.writes, [{ uuid: control, bytes: [2, ...uid, 1], response: true }]);
});

test("ANCS resolves an unknown app once and reuses its display name", () => {
	const names = [];
	const gatt = connect(new ANCSClient({ onANCSNotification: (n) => names.push(n.appName) }));
	gatt.receive(source, [0, 0, 1, 1, ...uid]);
	gatt.receive(data, response(uid));
	assert.deepEqual(names, []);
	assert.deepEqual(gatt.writes[1], { uuid: control, bytes: [1, ...Buffer.from("app"), 0, 0], response: true });
	gatt.receive(data, [1, ...Buffer.from("app"), 0, 0, 4, 0, ...Buffer.from("Mail")]);
	const next = [1, 0, 0, 0];
	gatt.receive(source, [0, 0, 1, 1, ...next]);
	gatt.receive(data, response(next));
	assert.deepEqual(names, ["Mail", "Mail"]);
	assert.equal(gatt.writes.length, 3);
});
