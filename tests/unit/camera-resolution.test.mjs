import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("../resolve.mjs", import.meta.url, {
	data: {
		"embedded:io/image/in/camera": "data:text/javascript,export default globalThis.TestCamera",
		"commodetto/Bitmap": "data:text/javascript,export default {}",
		"mc/config": "data:text/javascript,export default {}",
		"moddablue/camera": "data:text/javascript,export default globalThis.TestServer",
		timer: "data:text/javascript,export default {set:(fn,ms)=>setTimeout(fn,ms)}",
	},
});

test("M12 reopens only when dimensions change and reapplies controls before offering fresh frames", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	let camera, options;
	const offered = [];
	globalThis.native = () => () => {};
	globalThis.TestServer = class {
		constructor(settings) {
			options = settings;
		}
		offer(frame) {
			offered.push(camera.width);
			frame.close();
		}
	};
	globalThis.TestCamera = class {
		configuration = { contrast: 50 };
		identification = { model: "OV3660" };
		constructor(settings) {
			Object.assign(this, settings);
			camera = this;
		}
		configure(values) {
			Object.assign(this.configuration, values);
		}
		start() {
			this.running = true;
		}
		stop() {
			this.running = false;
		}
		close() {
			assert.equal(this.running, false);
			this.closed = true;
		}
		read() {
			return { close() {} };
		}
	};
	t.after(() => {
		Reflect.deleteProperty(globalThis, "TestServer");
		Reflect.deleteProperty(globalThis, "TestCamera");
		Reflect.deleteProperty(globalThis, "native");
	});
	await import("../../examples/ble-camera/main.js");
	assert.deepEqual(options.stillSizes, [
		{ id: 2, width: 320, height: 240 },
		{ id: 3, width: 640, height: 480 },
	]);
	options.onConfigure({ contrast: 75 });
	for (const width of [640, 320]) {
		const previous = camera;
		options.onResolution(width === 640 ? 640 : 0);
		camera.onReadable();
		assert.equal(previous.running, false);
		t.mock.timers.tick(150);
		assert.equal(previous.closed, true);
		assert.equal(camera.width, width);
		assert.equal(camera.height, (width * 3) / 4);
		assert.equal(camera.configuration.contrast, 75);
		for (let i = 0; i < 3; i++) camera.onReadable();
		assert.deepEqual(offered, []);
		camera.onReadable();
		assert.deepEqual(offered.splice(0), [width]);
		options.onResolution(width);
		camera.onReadable();
		assert.deepEqual(offered.splice(0), [width]);
	}
});
