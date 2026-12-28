import assert from "node:assert/strict";
import test from "node:test";
import { deblock } from "../../web/ble-camera/deblock.mjs";

test("preview softens weak block steps in both directions and preserves strong edges", () => {
	for (const vertical of [true, false]) {
		const pixels = new Uint8ClampedArray(24 * 24 * 4);
		for (let i = 0; i < 576; i++) {
			const x = vertical ? i % 24 : Math.floor(i / 24);
			pixels.set([x < 8 ? 60 : x < 16 ? 76 : 180, 40, 90, 255], i * 4);
		}
		deblock(pixels, 24, 24);
		const stride = vertical ? 4 : 96;
		assert.equal(pixels[8 * stride] - pixels[7 * stride], 4);
		assert.equal(pixels[16 * stride] - pixels[15 * stride], 104);
		assert.equal(pixels[7 * stride + 3], 255);
	}
});
