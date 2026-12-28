import { scanStart } from "./scan.mjs";
export const prefixSize = 600;

export class Receiver {
	bytes;
	sentAt = 0;
	packed = false;
	scan = false;
	constructor(id) {
		this.id = id;
		this.offset = 0;
	}
	push(view, prefix = undefined, scanPrefix = undefined) {
		if (view.byteLength < 6) throw new Error("データが短すぎます");
		if (view.getUint8(0) !== this.id) return;
		let offset = view.getUint16(1, true);
		const size = view.getUint16(3, true);
		const data = new Uint8Array(view.buffer, view.byteOffset + 5, view.byteLength - 5);
		if (offset === 0xfffe && !this.bytes && scanPrefix?.length === scanStart && size >= 6) {
			this.scan = true;
			offset = 0;
		}
		if (offset === 0xffff && !this.bytes && prefix?.length === prefixSize && size > 2) {
			this.packed = true;
			offset = 0;
		}
		if (offset !== this.offset || offset + data.length > size || (this.bytes && this.bytes.length !== size))
			throw new Error("受信データが欠けています");
		this.bytes ??= new Uint8Array(size);
		this.bytes.set(data, offset);
		this.offset += data.length;
		if (this.offset === size) return this.bytes;
	}
}

export async function unpackJPEG(bytes, prefix) {
	const length = bytes[0] | (bytes[1] << 8);
	if (length <= prefixSize || prefix?.length !== prefixSize) throw new Error("JPEGの長さが不正です");
	const jpeg = new Uint8Array(length);
	jpeg.set(prefix);
	let offset = prefixSize;
	const stream = new Blob([bytes.subarray(2)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
	for await (const chunk of stream) {
		jpeg.set(chunk, offset);
		offset += chunk.length;
	}
	if (offset !== length) throw new Error("JPEGのデータが欠けています");
	return jpeg;
}
