import { GATTServer } from "embedded:io/bluetoothle/peripheral";
import Deflate from "deflate";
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
	stillResolution,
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
	 * @param {{adaptiveMJPEG?: boolean, packedMJPEG?: boolean, log?: (message: string) => void, deviceName?: string, frameInfo?: {imageType: "jpeg",width:number,height:number}, controls?: Record<string, {min: number, max: number}>,
	 * stillSizes?: {id:number,width:number,height:number}[], onResolution?: (width: number) => void, readConfiguration?: () => Record<string, number>, onConfigure?: (changes: Record<string, number>) => void}} [options]
	 */
	constructor({
		adaptiveMJPEG = false,
		packedMJPEG = false,
		log,
		deviceName = "BLE Camera",
		frameInfo,
		controls = {},
		stillSizes,
		onResolution,
		readConfiguration,
		onConfigure,
	} = {}) {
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
		// Keep callback-only applications on the original one-byte capability.
		const widths = new Map();
		let resolutionInfo = Uint8Array.of(1);
		if (stillSizes !== undefined) {
			if (
				!onResolution ||
				!frameInfo?.width ||
				!Array.isArray(stillSizes) ||
				!stillSizes.length ||
				stillSizes.length > 4
			)
				throw new RangeError("Still sizes require a default, a callback and 1–4 entries");
			const list = [2];
			for (const { id, width, height } of stillSizes) {
				if (
					!Number.isInteger(id) ||
					id < 2 ||
					id > 255 ||
					widths.has(id) ||
					!width ||
					!height ||
					[...widths.values()].includes(width) ||
					(width === frameInfo.width && height !== frameInfo.height)
				)
					throw new RangeError("Invalid still size");
				widths.set(id, width);
				list.push(id, ...encodeImageInfo({ width, height }).subarray(2));
			}
			resolutionInfo = Uint8Array.from(list);
		} else if (onResolution) {
			widths.set(2, 320);
			widths.set(3, 640);
		}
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
									if (bytes.length === 2 && bytes[1] === 7) {
										owner.#cancel();
										owner.#job = { id: 0, timeout: Timer.set(() => owner.#cancel(), 5000) };
										owner.#send(onResolution ? resolutionInfo : Uint8Array.of(0));
										return;
									}
									if (bytes.length === 3 && bytes[1] === 2 && bytes[2] && owner.#liveOutput) {
										owner.#cancel();
										onResolution?.(0);
										owner.#stream = {
											next: bytes[2],
											credits: 2,
											burst: 0,
											limit: 4,
											adaptive: adaptiveMJPEG,
											packed: packedMJPEG,
											frames: 0,
											waits: 0,
											lastGrant: Time.ticks,
											sample: Time.ticks,
											creditMs: 0,
											packMs: 0,
											wire: 0,
											jpeg: 0,
											txMs: 0,
											pauses: 0,
											packets: 0,
											offers: 0,
											busy: 0,
										};
										owner.#advance();
									} else if (bytes.length === 2 && owner.#stream) {
										if (bytes[1] === 3) owner.#cancel();
										if (bytes[1] === 5) owner.#stream.reuse = true;
										if (bytes[1] === 4 || (bytes[1] === 6 && owner.#stream.packed && !owner.#stream.extended)) {
											if (bytes[1] === 6) owner.#stream.extended = true;
											owner.#stream.lastGrant = Time.ticks;
											owner.#stream.credits = Math.min(owner.#stream.credits + 2, owner.#stream.extended ? 4 : 2);
											if (!owner.#job.id) {
												owner.#stream.creditMs += Time.delta(owner.#job.started);
												owner.#advance();
											}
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
								const still = bytes.length === 2 && widths.get(bytes[1]);
								if (bytes.length !== 1 && !live && !still) {
									log?.("shutter ignored: invalid request or Live Image not subscribed");
									return;
								}
								const id = bytes[0];
								if (!id) return;
								owner.#cancel();
								onResolution?.(still || 0);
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
						...(onResolution
							? [
									{
										uuid: stillResolution,
										properties: properties.readEncrypted,
										onRead() {
											return resolutionInfo;
										},
									},
								]
							: []),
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
			if (stream.prepared !== undefined && Time.delta(stream.prepared) > 50) return;
			this.#job.frame = bytes.buffer;
			this.#send(bytes);
		}
	}

	#encoding = false;
	offerAsync(frame, encode) {
		const job = this.#job;
		const stream = this.#stream;
		const needed = job?.id && !job.frame && !job.idle;
		if (this.#encoding === stream && stream?.credits && !stream.pending) {
			stream.queued?.frame.close();
			stream.queued = { frame, encode };
			return;
		}
		if (this.#encoding || !(needed || (stream?.credits && !stream.pending))) {
			frame.close();
			return;
		}
		this.#encoding = stream ?? job;
		const started = Time.ticks;
		let finished = false;
		const done = (jpeg) => {
			if (finished) return;
			finished = true;
			this.#encoding = false;
			// A replacement request must never receive the previous exposure.
			if (stream ? stream !== this.#stream : job !== this.#job) {
				frame.close();
				return;
			}
			if (!stream) job.encodeMs = (job.encodeMs ?? 0) + Time.delta(started);
			try {
				// Recheck credit and reuse the normal JPEG validation and release path.
				this.offer(frame, () => jpeg);
			} finally {
				if (stream?.queued) {
					const next = stream.queued;
					stream.queued = undefined;
					this.offerAsync(next.frame, next.encode);
				}
			}
		};
		try {
			encode(frame, done, !!stream);
		} catch (error) {
			done(undefined);
			throw error;
		}
	}

	offer(frame, encode = undefined) {
		const job = this.#job;
		const stream = this.#stream;
		if (stream) stream.offers++;
		// Only sensor JPEGs can be refreshed while waiting for the next grant.
		const waiting = stream?.adaptive && !encode && !stream.credits;
		const preparing = stream?.credits && !stream.pending;
		if ((waiting || preparing) && (job.frame || job.idle || !job.id)) {
			// Never retain a second camera buffer while the first is on the wire.
			try {
				const data = encode ? encode(frame) : frame;
				if (data?.byteLength && data.byteLength <= 65535) {
					stream.pending = encode ? new Uint8Array(data) : new Uint8Array(data).slice();
					stream.prepared = waiting ? Time.ticks : undefined;
				}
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
		const stream = this.#stream;

		if (stream) stream.jpeg += bytes.length;
		let marker = 0;
		if (stream?.packed && bytes.length > 600) {
			if (!stream.frames) stream.prefix = bytes.slice(0, 623);
			else if (stream.prefix && (stream.reuse || stream.extended)) {
				const scan = stream.extended && native("xs_camera_pack_scan").call(null, bytes, stream.prefix);
				const packed = scan ? new Uint8Array(scan) : stream.reuse && packJPEG(bytes, stream.prefix.subarray(0, 600));
				if (packed) {
					// The packed buffer owns every byte still needed by the sender.
					job.frame?.close?.();
					job.frame = packed.buffer;
					bytes = packed;
					marker = scan ? 254 : 255;
				}
			}
		}
		const packedAt = Time.ticks;
		if (stream) {
			stream.wire += bytes.length;
			stream.packMs += Time.delta(started, packedAt);
		}
		const resetBurst = (busy) => {
			if (!stream) return;
			stream.limit = busy ? 4 : Math.min(stream.limit + 1, stream.adaptive ? 6 : 4);
			stream.burst = 0;
		};
		// Extended adaptive streams recheck mbuf availability after a quarter interval.
		const pause = (busy) =>
			stream?.adaptive && stream.extended
				? Math.ceil(this.#intervalMs / 4)
				: stream?.adaptive && !busy
					? Math.ceil(this.#intervalMs / 2)
					: this.#intervalMs;
		let burst = stream?.burst ?? 0;
		// Capture, compression or credit waits may already have drained a partial burst.
		if (burst && stream.adaptive && Time.delta(stream.lastPacket) >= pause(false)) burst = 0;
		const send = (error) => {
			if (this.#job !== job) return;
			if (error || offset === bytes.length) {
				const end = Time.ticks;
				if (!error && this.#stream) {
					stream.frames++;
					stream.txMs += Time.delta(packedAt, end);
					if (stream.frames % 150 === 0) {
						this.#log?.(
							`sample n=${stream.frames} id=${job.id} ms=${Time.delta(stream.sample, end)} offers=${stream.offers} credit=${stream.creditMs} pack=${stream.packMs} tx=${stream.txMs} pauses=${stream.pauses} busy=${stream.busy} jpeg=${stream.jpeg} wire=${stream.wire} packets=${stream.packets} mtuPayload=${this.#peer.maximumWrite}`,
						);
						stream.sample = end;
						stream.creditMs =
							stream.packMs =
							stream.txMs =
							stream.pauses =
							stream.busy =
							stream.jpeg =
							stream.wire =
							stream.packets =
							stream.offers =
								0;
					}
					// Carry unused packet slots across JPEG boundaries.
					if (burst < this.#stream.limit) {
						this.#stream.burst = burst;
						if (stream.adaptive) stream.lastPacket = end;
						this.#advance();
						return;
					}
					resetBurst(false);
					job.frame?.close?.();
					job.frame = undefined;
					job.idle = true;
					job.resume = Timer.set(() => {
						job.resume = undefined;
						this.#advance();
					}, pause(false));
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
			const limit = stream?.limit ?? 4;
			const busy = job.live && burst < limit && native("xs_camera_buffers_busy").call(null);
			if (busy && stream) {
				stream.waits++;
				stream.busy++;
			}
			if (job.live && (burst === limit || busy)) {
				burst = 0;
				if (stream) stream.pauses++;
				resetBurst(busy);
				job.resume = Timer.set(() => {
					job.resume = undefined;
					send();
				}, pause(busy));
				return;
			}
			burst++;
			if (stream) stream.packets++;
			const value = packet(bytes, job.id, offset, this.#peer.maximumWrite);
			// Reserved first-fragment markers. Subsequent offsets refer to the packed bytes.
			if (marker && offset === 0) {
				value[1] = marker;
				value[2] = 255;
			}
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
		if (stream?.queued) {
			stream.queued.frame.close();
			stream.queued = undefined;
		}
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

function packJPEG(bytes, prefix) {
	if (!native("xs_camera_same_prefix").call(null, bytes, prefix)) return;
	let encoder;
	try {
		encoder = new Deflate({ level: 1, windowBits: -15 });
		encoder.push(bytes.subarray(prefix.length), true);
		const data = encoder.result;
		if (!data || data.length + 2 >= bytes.length) return;
		const packed = new Uint8Array(data.length + 2);
		packed[0] = bytes.length;
		packed[1] = bytes.length >> 8;
		packed.set(data, 2);
		return packed;
	} catch {
		return;
	} finally {
		encoder?.close();
	}
}
