// Lossless bitwise range decoding for the OV3660 baseline 4:2:2 scan.
// The first frame supplies all four Huffman tables, including the symbol order.
export const scanStart = 623;
const tables = [163, 196, 379, 412];

export function unpackScan(bytes, prefix) {
	const length = bytes[0] | (bytes[1] << 8);
	if (length <= scanStart + 2 || bytes.length < 6 || prefix?.length !== scanStart)
		throw new Error("JPEGの長さが不正です");
	const jpeg = new Uint8Array(length);
	jpeg.set(prefix);
	const counts = new Uint8Array(8192);
	const previous = new Uint8Array(4);
	let pos = 6,
		lo = 0,
		hi = 0xffffffff;
	let value = new DataView(bytes.buffer, bytes.byteOffset).getUint32(2);
	let block = 0,
		ac = 0,
		run = 0,
		bits = 0,
		depth = 0,
		index = 0,
		code = 0;
	for (let i = scanStart; i < length - 2; i++) {
		let x = 0;
		for (let j = 0; j < 8; j++) {
			const table = (block >= 2 ? 2 : 0) + (ac ? 1 : 0);
			const band = ac ? (ac === 1 ? 0 : ac <= 4 ? 1 : 2) : previous[block] === 0 ? 0 : previous[block] <= 2 ? 1 : 2;
			const k = 2 * (table * 1024 + (bits ? 768 + bits : band * 256 + depth * 16 + (code & 15)));
			const mid = lo + Math.floor((hi - lo) / (counts[k] + counts[k + 1] + 2)) * (counts[k] + 1);
			const bit = value > mid ? 1 : 0;
			x = (x << 1) | bit;
			if (bit) lo = mid + 1;
			else hi = mid;
			if (++counts[k + bit] === 255) {
				counts[k] >>= 1;
				counts[k + 1] >>= 1;
			}
			while (lo >>> 24 === hi >>> 24) {
				if (pos >= bytes.length) throw new Error("圧縮データが欠けています");
				lo = (lo << 8) >>> 0;
				hi = ((hi << 8) | 255) >>> 0;
				value = ((value << 8) | bytes[pos++]) >>> 0;
			}

			// Track coefficient boundaries without changing any JPEG bits.
			if (bits) {
				if (--bits) continue;
			} else {
				const base = tables[table];
				const count = prefix[base + depth++];
				code = code * 2 + bit;
				if (code >= count) {
					code -= count;
					index += count;
					if (depth >= 16) throw new Error("JPEG符号が不正です");
					continue;
				}
				if (index + code >= (ac ? 162 : 12)) throw new Error("JPEGテーブルが不正です");
				const symbol = prefix[base + 16 + index + code];
				index = depth = code = 0;
				bits = symbol & 15;
				if (!ac) {
					previous[block] = bits;
					run = 1;
				} else run = symbol ? 1 + (symbol >> 4) : 64;
				if (bits) continue;
			}
			ac += run;
			if (ac >= 64) {
				block = (block + 1) & 3;
				ac = 0;
			}
		}
		jpeg[i] = x;
		if (x === 255 && ++i >= length - 2) throw new Error("JPEG末尾が不正です");
	}
	if (pos !== bytes.length || value !== lo) throw new Error("圧縮データの末尾が不正です");
	jpeg[length - 2] = 255;
	jpeg[length - 1] = 217;
	return jpeg;
}
