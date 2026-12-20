export class Receiver {
	bytes;
	sentAt = 0;
	constructor(id) {
		this.id = id;
		this.offset = 0;
	}
	push(view) {
		if (view.byteLength < 6) throw new Error("データが短すぎます");
		if (view.getUint8(0) !== this.id) return;
		const offset = view.getUint16(1, true);
		const size = view.getUint16(3, true);
		const data = new Uint8Array(view.buffer, view.byteOffset + 5, view.byteLength - 5);
		if (offset !== this.offset || offset + data.length > size || (this.bytes && this.bytes.length !== size))
			throw new Error("受信データが欠けています");
		this.bytes ??= new Uint8Array(size);
		this.bytes.set(data, offset);
		this.offset += data.length;
		if (this.offset === size) return this.bytes;
	}
}
