import { Receiver } from "./receiver.js";

// Older GATT caches only expose Shutter and Image. ID zero is reserved for metadata.
async function requestMetadata(command, data, settings, timeout) {
	const receiver = new Receiver(0);
	let timer, listener;
	const reply = new Promise((resolve, reject) => {
		timer = setTimeout(() => reject(new Error("設定応答がありません")), timeout);
		listener = (event) => {
			const view = event.target.value;
			if (!view.byteLength || view.getUint8(0) !== 0) return;
			try {
				const bytes = receiver.push(view);
				if (!bytes) return;
				resolve(bytes);
			} catch (error) {
				reject(error);
			}
		};
		data.addEventListener("characteristicvaluechanged", listener);
	});
	try {
		const [result] = await Promise.all([reply, command.writeValueWithResponse(Uint8Array.of(0, ...settings))]);
		return result;
	} finally {
		clearTimeout(timer);
		data.removeEventListener("characteristicvaluechanged", listener);
	}
}

export async function snapshot(command, data, settings = Uint8Array.of(1)) {
	const bytes = await requestMetadata(command, data, settings, 3000);
	const end = 7 + bytes[6];
	if (bytes.length < 9 || !bytes[6] || end >= bytes.length) throw new Error("不正な設定応答");
	return {
		info: new DataView(bytes.buffer, 0, 6),
		limits: new DataView(bytes.buffer, 7, bytes[6]),
		values: new DataView(bytes.buffer, end),
	};
}

export async function resolutionSnapshot(command, data) {
	const bytes = await requestMetadata(command, data, Uint8Array.of(7), 1500);
	return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
