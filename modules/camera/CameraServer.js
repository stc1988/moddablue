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

function secureIfNeeded(peer) {
	return native("xs_camera_secure_if_needed").call(this, peer);
}

function watchGap() {
	native("xs_camera_watch_gap").call(this);
}

export default class CameraServer {
	#log;
	#peer;
	#output;
	#liveOutput;
	#job;
	#stream;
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
			security: { bond: true, immediate: false, ioCapabilities: "none" },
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
								// ID zero carries control commands.
								const bytes = new Uint8Array(buffer);
								if (bytes[0] === 0 && bytes[1] !== 1) {
									if (bytes.length === 3 && bytes[1] === 2 && bytes[2] && owner.#liveOutput) {
										owner.#cancel();
										owner.#stream = {
											next: bytes[2],
											credits: 2,
											burst: 0,
											frames: 0,
											waits: 0,
											lastGrant: Time.ticks,
										};
										owner.#advance();
									} else if (bytes.length === 2 && owner.#stream) {
										if (bytes[1] === 3) owner.#cancel();
										if (bytes[1] === 4) {
											owner.#stream.lastGrant = Time.ticks;
											owner.#stream.credits = 2;
											if (!owner.#job.id) owner.#advance();
										}
									}
									return;
								}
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
				if (log) watchGap();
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
				const security = secureIfNeeded(peer);
				log?.(`security: ${security}`);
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

	#advance() {
		const stream = this.#stream;
		this.#release();
		const id = stream.credits ? stream.next : 0;
		this.#job = { id, live: true, started: Time.ticks, timeout: Timer.set(() => this.#cancel(), 5000) };
		if (!id) return;
		stream.credits--;
		stream.next = (id % 255) + 1;
		if (stream.pending) {
			const bytes = stream.pending;
			stream.pending = undefined;
			this.#job.frame = bytes.buffer;
			this.#send(bytes);
		}
	}

	offer(frame, encode = undefined) {
		const job = this.#job;
		const stream = this.#stream;
		if (job?.frame && stream?.credits && !stream.pending) {
			// Never retain a second camera buffer while the first is on the wire.
			try {
				const data = encode ? encode(frame) : frame;
				if (data?.byteLength && data.byteLength <= 65535)
					stream.pending = encode ? new Uint8Array(data) : new Uint8Array(data).slice();
			} finally {
				frame.close();
			}
			return;
		}
		if (!job?.id || job.frame || job.idle) {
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
		const limit = 4;
		let burst = this.#stream?.burst ?? 0;
		const send = (error) => {
			if (this.#job !== job) return;
			if (error || offset === bytes.length) {
				const end = Time.ticks;
				if (!error && this.#stream) {
					this.#stream.frames++;
					// Carry unused packet slots across JPEG boundaries.
					if (burst < limit) {
						this.#stream.burst = burst;
						this.#advance();
						return;
					}
					this.#stream.burst = 0;
					job.frame?.close?.();
					job.frame = undefined;
					job.idle = true;
					job.resume = Timer.set(() => {
						job.resume = undefined;
						this.#advance();
					}, this.#intervalMs);
					return;
				}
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
			const busy = job.live && burst < limit && native("xs_camera_buffers_busy").call(null);
			if (busy && this.#stream) this.#stream.waits++;
			if (job.live && (burst === limit || busy)) {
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
		const stream = this.#stream;
		if (stream)
			this.#log?.(
				`MJPEG end frames=${stream.frames} waits=${stream.waits} grant_age_ms=${Time.delta(stream.lastGrant)} id=${this.#job?.id ?? 0}`,
			);
		this.#stream = undefined;
		this.#release();
	}
	#release() {
		if (!this.#job) return;
		Timer.clear(this.#job.timeout);
		if (this.#job.resume) Timer.clear(this.#job.resume);
		this.#job.frame?.close?.();
		this.#job = undefined;
	}
}
