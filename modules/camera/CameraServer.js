import { GATTServer } from "embedded:io/bluetoothle/peripheral";
import {
	cameraControls,
	capabilities,
	configuration,
	encodeImageInfo,
	image,
	imageInfo,
	liveImage,
	packet,
	service,
	shutter,
} from "moddablue/camera/protocol";
import Time from "time";
import Timer from "timer";

export default class CameraServer {
	#log;
	#peer;
	#output;
	#liveOutput;
	#job;
	#server;
	#intervalTimer;
	#intervalMs = 30;
	#intervalRequested = false;

	/**
	 * @param {{log?: (message: string) => void, deviceName?: string, frameInfo?: {imageType: "jpeg",width:number,height:number}, controls?: Record<string, {min: number, max: number}>,
	 * readConfiguration?: () => Record<string, number>, onConfigure?: (changes: Record<string, number>) => void}} [options]
	 */
	constructor({ log, deviceName = "BLE Camera", frameInfo, controls = {}, readConfiguration, onConfigure } = {}) {
		if (
			typeof deviceName !== "string" ||
			!deviceName ||
			deviceName.includes("\0") ||
			ArrayBuffer.fromString(deviceName).byteLength > 29
		)
			throw new RangeError("Device name must fit 1–29 UTF-8 bytes");
		// Flags and the 128-bit service leave eight name bytes in the primary advertisement.
		const short = ArrayBuffer.fromString(deviceName).byteLength <= 8;
		const advertisement = short
			? { flags: 6, name: deviceName, services: [service] }
			: { flags: 6, services: [service] };
		const response = short ? undefined : { name: deviceName };
		const info = encodeImageInfo(frameInfo);
		const settings = cameraControls(controls, readConfiguration, onConfigure);
		this.#log = log;
		const owner = this;
		const properties = GATTServer.properties;
		this.#server = new GATTServer({
			mtu: 247,
			security: { bond: true, immediate: true, ioCapabilities: "none" },
			services: [
				{
					uuid: "1800",
					characteristics: [
						{
							uuid: "2a00",
							properties: properties.read,
							value: ArrayBuffer.fromString(deviceName),
						},
					],
				},
				{
					uuid: service,
					characteristics: [
						{
							uuid: shutter,
							properties: properties.writeEncrypted,
							onWrite(buffer, peer) {
								if (peer !== owner.#peer || !owner.#output) {
									log?.("shutter ignored: Image not subscribed");
									return;
								}
								// Reserved ID zero carries metadata for clients with a cached two-characteristic service.
								const bytes = new Uint8Array(buffer);
								if (bytes[0] === 0 && bytes[1] === 1) {
									owner.#cancel();
									if (bytes.length > 2) settings.write(bytes.slice(1).buffer);
									const limits = settings.capabilities;
									const snapshot = Uint8Array.of(...info, limits.length, ...limits, ...settings.read());
									log?.("metadata via shutter");
									owner.#job = { id: 0, timeout: Timer.set(() => owner.#cancel(), 5000) };
									owner.#send(snapshot);
									return;
								}
								const live = bytes.length === 2 && bytes[1] === 1 && !!owner.#liveOutput;
								if (bytes.length !== 1 && !live) {
									log?.("shutter ignored: invalid request or Live Image not subscribed");
									return;
								}
								const id = bytes[0];
								if (!id) return;
								owner.#cancel();
								owner.#job = { id, live, started: Time.ticks, timeout: Timer.set(() => owner.#cancel(), 60000) };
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
						{
							uuid: capabilities,
							properties: properties.readEncrypted,
							onRead() {
								log?.("capabilities read");
								return settings.capabilities;
							},
						},
						{
							uuid: configuration,
							properties: properties.readEncrypted | properties.writeEncrypted,
							onRead() {
								return settings.read();
							},
							onWrite(buffer, peer) {
								if (owner.#peer === peer) settings.write(buffer);
							},
						},
						{
							uuid: imageInfo,
							properties: properties.readEncrypted,
							onRead() {
								return info;
							},
						},
						{
							uuid: liveImage,
							properties: properties.notify,
							onSubscribe(peer) {
								if (peer === owner.#peer) owner.#liveOutput = this;
							},
							onUnsubscribe(peer) {
								if (peer !== owner.#peer) return;
								if (owner.#job?.live) owner.#cancel();
								owner.#liveOutput = undefined;
							},
						},
					],
				},
			],
			onReady() {
				log?.(`advertising ${deviceName}`);
				this.startAdvertising(advertisement, response);
			},
			onConnect(peer) {
				if (owner.#peer) {
					peer.disconnect();
					return;
				}
				owner.#peer = peer;
				log?.("connected");
				this.stopAdvertising();
			},
			onSecured(peer, state) {
				if (peer !== owner.#peer || !state.encrypted || owner.#intervalRequested) return;
				owner.#intervalRequested = true;
				log?.("encrypted");
				owner.#intervalTimer = Timer.set(() => {
					owner.#intervalMs = native("xs_camera_connection_interval").call(null, peer, true) || 30;
					owner.#intervalTimer = Timer.set(() => {
						owner.#intervalTimer = undefined;
						owner.#intervalMs = native("xs_camera_connection_interval").call(null, peer, false) || owner.#intervalMs;
					}, 3000);
				}, 5000);
			},
			onDisconnect(peer) {
				if (peer !== owner.#peer) return;
				owner.#cancel();
				if (owner.#intervalTimer) Timer.clear(owner.#intervalTimer);
				owner.#intervalTimer = undefined;
				owner.#intervalRequested = false;
				owner.#intervalMs = 30;
				log?.("disconnected");
				owner.#peer = owner.#output = owner.#liveOutput = undefined;
				this.startAdvertising(advertisement, response);
			},
		});
	}

	offer(frame, encode = undefined) {
		const job = this.#job;
		if (!job?.id || job.frame) {
			frame.close();
			return;
		}
		if (encode) {
			let jpeg;
			const start = Time.ticks;
			try {
				jpeg = encode(frame);
				job.encodeMs = (job.encodeMs ?? 0) + Time.delta(start);
			} finally {
				frame.close();
			}
			if (!jpeg?.byteLength || jpeg.byteLength > 65535) return;
			job.frame = jpeg;
			this.#send(new Uint8Array(jpeg));
			return;
		}
		job.frame = frame;
		if (!frame.byteLength || frame.byteLength > 65535) {
			this.#cancel();
			return;
		}
		this.#send(new Uint8Array(frame));
	}
	#send(bytes) {
		const job = this.#job;
		const started = Time.ticks;
		let offset = 0;
		let burst = 0;
		const send = (error) => {
			if (this.#job !== job) return;
			if (error || offset === bytes.length) {
				const end = Time.ticks;
				this.#cancel();
				if (error) this.#log?.(`send failed id=${job.id} offset=${offset} error=${error}`);
				if (!error && job.id && this.#log) {
					const encode = job.encodeMs ?? "sensor";
					const wait = Time.delta(job.started, started) - (job.encodeMs ?? 0);
					this.#log(
						`frame id=${job.id} bytes=${offset} wait_ms=${wait} encode_ms=${encode} ble_ms=${Time.delta(started, end)} total_ms=${Time.delta(job.started, end)} mode=${job.live ? "notify" : "indicate"}`,
					);
				}
				return;
			}
			// Notify completion only means the local stack accepted the packet.
			// Limit bursts so the controller can drain its buffers between connection events.
			if (job.live && burst === 4) {
				burst = 0;
				job.resume = Timer.set(() => {
					job.resume = undefined;
					send();
				}, this.#intervalMs);
				return;
			}
			burst++;
			const value = packet(bytes, job.id, offset, this.#peer.maximumWrite);
			offset += value.length - 5;
			try {
				this.#peer.notify(job.live ? this.#liveOutput : this.#output, value, send);
			} catch (error) {
				this.#cancel();
				this.#log?.(`send failed id=${job.id} offset=${offset} error=${error}`);
			}
		};
		send();
	}

	#cancel() {
		if (!this.#job) return;
		Timer.clear(this.#job.timeout);
		if (this.#job.resume) Timer.clear(this.#job.resume);
		this.#job.frame?.close?.();
		this.#job = undefined;
	}
}
