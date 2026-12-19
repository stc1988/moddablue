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
let device,
	shutter,
	output,
	receiver,
	timer,
	stream,
	id = 0;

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
	connect.textContent = "接続";
	progress.value = 0;
	finish(
		interrupted
			? `BLE 接続が切れました。完了 ${frames} 枚 · 切断時の受信量 ${received} bytes · 再接続してください。`
			: "未接続 · 接続して M12 Cam を選んでください。",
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
		output = data;
		output.addEventListener("characteristicvaluechanged", receive);
		shutter = command;
		connect.textContent = "切断";
		finish("接続済み · 撮影できます。");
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
	if (!stream?.frames) status.textContent = stream ? "ライブ · 最初の画像を受信中…" : "画像を受信中…";
	id = (id % 255) + 1;
	const request = new Receiver(id);
	receiver = request;
	timer = setTimeout(() => finish("受信がタイムアウトしました。もう一度撮影してください。"), 60000);
	try {
		await shutter.writeValueWithResponse(Uint8Array.of(id));
		if (receiver === request && !request.offset && !stream?.frames)
			status.textContent = "撮影リクエスト送信済み · 画像待ち…";
	} catch (error) {
		if (receiver === request) finish(`撮影できませんでした。ペアリングを確認してください。 ${error.message}`);
	}
}

async function receive(event) {
	const request = receiver;
	if (!request) return;
	let url;
	try {
		const bytes = request.push(event.target.value);
		if (!request.bytes) return;
		progress.value = request.offset / request.bytes.length;
		if (!bytes) return;
		url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
		const preview = new Image();
		preview.src = url;
		await preview.decode();
		if (request !== receiver) return;
		if (!save.hidden) URL.revokeObjectURL(save.href);
		photo.src = save.href = url;
		url = undefined;
		select("#empty").hidden = true;
		photo.hidden = save.hidden = false;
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
