import { createControls } from "./controls.mjs";
import { deblock } from "./deblock.mjs";
import { resolutionSnapshot, snapshot } from "./metadata.mjs";
import { prefixSize, Receiver, unpackJPEG } from "./receiver.js";
import { stillSizes } from "./resolutions.mjs";
import { scanStart, unpackScan } from "./scan.mjs";

const service = "a21f0100-9392-4c9b-867e-c4f397854210";
const select = (s) => document.querySelector(s);
const connect = select("#connect"),
	live = select("#live"),
	shoot = select("#shoot"),
	status = select("p"),
	progress = select("progress"),
	photo = select("img"),
	save = select("a");
const controls = createControls(select);
const resolution = select("#resolution");
let sizes = [];
const mode = select("#mode");
const liveMode = select("#live-mode");

let device,
	shutter,
	output,
	liveOutput,
	receiver,
	firstPacketTimer,
	timer,
	stream,
	id = 0;

const canvas = select("canvas");
const smooth = select("#smooth");
let context;
function smoothPreview(image) {
	if (!smooth.checked || image.naturalWidth !== 320 || image.naturalHeight !== 240) return false;
	context ??= canvas.getContext("2d", { willReadFrequently: true });
	if (!context) return false;
	context.drawImage(image, 0, 0);
	const frame = context.getImageData(0, 0, 320, 240);
	deblock(frame.data, 320, 240);
	context.putImageData(frame, 0, 0);
	return true;
}

const zoom = select("#zoom");
const frame = select("figure");
let previewWidth;
zoom.value = "100";
zoom.oninput = () => {
	const scale = zoom.valueAsNumber / 100;
	frame.style.width = `${previewWidth * scale}px`;
	frame.style.setProperty("--zoom", String(scale));
	select("#zoom-value").value = `${zoom.value}%`;
};

function sizePreview(width, height) {
	if (previewWidth !== width) {
		previewWidth = width;
		zoom.oninput();
	}
	frame.style.aspectRatio = `${width} / ${height}`;
}

// A bonded host can report a cached subscription before the peripheral sees it.
async function subscribe(data, active) {
	await data.startNotifications();
	if (active()) await resubscribe(data, active);
}

async function resubscribe(data, active = () => true) {
	await data.stopNotifications();
	if (active()) await data.startNotifications();
}

function finish(message) {
	clearTimeout(firstPacketTimer);
	clearTimeout(timer);
	if (stream) progress.value = 0;
	progress.style.visibility = "";
	stream = undefined;
	mode.disabled = !liveOutput;
	if (!liveOutput) mode.value = "pull";
	live.textContent = "ライブ開始";
	live.setAttribute("aria-pressed", "false");
	live.disabled = !shutter;
	receiver = undefined;
	status.textContent = message;
	shoot.disabled = !shutter;
	resolution.disabled = !shutter || sizes.length < 2;
}

let connection;
function disconnect(event) {
	clearTimeout(connection?.timeout);
	connection = undefined;
	connect.disabled = false;
	const interrupted = event?.type === "gattserverdisconnected";
	const received = receiver?.offset ?? 0;
	const frames = stream?.frames ?? 0;
	liveOutput?.removeEventListener("characteristicvaluechanged", receive);
	liveOutput = undefined;
	liveMode.textContent = "—";
	select("#sample").textContent = "";
	output?.removeEventListener("characteristicvaluechanged", receive);
	device?.removeEventListener("gattserverdisconnected", disconnect);
	device?.gatt.disconnect();
	device = shutter = output = undefined;
	controls.clear();
	sizes = [];
	select("#size-note").textContent = "";
	resolution.replaceChildren(new Option("接続待ち", "0"));
	if (save.hidden) sizePreview(320, 240);
	select("#format").textContent = "";
	select("#reported-format").textContent = "—";
	for (const field of ["#last-frame", "#frame-id", "#receive-time", "#decode-time"]) select(field).textContent = "—";
	select("h1").textContent = "BLE Camera";
	connect.textContent = "接続";
	progress.value = 0;
	finish(
		interrupted
			? `BLE 接続が切れました。完了 ${frames} 枚 · 切断時の受信量 ${received} bytes · 再接続してください。`
			: "未接続 · 接続してカメラを選んでください。",
	);
}
disconnect();
if (!navigator.bluetooth) {
	connect.disabled = true;
	status.textContent = "Web Bluetooth が利用できません。対応する Chrome で localhost または HTTPS から開いてください。";
}

connect.onclick = async () => {
	if (device) return disconnect();
	connect.disabled = true;
	resolution.disabled = true;
	const attempt = { timeout: undefined };
	connection = attempt;
	const active = () => connection === attempt;
	const stage = (label) => {
		if (!active()) return;
		status.textContent = `${label}…`;
		clearTimeout(attempt.timeout);
		attempt.timeout = setTimeout(() => {
			if (!active()) return;
			disconnect();
			status.textContent = `${label}で応答がありません。ペアリングを確認し、再接続してください。`;
		}, 15000);
	};
	status.textContent = "接続中です。ペアリングの確認が出たら許可してください。";
	try {
		device = await navigator.bluetooth.requestDevice({ filters: [{ services: [service] }] });
		const current = device;
		connect.disabled = false;
		connect.textContent = "キャンセル";
		stage("BLE 接続");
		current.addEventListener("gattserverdisconnected", disconnect);
		const server = await current.gatt.connect();
		if (!active()) return;
		const camera = await server.getPrimaryService(service);
		if (!active()) return;
		const command = await camera.getCharacteristic(service.replace("0100", "0101"));
		if (!active()) return;
		const data = await camera.getCharacteristic(service.replace("0100", "0102"));
		if (!active()) return;
		stage("画像通知の購読");
		await subscribe(data, active);
		if (!active()) return;
		stage("画質項目の探索");
		const reported = await controls.load(
			camera,
			service,
			active,
			async (bytes) => {
				try {
					return await snapshot(command, data, bytes);
				} catch (error) {
					// Only retry discovery. Never replay a configuration write.
					if (bytes || !active() || error.message !== "設定応答がありません") throw error;
					stage("画像通知の再購読");
					await resubscribe(data);
					if (!active()) throw error;
					return snapshot(command, data);
				}
			},
			stage,
		);
		if (!active()) return;
		stage("画像形式の取得");
		let format = "";
		let width = 0,
			height = 0;
		try {
			const view = reported ?? (await (await camera.getCharacteristic(service.replace("0100", "0105")))?.readValue());
			if (view) {
				if (view.byteLength === 6 && view.getUint8(0) === 1 && view.getUint8(1) === 1) {
					width = view.getUint16(2, true);
					height = view.getUint16(4, true);
					format = width && height ? `JPEG · ${width} × ${height}` : "JPEG";
				}
			}
		} catch {
			// Older firmware has no image information characteristic.
		}
		if (!active()) return;
		if (save.hidden && width && height) sizePreview(width, height);
		select("#format").textContent = format;
		select("#reported-format").textContent = format || "取得できません";
		select("h1").textContent = current.name || "BLE Camera";
		stage("静止画の解像度を確認");
		let capability;
		let note = "解像度の切り替え情報が見つかりません。";
		try {
			capability = await (await camera.getCharacteristic(service.replace("0100", "0107")))?.readValue();
		} catch (error) {
			if (error.name !== "NotFoundError") note = `解像度の読み取りに失敗しました（${error.name}）。`;
		}
		if (!active()) return;
		if (!capability && width && height) {
			stage("撮影経路で解像度を確認");
			try {
				capability = await resolutionSnapshot(command, data);
			} catch {
				note = "解像度の切り替え情報を取得できません。ファームウェアを確認してください。";
			}
			if (!active()) return;
		}
		sizes = stillSizes(width, height, capability);
		if (!width || !height) note = "既定の解像度を取得できませんでした。";
		else if (capability?.byteLength === 1 && capability.getUint8(0) === 0) note = "このカメラは固定解像度です。";
		else if (capability) note = "追加の解像度を確認できませんでした。";
		select("#size-note").textContent = sizes.length > 1 ? "" : note;
		resolution.replaceChildren(
			...sizes.map(({ id, width, height }) => {
				const label = width && height ? `${width} × ${height}` : "サイズ不明";
				return new Option(id ? label : `${label}（既定）`, String(id));
			}),
		);
		resolution.value = "0";
		stage("ライブ通知の探索");
		let channel;
		try {
			channel = await camera.getCharacteristic(service.replace("0100", "0106"));
			if (!channel) throw new DOMException("Live Image", "NotFoundError");
			if (active()) {
				stage("ライブ通知の購読");
				await subscribe(channel, active);
				if (!active()) return;
				liveOutput = channel;
				liveOutput.addEventListener("characteristicvaluechanged", receive);
				liveMode.textContent = "Notify";
			}
		} catch (error) {
			if (!active()) return;
			liveMode.textContent = channel
				? `Indicate（Notify 購読失敗 · ${error.name}）`
				: error.name === "NotFoundError"
					? "Indicate（Live Image 未検出）"
					: `Indicate（探索失敗 · ${error.name}）`;
		}
		if (!active()) return;
		clearTimeout(attempt.timeout);
		output = data;
		output.addEventListener("characteristicvaluechanged", receive);
		shutter = command;
		connect.textContent = "切断";
		finish("接続済み · 「撮影」または「ライブ開始」を押してください。");
	} catch (error) {
		if (!active()) return;
		const cancelled = !device && error.name === "NotFoundError";
		disconnect();
		if (cancelled) {
			status.textContent = "カメラが選択されませんでした。「接続」を押し、一覧からカメラを選んでください。";
			return;
		}
		status.textContent = `接続できませんでした。 ${error.message}`;
	}
};

live.onclick = () => {
	if (stream) {
		if (stream.push) return endPush(stream);
		finish("ライブ停止 · 撮影できます。");
		return;
	}
	if (liveOutput) liveMode.textContent = "Notify";
	stream = { start: performance.now(), frames: 0, notify: !!liveOutput, retries: 0, failures: 0, dropped: 0 };
	mode.disabled = true;
	resolution.disabled = true;
	progress.style.visibility = "hidden";
	live.textContent = "停止";
	live.setAttribute("aria-pressed", "true");
	if (liveOutput && mode.value === "mjpeg") return startPush(stream);
	capture();
};

shoot.onclick = capture;

function dropFrame(request) {
	if (receiver !== request || !stream?.notify) return;
	clearTimeout(timer);
	stream.dropped++;
	if (++stream.failures >= 3) {
		stream.notify = false;
		liveMode.textContent = "Indicate（Notify で3枚連続欠落）";
	}
	return capture();
}

function shutterBytes(id, size) {
	return size ? Uint8Array.of(id, size) : Uint8Array.of(id);
}

async function retryStill(request, size) {
	if (receiver !== request || request.offset || stream) return;
	// Retire the previous ID before awaiting any BLE operation.
	id = (id % 255) + 1;
	const retry = new Receiver(id);
	receiver = retry;
	status.textContent = "画像が届かないため受信を再開して再撮影します…";
	try {
		await resubscribe(output);
		if (receiver !== retry) return;
		retry.sentAt = performance.now();
		await shutter.writeValueWithResponse(shutterBytes(retry.id, size));
		if (receiver === retry && !retry.offset) {
			firstPacketTimer = setTimeout(() => {
				if (receiver === retry && !retry.offset) finish("画像が届きません。カメラを再起動して再接続してください。");
			}, 5000);
		}
	} catch {
		if (receiver === retry) finish("画像の受信を再開できません。再接続してください。");
	}
}

async function capture() {
	const size = stream ? 0 : (sizes.find((size) => size.id === Number(resolution.value))?.id ?? 0);
	resolution.disabled = true;
	live.disabled = !stream;
	shoot.disabled = true;
	if (!stream) progress.value = 0;
	if (!stream?.frames) status.textContent = "撮影リクエストの応答待ち · ペアリングの確認が出たら許可してください。";
	id = (id % 255) + 1;
	const request = new Receiver(id);
	receiver = request;
	timer = setTimeout(() => finish("受信がタイムアウトしました。もう一度撮影してください。"), 60000);
	try {
		const pending = controls.apply();
		if (pending) {
			try {
				await pending;
			} catch {
				if (receiver === request) finish("画質設定を反映できませんでした。再接続してください。");
				return;
			}
			if (receiver !== request) return;
		}
		request.sentAt = performance.now();
		const fast = stream?.notify;
		await shutter.writeValueWithResponse(shutterBytes(request.id, fast ? 1 : size));
		if (!stream && receiver === request && !request.offset)
			firstPacketTimer = setTimeout(() => retryStill(request, size), 3000);
		if (fast && request === receiver && !request.offset) {
			clearTimeout(timer);
			timer = setTimeout(() => dropFrame(request), 3000);
		}
		if (receiver === request && !request.offset && !stream?.frames)
			status.textContent = "撮影リクエスト送信済み · 画像待ち…";
	} catch (error) {
		if (receiver === request) finish(`撮影できませんでした。ペアリングを確認してください。 ${error.message}`);
	}
}

function filename(date) {
	const pad = (value, width = 2) => String(value).padStart(width, "0");
	const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
	const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
	return `camera-${day}-${time}-${pad(date.getMilliseconds(), 3)}.jpg`;
}

function watchPush(session) {
	clearTimeout(timer);
	timer = setTimeout(() => {
		session.dropped++;
		session.refreshSubscriptions = true;
		void retryPush(session, "3秒間データを受信できませんでした");
	}, 3000);
}

function retryPush(session, reason) {
	if (session.push.stopping) return;
	session.failures = 0;
	if (++session.retries <= 2) return endPush(session, "restart");
	return endPush(session, "stop", `MJPEG を停止しました。再試行後も配信できません。${reason}`);
}

function startPush(session) {
	select("#sample").textContent = "";
	shoot.disabled = true;
	status.textContent = session.retries
		? `MJPEG 配信を再試行しています（${session.retries}/2）…`
		: "MJPEG 配信を開始しています…";
	liveMode.textContent = "MJPEG · Notify";
	const push = {
		unpackMs: 0,
		decodeMs: 0,
		shown: 0,
		grantMs: 0,
		grants: 0,
		sampleNumber: 0,
		count: 0,
		writing: Promise.resolve(),
		ready: false,
	};
	session.push = push;
	push.writing = push.writing
		.then(async () => {
			const active = () => stream === session && session.push === push && !push.stopping;
			if (!active()) return;
			if (session.refreshSubscriptions) {
				session.refreshSubscriptions = false;
				await resubscribe(output, () => stream === session);
				if (!active()) return;
				await resubscribe(liveOutput, () => stream === session);
				if (!active()) return;
			}
			await controls.apply();
			if (!active()) return;
			id = (id % 255) + 1;
			receiver = new Receiver(id);
			receiver.sentAt = performance.now();
			push.ready = true;
			push.sample = push.displayStart = performance.now();
			await shutter.writeValueWithResponse(Uint8Array.of(0, 2, id));
			if (session.push === push && stream === session && !push.stopping) watchPush(session);
		})
		.catch((error) => {
			if (stream === session && !push.stopping) finish(`配信開始に失敗しました。${error.message}`);
		});
	return push.writing;
}

async function endPush(session, action = "stop", message = "ライブ停止 · 撮影できます。") {
	const push = session.push;
	if (!push || push.stopping) return;
	push.stopping = true;
	clearTimeout(timer);
	receiver = undefined;
	live.disabled = true;
	try {
		await push.writing;
		if (stream !== session) return;
		if (push.ready) await shutter.writeValueWithResponse(Uint8Array.of(0, 3));
		if (stream !== session) return;
		session.push = undefined;
		live.disabled = false;
		// Skip IDs that may already be queued by the peripheral.
		id = ((id + (push.scanPrefix ? 4 : 2)) % 255) + 1;
		if (action === "restart") return startPush(session);
		progress.value = 0;
		finish(message);
	} catch (error) {
		if (stream === session) finish(`配信停止に失敗しました。${error.message}`);
	}
}

async function queuePreview(session, push, frameData) {
	if (push.decoding) {
		if (push.latest) session.dropped++;
		push.latest = frameData;
		return;
	}
	push.decoding = true;
	while (frameData && stream === session && session.push === push && !push.stopping) {
		push.latest = undefined;
		await display(frameData, push);
		frameData = push.latest;
	}
	push.decoding = false;
}

function advancePush(session, push, frameData) {
	if (controls.changed()) return endPush(session, "restart");
	id = (id % 255) + 1;
	receiver = new Receiver(id);
	receiver.sentAt = performance.now();
	return queuePreview(session, push, frameData);
}

function supportsPackedJPEG() {
	try {
		new DecompressionStream("deflate-raw");
		return true;
	} catch {
		return false;
	}
}

function writeStreamCommand(session, push, command) {
	push.writing = push.writing
		.then(async () => {
			if (stream !== session || push.stopping) return;
			const started = performance.now();
			await shutter.writeValueWithResponse(Uint8Array.of(0, command));
			if (command === 4) {
				push.grantMs += performance.now() - started;
				push.grants++;
			}
		})
		.catch(() => {
			if (stream === session && !push.stopping) void retryPush(session, "継続要求に失敗しました");
		});
}

async function receive(event) {
	const request = receiver;
	if (!request) return;
	const push = stream?.push;
	if (push && (!push.ready || push.stopping)) return;
	try {
		const view = event.target.value;
		if (view.byteLength && view.getUint8(0) !== request.id) return;
		const first = request.offset === 0;
		const bytes = request.push(view, push?.prefix, push?.scanPrefix);
		// The first valid fragment proves the server spent the second credit.
		if (push && first && ++push.count % 2 === 0 && !controls.changed()) writeStreamCommand(stream, push, 4);
		clearTimeout(firstPacketTimer);
		if (push) watchPush(stream);
		else if (stream?.notify) {
			clearTimeout(timer);
			if (!bytes) timer = setTimeout(() => dropFrame(request), 3000);
		}
		if (!request.bytes) return;
		if (!stream) {
			status.textContent = `画像を受信中 · ${request.offset} / ${request.bytes.length} bytes`;
			progress.value = request.offset / request.bytes.length;
		}
		if (!bytes) return;
		if (push?.count === 1 && bytes.length > prefixSize && supportsPackedJPEG()) {
			push.prefix = bytes.slice(0, prefixSize);
			writeStreamCommand(stream, push, 5);
		}
		if (push?.count === 1 && bytes.length > scanStart && bytes[609] === 255 && bytes[610] === 218) {
			push.scanPrefix = bytes.slice(0, scanStart);
			writeStreamCommand(stream, push, 6);
		}
		const frameData = { request, bytes, receivedAt: new Date(Date.now()), received: performance.now() };
		if (push) {
			request.number = push.count;
			return advancePush(stream, push, frameData);
		}
		return display(frameData);
	} catch (error) {
		if (push) {
			stream.dropped++;
			return retryPush(stream, error.message);
		}
		if (stream?.notify) return dropFrame(request);
		if (request === receiver) finish(`${error.message}。もう一度撮影してください。`);
	}
}

async function display({ request, bytes, receivedAt, received }, push = undefined) {
	let url;
	try {
		if (request.scan) bytes = unpackScan(bytes, push.scanPrefix);
		else if (request.packed) {
			bytes = await unpackJPEG(bytes, push.prefix);
			if (stream?.push !== push || push.stopping) return;
		}
		const unpacked = performance.now();
		url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
		const preview = new Image();
		preview.src = url;
		await preview.decode();
		if (push ? stream?.push !== push || push.stopping : request !== receiver) return;
		select("#frame-id").textContent = String(request.id);
		select("#receive-time").textContent = `${Math.round(received - request.sentAt)} ms`;
		select("#decode-time").textContent = `${(performance.now() - received).toFixed(1)} ms`;
		if (!save.hidden) URL.revokeObjectURL(save.href);
		sizePreview(preview.naturalWidth, preview.naturalHeight);
		const filtered = !!push && smoothPreview(preview);
		canvas.hidden = !filtered;
		if (!filtered) photo.src = url;
		save.href = url;
		save.download = filename(receivedAt);
		url = undefined;
		select("#empty").hidden = true;
		photo.hidden = filtered;
		save.hidden = false;
		select("#format").textContent = `JPEG · ${preview.naturalWidth} × ${preview.naturalHeight}`;
		select("#last-frame").textContent =
			`${preview.naturalWidth} × ${preview.naturalHeight} · ${bytes.length.toLocaleString("ja-JP")} B`;
		if (stream) {
			if (!push) clearTimeout(timer);
			stream.frames++;
			if (push) {
				push.shown++;
				push.unpackMs += unpacked - received;
				push.decodeMs += performance.now() - unpacked;
				if (request.number % 150 === 0) {
					const now = performance.now();
					const count = request.number - push.sampleNumber;
					push.sampleNumber = request.number;
					const rx = ((count * 1000) / (received - push.sample)).toFixed(2);
					const grant = push.grants ? (push.grantMs / push.grants).toFixed(2) : "—";
					const info = `n=${request.number} id=${request.id} rx=${rx} fps shown=${push.shown} fps=${((push.shown * 1000) / (now - push.displayStart)).toFixed(2)} unpack=${(push.unpackMs / push.shown).toFixed(2)} decode=${(push.decodeMs / push.shown).toFixed(2)} grant=${grant}`;
					console.info(`MJPEG ${info}`);
					select("#sample").textContent =
						`直近${count}枚 · 受信 ${rx} fps · 表示 ${((push.shown * 1000) / (now - push.displayStart)).toFixed(2)} fps`;
					push.sample = received;
					push.displayStart = now;
					push.shown = push.unpackMs = push.decodeMs = push.grantMs = push.grants = 0;
				}
			}
			stream.retries = 0;
			stream.failures = 0;
			const fps = (1000 * stream.frames) / (performance.now() - stream.start);
			status.textContent = `ライブ · ${push ? "MJPEG · Notify" : stream.notify ? "Notify" : "Indicate"} · 欠落 ${stream.dropped} 枚 · 平均 ${fps.toFixed(2)} fps · ${stream.frames} 枚 · ${bytes.length} bytes`;
			if (!push) return capture();
			return;
		}
		finish(`受信完了 · ${preview.naturalWidth} × ${preview.naturalHeight} · ${bytes.length} bytes`);
	} catch (error) {
		if (push) {
			if (stream?.push !== push || push.stopping) return;
			stream.dropped++;
			if (++stream.failures >= 3) void retryPush(stream, "画像をデコードできませんでした");
			return;
		}
		if (stream?.notify) return dropFrame(request);
		if (request === receiver) finish(`${error.message}。もう一度撮影してください。`);
	} finally {
		if (url) URL.revokeObjectURL(url);
	}
}
