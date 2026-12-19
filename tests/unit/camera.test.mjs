import assert from "node:assert/strict";
import test from "node:test";
import { Receiver } from "../../examples/camera-m5atom-s3r-m12/web/receiver.js";
import { packet } from "../../modules/camera/protocol.js";

test("camera packets round-trip at minimum and preferred MTU", () => {
	for (const limit of [20, 244]) {
		const source = Uint8Array.from({ length: 65535 }, (_, i) => i % 251);
		const receiver = new Receiver(255);
		let result;
		for (let offset = 0; offset < source.length; offset += limit - 5) {
			const part = packet(source, 255, offset, limit);
			assert.ok(part.length <= limit);
			result = receiver.push(new DataView(part.buffer));
		}
		assert.deepEqual(result, source);
	}
});
test("camera receiver ignores stale IDs and rejects gaps and size changes", () => {
	const receiver = new Receiver(2);
	const part = (id, offset, length = 40) => new DataView(packet(new Uint8Array(length), id, offset, 20).buffer);
	assert.equal(receiver.push(part(1, 0)), undefined);
	assert.equal(receiver.offset, 0);
	receiver.push(part(2, 0));
	assert.throws(() => receiver.push(part(2, 16)));
	assert.throws(() => receiver.push(part(2, 15, 39)));
	assert.throws(() => receiver.push(new DataView(new ArrayBuffer(5))));
});
