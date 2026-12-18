import { register } from "node:module";

register("./resolve.mjs", import.meta.url, {
	data: {
		NotificationModel: "../examples/ancs-notifications/NotificationModel.ts",
		NotificationService: "../examples/ancs-notifications/services/NotificationService.ts",
		"embedded:io/bluetoothle/central": "./gatt.mjs",
		"embedded:io/bluetoothle/peripheral": "./gatt.mjs",
		timer: "./timer.mjs",
		"text/decoder": "./decoder.mjs",
	},
});

globalThis.trace = () => {};
ArrayBuffer.fromString ??= (text) => new TextEncoder().encode(text).buffer;
String.fromArrayBuffer ??= (buffer) => new TextDecoder().decode(buffer);
Uint8Array.prototype.toHex ??= function () {
	return Buffer.from(this).toString("hex");
};
