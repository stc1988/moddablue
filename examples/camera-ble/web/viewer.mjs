import { createControls } from "./controls.mjs";
import { snapshot } from "./metadata.mjs";
import { Receiver } from "./receiver.js";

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

let device,
	shutter,
	output,
	receiver,
	timer,
	stream,
	id = 0;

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

function finish(message) {
	clearTimeout(timer);
	stream = undefined;
	live.textContent = "ライブ開始";
	live.setAttribute("aria-pressed", "false");
	live.disabled = !shutter;
	receiver = undefined;
	status.textContent = message;
	shoot.disabled = !shutter;
}

function disconnect(event) {
	const interrupted = event?.type === "gattserverdisconnected";
	const received = receiver?.offset ?? 0;
	const frames = stream?.frames ?? 0;
	output?.removeEventListener("characteristicvaluechanged", receive);
	device?.removeEventListener("gattserverdisconnected", disconnect);
	device?.gatt.disconnect();
	device = shutter = output = undefined;
	controls.clear();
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
	status.textContent = "接続中です。ペアリングの確認が出たら許可してください。";
	try {
		device = await navigator.bluetooth.requestDevice({ filters: [{ services: [service] }] });
		const current = device;
		current.addEventListener("gattserverdisconnected", disconnect);
		const server = await current.gatt.connect();
		const camera = await server.getPrimaryService(service);
		const command = await camera.getCharacteristic(service.replace("0100", "0101"));
		const data = await camera.getCharacteristic(service.replace("0100", "0102"));
		status.textContent = "画像の受信を準備中…";
		await data.startNotifications();
		if (current !== device) return;
		status.textContent = "対応する画質項目を確認中…";
		const reported = await controls.load(
			camera,
			service,
			() => current === device,
			(bytes) => snapshot(command, data, bytes),
		);
		if (current !== device) return;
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
		if (current !== device) return;
		if (save.hidden && width && height) sizePreview(width, height);
		select("#format").textContent = format;
		select("#reported-format").textContent = format || "取得できません";
		select("h1").textContent = current.name || "BLE Camera";
		output = data;
		output.addEventListener("characteristicvaluechanged", receive);
		shutter = command;
		connect.textContent = "切断";
		finish("接続済み · 「撮影」または「ライブ開始」を押してください。");
	} catch (error) {
		disconnect();
		status.textContent = `接続できませんでした。 ${error.message}`;
	} finally {
		connect.disabled = false;
	}
};

live.onclick = () => {
	if (stream) {
		progress.value = 0;
		finish("ライブ停止 · 撮影できます。");
		return;
	}
	stream = { start: performance.now(), frames: 0 };
	live.textContent = "停止";
	live.setAttribute("aria-pressed", "true");
	capture();
};

shoot.onclick = capture;

async function capture() {
	live.disabled = !stream;
	shoot.disabled = true;
	progress.value = 0;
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
		await shutter.writeValueWithResponse(Uint8Array.of(request.id));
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

async function receive(event) {
	const request = receiver;
	if (!request) return;
	let url;
	try {
		const bytes = request.push(event.target.value);
		if (!request.bytes) return;
		if (!stream?.frames) status.textContent = `画像を受信中 · ${request.offset} / ${request.bytes.length} bytes`;
		progress.value = request.offset / request.bytes.length;
		if (!bytes) return;
		const receivedAt = new Date(Date.now());
		const received = performance.now();
		url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
		const preview = new Image();
		preview.src = url;
		await preview.decode();
		if (request !== receiver) return;
		select("#frame-id").textContent = String(request.id);
		select("#receive-time").textContent = `${Math.round(received - request.sentAt)} ms`;
		select("#decode-time").textContent = `${(performance.now() - received).toFixed(1)} ms`;
		if (!save.hidden) URL.revokeObjectURL(save.href);
		sizePreview(preview.naturalWidth, preview.naturalHeight);
		photo.src = save.href = url;
		save.download = filename(receivedAt);
		url = undefined;
		select("#empty").hidden = true;
		photo.hidden = save.hidden = false;
		select("#format").textContent = `JPEG · ${preview.naturalWidth} × ${preview.naturalHeight}`;
		select("#last-frame").textContent =
			`${preview.naturalWidth} × ${preview.naturalHeight} · ${bytes.length.toLocaleString("ja-JP")} B`;
		if (stream) {
			clearTimeout(timer);
			stream.frames++;
			const fps = (1000 * stream.frames) / (performance.now() - stream.start);
			status.textContent = `ライブ · 平均 ${fps.toFixed(2)} fps · ${stream.frames} 枚 · ${bytes.length} bytes`;
			return capture();
		}
		finish(`受信完了 · ${preview.naturalWidth} × ${preview.naturalHeight} · ${bytes.length} bytes`);
	} catch (error) {
		if (request === receiver) finish(`${error.message}。もう一度撮影してください。`);
	} finally {
		if (url) URL.revokeObjectURL(url);
	}
}
