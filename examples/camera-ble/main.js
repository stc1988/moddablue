import Camera from "embedded:io/image/in/camera";
import CameraServer from "moddablue/camera";

function log(message) {
	native("xs_camera_log").call(null, message);
}
log("starting");
let skip = 0;
const camera = new Camera({
	width: 320,
	height: 240,
	imageType: "jpeg",
	format: "buffer/disposable",
	onReadable() {
		const frame = camera.read();
		if (!frame) return;
		if (skip) {
			skip--;
			frame.close();
			return;
		}
		server.offer(frame);
	},
});
// OV3660 ranges. Only expose controls detected by this SDK and sensor.
const ranges = {
	brightness: { min: -3, max: 3 },
	contrast: { min: -3, max: 3 },
	saturation: { min: -4, max: 4 },
	sharpness: { min: -3, max: 3 },
	denoise: { min: 0, max: 8 },
	whiteBalance: { min: 0, max: 4 },
};
if (camera.imageType !== "jpeg") throw new Error("JPEG output required");
const initial = camera.configuration;
const controls = {};
for (const [name, range] of Object.entries(ranges)) {
	if (name in initial) controls[name] = range;
}
log(`JPEG ${camera.width}x${camera.height} controls=${Object.keys(controls).join(",")}`);
const server = new CameraServer({
	log,
	frameInfo: { imageType: camera.imageType, width: camera.width, height: camera.height },
	controls,
	readConfiguration: () => ({ ...camera.configuration }),
	onConfigure(changes) {
		camera.configure(changes);
		log(`configured ${JSON.stringify(changes)}`);
		// Drain frames queued before the sensor change.
		skip = 3;
	},
});
camera.start();
