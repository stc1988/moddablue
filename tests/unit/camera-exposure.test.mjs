import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("GC0308 recovery handles sustained whiteout and flat pink frames once per episode", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "gc0308-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const bin = join(dir, "exposure");
	const include = fileURLToPath(new URL("../../examples/ble-camera/", import.meta.url));
	try {
		execFileSync("cc", ["-std=c99", "-I", include, "-x", "c", "-", "-o", bin], {
			input: `#include "exposure.h"
#include <assert.h>
#include <string.h>

static uint8_t frame[320 * 240 * 2];
static ExposureGuard guard;
static int sample(int bright) {
	memset(frame, 255, sizeof(frame));
	for (int i = 0; i < 300; ++i) {
		int offset = (8 + (i / 20) * 16) * 320 + 8 + (i % 20) * 16;
		frame[2 * offset] = i < bright ? 228 : 227;
	}
	return cameraExposureClipped(&guard, frame);
}
static int pink(int cb, int cr, int range) {
	for (int i = 0; i < sizeof(frame); i += 4) {
		frame[i] = frame[i+2] = 210;
		frame[i+1] = cb;
		frame[i+3] = cr;
	}
	frame[2 * (8 * 320 + 8)] += range;
	return cameraExposureClipped(&guard, frame);
}
int main(void) {
	for (int i = 0; i < 100; ++i) assert(!pink(128, 128, 0));
	for (int i = 0; i < 100; ++i) assert(!pink(136, 139, 30));
	for (int i = 0; i < 59; ++i) assert(!pink(136, 139, 10));
	assert(pink(136, 139, 10) == 2);
	for (int i = 0; i < 300; ++i) assert(!pink(136, 139, 10));
	for (int i = 0; i < 30; ++i) assert(!pink(128, 128, 0));
	for (int i = 0; i < 59; ++i) assert(!pink(136, 139, 10));
	assert(pink(136, 139, 10) == 2);
	memset(&guard, 0, sizeof(guard));
	for (int i = 0; i < 7; ++i) assert(!sample(300));
	assert(!sample(239));
	for (int i = 0; i < 7; ++i) assert(!sample(240));
	assert(sample(240));
	for (int i = 0; i < 300; ++i) assert(!sample(300));
	for (int i = 0; i < 29; ++i) assert(!sample(0));
	for (int i = 0; i < 10; ++i) assert(!sample(300));
	for (int i = 0; i < 30; ++i) assert(!sample(0));
	for (int i = 0; i < 7; ++i) assert(!sample(300));
	assert(sample(300));
}`,
		});
	} catch (error) {
		if (error.code === "ENOENT") return t.skip("C compiler unavailable");
		throw error;
	}
	execFileSync(bin);
});
