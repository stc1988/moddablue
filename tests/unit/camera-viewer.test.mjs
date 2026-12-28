import assert from "node:assert/strict";
import test from "node:test";
import {
	capabilities,
	configuration,
	encodeImageInfo,
	image,
	imageInfo,
	packet,
	service,
	shutter,
} from "../../modules/camera/protocol.js";

test("live viewer requests one frame at a time and ignores late data after stop", async (t) => {
	const ui = {};
	const writes = [];
	const fast = [];
	const settings = [];
	let receive;
	let cached = false;
	let stops = 0;
	const subscriptions = [];
	const data = {
		async startNotifications() {
			subscriptions.push("start");
		},
		async stopNotifications() {
			stops++;
			subscriptions.push("stop");
		},
		addEventListener(_, handler) {
			receive = handler;
		},
		removeEventListener() {},
	};
	const command = {
		async writeValueWithResponse(bytes) {
			if (bytes[0] === 0) {
				if (bytes[1] === 7) {
					const payload = cached ? Uint8Array.of(2, 3, 128, 2, 224, 1) : Uint8Array.of(0);
					receive({ target: { value: new DataView(packet(payload, 0, 0, 244).buffer) } });
					return;
				}
				if (bytes[1] !== 1) {
					fast.push([...bytes]);
					return;
				}
				if (!cached) return;
				if (bytes.length > 2) assert.deepEqual([...bytes], [0, 1, 1, 254]);
				const payload = Uint8Array.of(1, 1, 64, 1, 240, 0, 4, 1, 1, 253, 3, 1, 1, bytes[3] ?? 0);
				receive({ target: { value: new DataView(packet(payload, 0, 0, 244).buffer) } });
				return;
			}
			if (bytes.length === 2) {
				fast.push([...bytes]);
				return;
			}
			assert.equal(bytes.length, 1);
			const [id] = bytes;
			writes.push(id);
		},
	};
	let current = [1, 1, 1, 2, 0, 3, 0];
	const config = {
		async readValue() {
			return new DataView(Uint8Array.from(current).buffer);
		},
		async writeValueWithResponse(bytes) {
			settings.push([...bytes]);
			current = [...bytes];
		},
	};
	const limits = {
		async readValue() {
			return new DataView(Uint8Array.of(1, 1, -3, 3, 2, -3, 3, 3, -4, 4).buffer);
		},
	};
	const info = {
		async readValue() {
			return new DataView(encodeImageInfo({ imageType: "jpeg", width: 640, height: 480 }).buffer);
		},
	};
	const camera = {
		async getCharacteristic(uuid) {
			return { [imageInfo]: info, [capabilities]: limits, [configuration]: config, [image]: data, [shutter]: command }[
				uuid
			];
		},
	};
	const gatt = {
		async connect() {
			return this;
		},
		async getPrimaryService(uuid) {
			assert.equal(uuid, service);
			return camera;
		},
		disconnect() {},
	};
	const device = { gatt, addEventListener() {}, removeEventListener() {} };
	globalThis.Option = class {
		constructor(text, value) {
			Object.assign(this, { text, value });
		}
	};
	globalThis.document = {
		querySelector(key) {
			ui[key] ??= {
				hidden: true,
				style: {
					setProperty(key, value) {
						this[key] = value;
					},
				},
				value: "0",
				get valueAsNumber() {
					return Number(this.value);
				},
				setAttribute() {},
				replaceChildren(...options) {
					this.options = options;
				},
			};
			return ui[key];
		},
	};
	globalThis.Image = class {
		naturalWidth = 320;
		naturalHeight = 240;
		async decode() {}
	};
	Object.defineProperty(navigator, "bluetooth", {
		configurable: true,
		value: {
			async requestDevice() {
				return device;
			},
		},
	});
	t.after(() => {
		if (ui.a?.href) URL.revokeObjectURL(ui.a.href);
		Reflect.deleteProperty(navigator, "bluetooth");
		Reflect.deleteProperty(globalThis, "document");
		Reflect.deleteProperty(globalThis, "Option");
		Reflect.deleteProperty(globalThis, "Image");
	});
	await import("../../web/ble-camera/viewer.mjs");
	const live = ui["#live"],
		shoot = ui["#shoot"];
	assert.equal(ui["#brightness"].disabled, true);
	await ui["#connect"].onclick();
	assert.equal(ui["#format"].textContent, "JPEG · 640 × 480");
	assert.match(ui["#live-mode"].textContent, /未検出/);
	assert.deepEqual(
		ui["#resolution"].options.map((o) => o.text),
		["640 × 480（既定）"],
	);
	assert.equal(ui["#resolution"].disabled, true);
	assert.equal(ui.figure.style.width, "640px");
	assert.equal(ui.figure.style.aspectRatio, "640 / 480");
	assert.equal(ui["#brightness"].value, "1");
	assert.equal(ui["#brightness"].min, "-3");
	assert.equal(ui["#reported-format"].textContent, "JPEG · 640 × 480");
	assert.equal(ui["#brightness-range"].textContent, "-3 〜 3");
	assert.equal(ui["#denoise-range"].textContent, "非対応");
	assert.equal(ui["#contrast-reported"].textContent, "0");
	assert.equal(ui["#denoise"].disabled, true);
	assert.equal(ui["#saturation"].max, "4");
	t.after(() => {
		if (!live.disabled) ui["#connect"].onclick();
	});
	const deliver = (id, offset) =>
		receive({ target: { value: new DataView(packet(new Uint8Array(30), id, offset, 20).buffer) } });
	live.onclick();
	assert.match(ui.p.textContent, /応答待ち/);
	assert.equal(shoot.disabled, true);
	await deliver(1, 0);
	assert.equal(ui.progress.style.visibility, "hidden");
	assert.equal(ui.progress.value, 0);
	assert.doesNotMatch(ui.p.textContent, /15 \/ 30 bytes/);
	assert.deepEqual(writes, [1]);
	ui["#brightness"].value = "-3";
	ui["#contrast"].value = "2";
	ui["#saturation"].value = "-4";
	ui["#contrast"].oninput();
	assert.equal(ui["#brightness-reported"].textContent, "1");
	assert.equal(ui["#contrast-value"].value, "+2");
	let now = new Date(2026, 0, 2, 3, 4, 5, 6).getTime();
	t.mock.method(Date, "now", () => now);
	const decoding = deliver(1, 15);
	assert.deepEqual(writes, [1]);
	await decoding;
	assert.equal(ui["#frame-id"].textContent, "1");
	assert.match(ui["#receive-time"].textContent, /^\d+ ms$/);
	assert.match(ui["#decode-time"].textContent, /^\d+\.\d ms$/);
	assert.equal(ui.figure.style.width, "320px");
	assert.equal(ui.figure.style.aspectRatio, "320 / 240");
	assert.equal(ui["#brightness-reported"].textContent, "-3");
	assert.equal(ui["#last-frame"].textContent, "320 × 240 · 30 B");
	assert.equal(ui["#reported-format"].textContent, "JPEG · 640 × 480");
	assert.deepEqual(writes, [1, 2]);
	assert.deepEqual(settings, [[1, 1, 253, 2, 2, 3, 252]]);
	ui["#reset"].onclick();
	assert.equal(ui["#brightness-reported"].textContent, "-3");
	assert.equal(ui["#contrast-value"].value, "0");
	const photo = ui.img.src;
	const zoom = ui["#zoom"];
	assert.equal(zoom.value, "100");
	for (const percent of [25, 50, 75]) {
		zoom.value = String(percent);
		zoom.oninput();
		assert.equal(ui.figure.style.width, `${(320 * percent) / 100}px`);
		assert.equal(ui["#zoom-value"].value, `${percent}%`);
	}
	zoom.value = "200";
	zoom.oninput();
	assert.equal(ui.figure.style.width, "640px");
	assert.equal(ui.figure.style["--zoom"], "2");
	assert.equal(ui["#zoom-value"].value, "200%");
	assert.equal(ui.a.href, photo);
	assert.equal(ui.a.download, "camera-20260102-030405-006.jpg");
	now++;
	assert.match(photo, /^blob:/);
	await deliver(2, 0);
	live.onclick();
	await deliver(2, 15);
	assert.equal(ui.img.src, photo);
	assert.equal(ui.a.download, "camera-20260102-030405-006.jpg");
	assert.equal(shoot.disabled, false);
	await shoot.onclick();
	assert.equal(ui["#brightness-reported"].textContent, "1");
	assert.deepEqual(settings[1], [1, 1, 1, 2, 0, 3, 0]);
	await deliver(3, 0);
	assert.equal(ui.progress.style.visibility, "");
	assert.equal(ui.progress.value, 0.5);
	assert.match(ui.p.textContent, /15 \/ 30 bytes/);
	await deliver(3, 15);
	assert.equal(ui.figure.style.width, "640px");
	zoom.value = "100";
	zoom.oninput();
	assert.equal(ui.figure.style.width, "320px");
	assert.deepEqual(writes, [1, 2, 3]);
	assert.notEqual(ui.img.src, photo);
	assert.equal(ui.a.download, "camera-20260102-030405-007.jpg");
	live.onclick();
	for (let offset = 0; offset < 956; offset += 239) {
		await receive({ target: { value: new DataView(packet(new Uint8Array(1500), 4, offset, 244).buffer) } });
	}
	await ui["#connect"].onclick();
	assert.equal(live.disabled, true);
	assert.equal(ui["#last-frame"].textContent, "—");
	for (const key of ["#frame-id", "#receive-time", "#decode-time"]) assert.equal(ui[key].textContent, "—");
	assert.equal(ui["#reported-format"].textContent, "—");
	assert.equal(ui["#brightness-reported"].textContent, "—");
	await deliver(4, 0);
	assert.deepEqual(writes, [1, 2, 3, 4]);
	assert.equal(settings.length, 2);
	assert.equal(ui["#brightness"].disabled, true);
	camera.getCharacteristic = async (uuid) => ({ [image]: data, [shutter]: command })[uuid];
	await ui["#connect"].onclick();
	assert.match(ui["#hint"].textContent, /設定応答/);
	assert.equal(ui["#brightness"].disabled, true);
	assert.equal(shoot.disabled, false);
	await shoot.onclick();
	assert.deepEqual(writes, [1, 2, 3, 4, 5]);
	await ui["#connect"].onclick();
	cached = true;
	await ui["#connect"].onclick();
	assert.equal(ui["#resolution"].disabled, false);
	assert.equal(ui["#brightness"].disabled, false);
	assert.equal(ui["#reported-format"].textContent, "JPEG · 320 × 240");
	ui["#brightness"].value = "-2";
	await shoot.onclick();
	assert.equal(ui["#brightness-reported"].textContent, "-2");
	assert.equal(writes.at(-1), 6);
	await ui["#connect"].onclick();
	camera.getCharacteristic = async (uuid) =>
		({
			[image]: data,
			[shutter]: command,
			[service.replace("0100", "0106")]: data,
			[imageInfo]: {
				async readValue() {
					return new DataView(encodeImageInfo({ width: 320, height: 240 }).buffer);
				},
			},
			[service.replace("0100", "0107")]: {
				async readValue() {
					return new DataView(Uint8Array.of(2, 2, 64, 1, 240, 0, 3, 128, 2, 224, 1).buffer);
				},
			},
			[capabilities]: limits,
			[configuration]: config,
		})[uuid];
	current = [1, 1, 1, 2, 0, 3, 0];
	subscriptions.length = 0;
	assert.equal(ui["#resolution"].disabled, true);
	await ui["#connect"].onclick();
	assert.equal(ui["#resolution"].disabled, false);
	assert.deepEqual(
		ui["#resolution"].options.map((o) => o.text),
		["320 × 240（既定）", "640 × 480"],
	);
	assert.equal(ui["#resolution"].value, "0");
	ui["#resolution"].value = "3";
	assert.deepEqual(subscriptions, ["start", "stop", "start", "start", "stop", "start"]);
	live.onclick();
	await deliver(7, 0);
	await deliver(7, 15);
	assert.match(ui.p.textContent, /Notify/);
	assert.equal(ui["#live-mode"].textContent, "Notify");
	await deliver(8, 15);
	await deliver(9, 15);
	await deliver(10, 15);
	assert.deepEqual(fast, [
		[7, 1],
		[8, 1],
		[9, 1],
		[10, 1],
	]);
	assert.equal(writes.at(-1), 11);
	await deliver(11, 0);
	await deliver(11, 15);
	assert.match(ui.p.textContent, /Indicate.*欠落 3/);
	assert.match(ui["#live-mode"].textContent, /3枚連続欠落/);
	live.onclick();
	await shoot.onclick();
	assert.deepEqual(fast.pop(), [13, 3]);
	await ui["#connect"].onclick();
	t.mock.timers.enable({ apis: ["setTimeout"] });
	await ui["#connect"].onclick();
	const baseline = stops;
	await shoot.onclick();
	t.mock.timers.tick(3000);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(stops, baseline + 1);
	assert.deepEqual(writes.slice(-2), [14, 15]);
	await deliver(14, 0);
	await deliver(15, 0);
	t.mock.timers.tick(6000);
	assert.equal(shoot.disabled, true);
	await deliver(15, 15);
	assert.equal(ui["#frame-id"].textContent, "15");
	await shoot.onclick();
	t.mock.timers.tick(3000);
	await new Promise((resolve) => setImmediate(resolve));
	t.mock.timers.tick(5000);
	assert.equal(shoot.disabled, false);
	assert.match(ui.p.textContent, /再起動/);
	assert.deepEqual(writes.slice(-2), [16, 17]);
	ui["#mode"].value = "mjpeg";
	await live.onclick();
	assert.equal(ui.progress.style.visibility, "hidden");
	assert.deepEqual(fast.at(-1), [0, 2, 18]);
	const beforeGrant = fast.length;
	await deliver(18, 0);
	await deliver(18, 15);
	await deliver(20, 0);
	assert.equal(fast.length, beforeGrant);
	await deliver(19, 0);
	assert.deepEqual(fast.slice(beforeGrant), [[0, 4]]);
	await deliver(19, 15);
	assert.equal(fast.length, beforeGrant + 1);
	assert.match(ui.p.textContent, /MJPEG/);
	assert.deepEqual(fast.at(-1), [0, 4]);
	await live.onclick();
	assert.equal(ui.progress.style.visibility, "");
	assert.deepEqual(fast.at(-1), [0, 3]);
	await deliver(20, 0);
	assert.equal(ui["#frame-id"].textContent, "19");
	await live.onclick();
	const first = fast.at(-1)[2];
	config.readValue = async () => new DataView(Uint8Array.of(1, 1, current[2], 2, 0, 3, 0).buffer);
	ui["#brightness"].value = "-2";
	await deliver(first, 0);
	await deliver(first, 15);
	assert.deepEqual(fast.at(-2), [0, 3]);
	assert.equal(fast.at(-1)[1], 2);
	assert.equal(ui["#brightness-reported"].textContent, "-2");
	const next = fast.at(-1)[2];
	let release;
	globalThis.Image.prototype.decode = () =>
		new Promise((resolve) => {
			release = resolve;
		});
	await deliver(next, 0);
	const slow = deliver(next, 15);
	for (const n of [next + 1, next + 2]) {
		await deliver(n, 0);
		await deliver(n, 15);
	}
	globalThis.Image.prototype.decode = async () => {};
	release();
	await slow;
	assert.equal(ui["#frame-id"].textContent, String(next + 2));
	assert.match(ui.p.textContent, /欠落 1/);
	subscriptions.length = 0;
	t.mock.timers.tick(3000);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(ui["#mode"].value, "mjpeg");
	assert.deepEqual(subscriptions, ["stop", "start", "stop", "start"]);
	assert.equal(fast.at(-1)[1], 2);
	const retry = fast.at(-1)[2];
	await deliver(retry, 0);
	await deliver(retry, 15);
	assert.equal(ui["#frame-id"].textContent, String(retry));
	for (let attempt = 0; attempt < 3; attempt++) {
		await deliver(attempt === 0 ? retry + 1 : fast.at(-1)[2], 15);
		assert.equal(ui["#mode"].value, "mjpeg");
		assert.equal(fast.at(-1)[1], attempt < 2 ? 2 : 3);
	}
	assert.match(ui.p.textContent, /MJPEG.*停止.*欠け/);
	assert.equal(ui["#mode"].disabled, false);
	assert.equal(live.textContent, "ライブ開始");
	await ui["#connect"].onclick();

	const read = limits.readValue;
	let resolveRead;
	limits.readValue = () =>
		new Promise((resolve) => {
			resolveRead = resolve;
		});
	const blocked = ui["#connect"].onclick();
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(ui["#connect"].textContent, "キャンセル");
	assert.match(ui.p.textContent, /画質範囲/);
	t.mock.timers.tick(15000);
	assert.match(ui.p.textContent, /画質範囲.*応答がありません/);
	assert.equal(ui["#connect"].disabled, false);
	assert.equal(shoot.disabled, true);
	limits.readValue = read;
	await ui["#connect"].onclick();
	resolveRead(await read());
	await blocked;
	t.mock.timers.tick(15000);
	assert.match(ui.p.textContent, /接続済み/);
	assert.equal(shoot.disabled, false);
	await ui["#connect"].onclick();
	await ui["#connect"].onclick();
	ui["#resolution"].value = "3";
	await shoot.onclick();
	assert.equal(ui["#resolution"].disabled, true);
	assert.equal(fast.at(-1)[1], 3);
	const original = fast.at(-1)[0];
	t.mock.timers.tick(3000);
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(fast.at(-1), [(original % 255) + 1, 3]);
	await ui["#connect"].onclick();
	navigator.bluetooth.requestDevice = async () => {
		throw new DOMException("User cancelled the requestDevice() chooser.", "NotFoundError");
	};
	await ui["#connect"].onclick();
	assert.match(ui.p.textContent, /選択されませんでした/);
	assert.equal(ui["#connect"].disabled, false);
});

test("normalized sliders accept sensor rounding and preserve pending edits", async () => {
	const { createControls } = await import("../../web/ble-camera/controls.mjs");
	const ui = {};
	const controls = createControls(
		(key) =>
			(ui[key] ??= {
				disabled: true,
				get valueAsNumber() {
					return Number(this.value);
				},
			}),
	);
	const view = (...bytes) => new DataView(Uint8Array.from(bytes).buffer);
	let current = 50;
	const writes = [];
	const camera = {
		getCharacteristic(uuid) {
			if (uuid === capabilities) return { readValue: () => view(1, 1, 0, 100) };
			return {
				readValue: () => view(1, 1, current),
				writeValueWithResponse(bytes) {
					writes.push([...bytes]);
					current = Math.round(bytes[2] / 25) * 25;
				},
			};
		},
	};
	await controls.load(camera, service, () => true);
	const input = ui["#brightness"];
	assert.deepEqual([input.min, input.max, ui["#brightness-value"].value], ["0", "100", "50"]);
	input.value = "71";
	await controls.apply();
	assert.equal(input.value, "75");
	assert.equal(controls.changed(), false);
	input.value = "1";
	const applying = controls.apply();
	input.value = "100";
	await applying;
	assert.equal(ui["#brightness-reported"].textContent, "0");
	assert.equal(controls.changed(), true);
	await controls.apply();
	assert.deepEqual(writes, [
		[1, 1, 71],
		[1, 1, 1],
		[1, 1, 100],
	]);
});

test("still choices follow advertised IDs and fall back to the default for invalid lists", async () => {
	const { stillSizes } = await import("../../web/ble-camera/resolutions.mjs");
	const parse = (...bytes) => stillSizes(160, 120, new DataView(Uint8Array.of(...bytes).buffer));
	const defaults = [{ id: 0, width: 160, height: 120 }];
	assert.deepEqual(parse(2, 9, 128, 2, 224, 1), [...defaults, { id: 9, width: 640, height: 480 }]);
	assert.deepEqual(parse(1), [...defaults, { id: 2, width: 320, height: 240 }, { id: 3, width: 640, height: 480 }]);
	assert.deepEqual(stillSizes(320, 240, new DataView(Uint8Array.of(1).buffer)), [
		{ id: 0, width: 320, height: 240 },
		{ id: 3, width: 640, height: 480 },
	]);
	for (const bytes of [[0], [1, 2], [2, 9, 128], [2, 1, 128, 2, 224, 1], [2, 9, 128, 2, 224, 1, 9, 64, 1, 240, 0]])
		assert.deepEqual(parse(...bytes), defaults);
});
