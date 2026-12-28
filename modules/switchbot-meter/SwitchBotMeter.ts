import { GAPClient } from "embedded:io/bluetoothle/central";
import createDecoder from "moddablue/switchbot-meter/internal/decode";

export type Reading = NonNullable<ReturnType<ReturnType<typeof createDecoder>>> & { address: string; rssi?: number };
export interface SwitchBotMeterOptions {
	onReading: (reading: Reading) => void;
	onError?: (error: Error | number) => void;
}

export default class SwitchBotMeter {
	#scan: GAPClient | undefined;
	#onReading: SwitchBotMeterOptions["onReading"];
	#onError: SwitchBotMeterOptions["onError"];

	constructor({ onReading, onError }: SwitchBotMeterOptions) {
		if (typeof onReading !== "function") throw new TypeError("onReading required");
		if (onError !== undefined && typeof onError !== "function") throw new TypeError("invalid onError");
		this.#onReading = onReading;
		this.#onError = onError;
	}

	start() {
		if (this.#scan) return;
		const meter = this;
		const decode = createDecoder();
		this.#scan = new GAPClient({
			onReadable(count) {
				while (count-- && meter.#scan === this) {
					const advertisement = this.read();
					const reading = decode(advertisement);
					if (reading) meter.#onReading({ ...reading, address: advertisement.address, rssi: advertisement.rssi });
				}
			},
			onError(error) {
				meter.stop();
				meter.#onError?.(error);
			},
		});
	}

	stop() {
		this.#scan?.close();
		this.#scan = undefined;
	}
}
