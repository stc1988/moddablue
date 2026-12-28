import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { packet } from "../../modules/camera/protocol.js";
import { Receiver } from "../../web/ble-camera/receiver.js";
import { scanStart, unpackScan } from "../../web/ble-camera/scan.mjs";

test("C scan packing and browser reconstruction agree across packet boundaries", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "camera-scan-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const bin = join(dir, "encode");
	try {
		execFileSync(
			"cc",
			[
				"-std=c99",
				"-O2",
				"-I",
				fileURLToPath(new URL("../../modules/camera/", import.meta.url)),
				"-x",
				"c",
				"-",
				"-o",
				bin,
			],
			{
				input: `#include "scan.h"
#include <stdio.h>
int main(void) {
	static ScanModel model;
	static uint8_t src[65535], dst[65535];
	size_t n = fread(src, 1, sizeof(src), stdin);
	size_t used = pack_scan(&model, src, n, dst);
	return fwrite(dst, 1, used, stdout) != used;
}`,
			},
		);
	} catch (error) {
		if (error.code === "ENOENT") return t.skip("C compiler unavailable");
		throw error;
	}
	// Synthetic one-bit canonical tables exercise DC magnitudes, AC runs and byte stuffing.
	const prefix = new Uint8Array(scanStart);
	for (const base of [163, 196, 379, 412]) {
		prefix[base] = 2;
		prefix[base + 17] = base === 163 || base === 379 ? 2 : 0x11;
	}
	const scan = [];
	for (let i = 0; i < 4096; i++) {
		const byte = i % 31 === 0 ? 255 : i % 7 ? 0 : (i * 37) & 255;
		scan.push(byte);
		if (byte === 255) scan.push(0);
	}
	const frame = Uint8Array.of(...prefix, ...scan, 255, 217);
	const packed = execFileSync(bin, [], { input: frame });
	assert.ok(packed.length > 239 && packed.length < frame.length);
	const receiver = new Receiver(255);
	let bytes;
	for (let pos = 0; pos < packed.length; pos += 239) {
		const part = packet(packed, 255, pos, 244);
		const view = new DataView(part.buffer);
		if (!pos) {
			view.setUint16(1, 0xfffe, true);
			assert.throws(() => new Receiver(255).push(view));
		}
		bytes = receiver.push(view, undefined, prefix);
	}
	assert.equal(receiver.scan, true);
	assert.deepEqual(unpackScan(bytes, prefix), frame);
	assert.throws(() => unpackScan(bytes.slice(0, -1), prefix));
	assert.throws(() => unpackScan(bytes, new Uint8Array(600)));
	frame[frame.length - 1] = 0;
	assert.equal(execFileSync(bin, [], { input: frame }).length, 0);
});
