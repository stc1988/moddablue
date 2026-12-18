import assert from "node:assert/strict";
import test from "node:test";
import { createKeyReport, keyInfoForCharacter } from "moddablue/hid-keyboard/internal/report";
import { createMediaReport } from "moddablue/hid-media-control/internal/report";

test("US layout maps letters, shifted digits, punctuation and line endings", () => {
	for (const [character, keyCode, modifiers] of [
		["a", 4, 0],
		["Z", 29, 2],
		["!", 30, 2],
		["0", 39, 0],
		["?", 56, 2],
		["\r", 40, 0],
		["\n", 40, 0],
	]) {
		assert.deepEqual(keyInfoForCharacter(character), { keyCode, modifiers }, character);
	}
	for (const input of ["", "ab", "字", "😀"]) assert.equal(keyInfoForCharacter(input), undefined);
});

test("keyboard reports reserve byte one and fit at most six keys", () => {
	assert.deepEqual([...createKeyReport([], 0)], Array(8).fill(0));
	assert.deepEqual([...createKeyReport([4, 5, 6, 7, 8, 9], 0x81)], [0x81, 0, 4, 5, 6, 7, 8, 9]);
	assert.throws(() => createKeyReport([4, 5, 6, 7, 8, 9, 10], 0), RangeError);
});

test("consumer reports accept only unsigned ten-bit integers", () => {
	assert.deepEqual([...createMediaReport(0)], [0, 0]);
	assert.deepEqual([...createMediaReport(1023)], [255, 3]);
	for (const usage of [-1, 1.5, 1024, NaN, Infinity, "2"]) assert.throws(() => createMediaReport(usage), RangeError);
});
