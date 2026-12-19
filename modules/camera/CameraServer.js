import { GATTServer } from "embedded:io/bluetoothle/peripheral";
import { image, packet, service, shutter } from "moddablue/camera/protocol";
import Timer from "timer";

export default class CameraServer {
	#peer;
	#output;
	#job;
	#server;
	#intervalTimer;
	#intervalRequested = false;

	constructor() {
		const owner = this;
		const properties = GATTServer.properties;
		this.#server = new GATTServer({
			mtu: 247,
			security: { bond: true, immediate: true, ioCapabilities: "none" },
			services: [
				{
					uuid: service,
					characteristics: [
						{
							uuid: shutter,
							properties: properties.writeEncrypted,
							onWrite(buffer, peer) {
								if (peer !== owner.#peer || !owner.#output || buffer.byteLength !== 1) return;
								const id = new Uint8Array(buffer)[0];
								if (!id) return;
								owner.#cancel();
								owner.#job = { id, timeout: Timer.set(() => owner.#cancel(), 60000) };
							},
						},
						{
							uuid: image,
							properties: properties.indicate,
							onSubscribe(peer) {
								if (peer === owner.#peer) owner.#output = this;
							},
							onUnsubscribe(peer) {
								if (peer === owner.#peer) {
									owner.#cancel();
									owner.#output = undefined;
								}
							},
						},
					],
				},
			],
			onReady() {
				this.startAdvertising({ flags: 6, name: "M12 Cam", services: [service] });
			},
			onConnect(peer) {
				if (owner.#peer) {
					peer.disconnect();
					return;
				}
				owner.#peer = peer;
				this.stopAdvertising();
			},
			onSecured(peer, state) {
				if (peer !== owner.#peer || !state.encrypted || owner.#intervalRequested) return;
				owner.#intervalRequested = true;
				owner.#intervalTimer = Timer.set(() => {
					native("xs_camera_connection_interval").call(null, peer, true);
					owner.#intervalTimer = Timer.set(() => {
						owner.#intervalTimer = undefined;
						native("xs_camera_connection_interval").call(null, peer, false);
					}, 3000);
				}, 5000);
			},
			onDisconnect(peer) {
				if (peer !== owner.#peer) return;
				owner.#cancel();
				if (owner.#intervalTimer) Timer.clear(owner.#intervalTimer);
				owner.#intervalTimer = undefined;
				owner.#intervalRequested = false;
				owner.#peer = owner.#output = undefined;
				this.startAdvertising({ flags: 6, name: "M12 Cam", services: [service] });
			},
		});
	}

	offer(frame) {
		const job = this.#job;
		if (!job || job.frame) {
			frame.close();
			return;
		}
		job.frame = frame;
		if (!frame.byteLength || frame.byteLength > 65535) {
			this.#cancel();
			return;
		}
		const bytes = new Uint8Array(frame);
		let offset = 0;
		const send = (error) => {
			if (this.#job !== job) return;
			if (error || offset === bytes.length) {
				this.#cancel();
				return;
			}
			const value = packet(bytes, job.id, offset, this.#peer.maximumWrite);
			offset += value.length - 5;
			try {
				this.#peer.notify(this.#output, value, send);
			} catch {
				this.#cancel();
			}
		};
		send();
	}

	#cancel() {
		if (!this.#job) return;
		Timer.clear(this.#job.timeout);
		this.#job.frame?.close();
		this.#job = undefined;
	}
}
