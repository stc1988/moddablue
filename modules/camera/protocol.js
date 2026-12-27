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

export const capabilities = "a21f0103-9392-4c9b-867e-c4f397854210";
export const configuration = "a21f0104-9392-4c9b-867e-c4f397854210";

export const imageInfo = "a21f0105-9392-4c9b-867e-c4f397854210";

export const liveImage = "a21f0106-9392-4c9b-867e-c4f397854210";

export function encodeImageInfo({ imageType = "jpeg", width = 0, height = 0 } = {}) {
	if (imageType !== "jpeg") throw new RangeError("JPEG frames required");
	if (![width, height].every((n) => Number.isInteger(n) && n >= 0 && n <= 65535) || !width !== !height)
		throw new RangeError("Invalid image dimensions");
	return Uint8Array.of(1, 1, width, width >> 8, height, height >> 8);
}

// IDs are one-based and stable across sensors.
const names = ["brightness", "contrast", "saturation", "sharpness", "denoise", "whiteBalance"];

export function cameraControls(ranges, read, apply) {
	const supported = Object.keys(ranges);
	if (supported.length && (typeof read !== "function" || typeof apply !== "function"))
		throw new TypeError("Camera controls require readConfiguration and onConfigure");
	const limits = [1];
	const fields = supported.map((name) => {
		const id = names.indexOf(name) + 1;
		const { min, max } = ranges[name];
		if (!id || !Number.isInteger(min) || !Number.isInteger(max) || min < -128 || max > 127 || min > max)
			throw new RangeError(`Invalid camera control: ${name}`);
		limits.push(id, min, max);
		return { id, name, min, max };
	});
	return {
		capabilities: Uint8Array.from(limits),
		read() {
			const values = fields.length ? read() : {};
			const result = [1];
			for (const { id, name, min, max } of fields) {
				const value = values[name];
				if (Number.isInteger(value) && value >= min && value <= max) result.push(id, value);
			}
			return Uint8Array.from(result);
		},
		write(buffer) {
			const bytes = new Int8Array(buffer);
			if (bytes[0] !== 1 || bytes.length < 3 || bytes.length % 2 === 0 || bytes.length > 1 + fields.length * 2) return;
			const changes = {};
			for (let i = 1; i < bytes.length; i += 2) {
				const field = fields.find((entry) => entry.id === bytes[i]);
				const value = bytes[i + 1];
				if (!field || field.name in changes || value < field.min || value > field.max) return;
				changes[field.name] = value;
			}
			apply(changes);
		},
	};
}

export const stillResolution = "a21f0107-9392-4c9b-867e-c4f397854210";
