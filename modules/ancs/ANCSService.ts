import type { ANCSAction, ANCSNotification } from "moddablue/ancs/client";
import ANCSClient from "moddablue/ancs/client";
import ANCSPairingServer from "moddablue/ancs/pairing-server";
import Timer from "timer";

type TimerHandle = ReturnType<typeof Timer.set>;

const RECONNECT_DELAY_MS = 1000;

interface ANCSServiceDelegate {
	onANCSStatus?(status: string): void;
	onANCSConnected?(address: unknown): void;
	onANCSReady?(): void;
	onANCSNotification?(notification: ANCSNotification): void;
	onANCSNotificationRemoved?(notification: { uid: number }): void;
	onANCSServiceChanged?(change: unknown): void;
	onANCSSessionEnded?(): void;
	onANCSError?(error: unknown): void;
}

interface ANCSServiceOptions {
	deviceName?: string;
}

class ANCSService {
	declare delegate: ANCSServiceDelegate;
	declare options: ANCSServiceOptions;
	declare appNames: Map<string, string>;
	declare ready: boolean;
	declare pairingServer: ANCSPairingServer | undefined;
	declare client: ANCSClient | undefined;
	declare address: unknown;
	declare reconnectTimer: TimerHandle | undefined;

	constructor(delegate: ANCSServiceDelegate, options: ANCSServiceOptions = {}) {
		this.delegate = delegate;
		this.options = options;
		this.appNames = new Map();
		this.ready = false;
	}

	start() {
		if (this.pairingServer || this.client) return;
		this.pairingServer = new ANCSPairingServer({
			deviceName: this.options.deviceName,
			onPaired: (address) => {
				this.address = address;
				this.delegate?.onANCSStatus?.("paired");
				this.#connect();
			},
		});
		this.delegate?.onANCSStatus?.("pairing");
	}

	performAction(uid: number, action: ANCSAction) {
		return this.client?.performAction(uid, action) ?? false;
	}

	onANCSConnected(address) {
		this.delegate?.onANCSConnected?.(address);
	}

	onANCSReady() {
		this.ready = true;
		this.delegate?.onANCSReady?.();
	}

	onANCSNotification(notification) {
		this.delegate?.onANCSNotification?.(notification);
	}

	onANCSNotificationRemoved(notification) {
		this.delegate?.onANCSNotificationRemoved?.(notification);
	}

	onANCSServiceChanged(change) {
		this.delegate?.onANCSServiceChanged?.(change);
		const client = this.client;
		this.client = undefined;
		client?.disconnect();
		this.#scheduleReconnect();
	}

	onANCSError(error) {
		if (error !== undefined) {
			this.delegate?.onANCSError?.(error);
			return;
		}

		this.client = undefined;
		this.#scheduleReconnect();
	}

	#scheduleReconnect() {
		const sessionWasReady = this.ready;
		this.ready = false;
		if (sessionWasReady) this.delegate?.onANCSSessionEnded?.();
		this.delegate?.onANCSStatus?.("reconnecting");
		if (this.reconnectTimer) return;
		this.reconnectTimer = Timer.set(() => {
			this.reconnectTimer = undefined;
			this.#connect();
		}, RECONNECT_DELAY_MS);
	}

	#connect() {
		if (!this.address || this.client) return;
		this.client = new ANCSClient(this, { appNames: this.appNames });
		if (!this.client.connect(this.address)) this.client = undefined;
	}
}

export default ANCSService;
export type { ANCSAction, ANCSNotification, ANCSServiceDelegate, ANCSServiceOptions };
