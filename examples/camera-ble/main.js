import Camera from "embedded:io/image/in/camera";
import Bitmap from "commodetto/Bitmap";
import config from "mc/config";
import CameraServer from "moddablue/camera";

function log(message) {
	native("xs_camera_log").call(null, message);
}
log("starting");
const software = config.softwareJPEG;
function encode(frame) {
	return native("xs_camera_encode_jpeg").call(null, frame, camera.width, camera.height);
}
let skip = 0;
const camera = new Camera({
	width: 320,
	height: 240,
	imageType: software ? Bitmap.RGB565BE : "jpeg",
	format: "buffer/disposable",
	onReadable() {
		const frame = camera.read();
		if (!frame) return;
		if (skip) {
			skip--;
			frame.close();
			return;
		}
		server.offer(frame, software ? encode : undefined);
	},
});
// Intersect sensor-specific ranges with controls detected by the driver.
const ranges = software
	? {
			contrast: { min: -2, max: 2 },
			saturation: { min: -2, max: 2 },
			sharpness: { min: -2, max: 2 },
			whiteBalance: { min: 0, max: 4 },
		}
	: {
			brightness: { min: -3, max: 3 },
			contrast: { min: -3, max: 3 },
			saturation: { min: -4, max: 4 },
			sharpness: { min: -3, max: 3 },
			denoise: { min: 0, max: 8 },
			whiteBalance: { min: 0, max: 4 },
		};
if (camera.imageType !== (software ? Bitmap.RGB565BE : "jpeg")) throw new Error("Unexpected camera format");
const initial = camera.configuration;
const controls = {};
for (const [name, range] of Object.entries(ranges)) {
	if (name in initial) controls[name] = range;
}
log(`${camera.identification.model} JPEG ${camera.width}x${camera.height} controls=${Object.keys(controls).join(",")}`);
const server = new CameraServer({
	log,
	frameInfo: { imageType: "jpeg", width: camera.width, height: camera.height },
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
