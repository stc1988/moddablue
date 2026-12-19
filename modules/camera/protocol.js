export const service = "a21f0100-9392-4c9b-867e-c4f397854210";
export const shutter = "a21f0101-9392-4c9b-867e-c4f397854210";
export const image = "a21f0102-9392-4c9b-867e-c4f397854210";

export function packet(bytes, id, offset, maximumWrite) {
	const data = bytes.subarray(offset, offset + maximumWrite - 5);
	const result = new Uint8Array(5 + data.length);
	const header = new DataView(result.buffer);
	header.setUint8(0, id);
	header.setUint16(1, offset, true);
	header.setUint16(3, bytes.length, true);
	result.set(data, 5);
	return result;
}
