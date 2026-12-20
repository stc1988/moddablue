import { Receiver } from "./receiver.js";

// Older GATT caches only expose Shutter and Image. ID zero is reserved for metadata.
export async function snapshot(command, data, settings = Uint8Array.of(1)) {
	const receiver = new Receiver(0);
	let timer, listener;
	const reply = new Promise((resolve, reject) => {
		timer = setTimeout(() => reject(new Error("設定応答がありません")), 3000);
		listener = (event) => {
			const view = event.target.value;
			if (!view.byteLength || view.getUint8(0) !== 0) return;
			try {
				const bytes = receiver.push(view);
				if (!bytes) return;
				const end = 7 + bytes[6];
				if (bytes.length < 9 || !bytes[6] || end >= bytes.length) throw new Error("不正な設定応答");
				resolve({
					info: new DataView(bytes.buffer, 0, 6),
					limits: new DataView(bytes.buffer, 7, bytes[6]),
					values: new DataView(bytes.buffer, end),
				});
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
