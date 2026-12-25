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
	width: config.fastPreview ? 160 : 320,
	height: config.fastPreview ? 120 : 240,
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
if (camera.imageType !== (software ? Bitmap.RGB565BE : "jpeg")) throw new Error("Unexpected camera format");
const controls = {};
for (const name of Object.keys(camera.configuration)) {
	controls[name] = { min: 0, max: 100 };
}
log(`${camera.identification.model} JPEG ${camera.width}x${camera.height} controls=${Object.keys(controls).join(",")}`);
const server = new CameraServer({
	packedMJPEG: config.packedMJPEG === true,
	adaptiveMJPEG: config.adaptiveMJPEG === "true",
	log,
	frameInfo: { imageType: "jpeg", width: camera.width, height: camera.height },
	controls,
	readConfiguration() {
		// The SDK returns fractional percentages, while BLE carries integer values.
		const values = camera.configuration;
		const result = {};
		for (const name of Object.keys(controls)) {
			const value = values[name];
			if (Number.isFinite(value) && value >= 0 && value <= 100) result[name] = Math.round(value);
		}
		return result;
	},
	onConfigure(changes) {
		camera.configure(changes);
		log(`configured ${JSON.stringify(changes)}`);
		// Drain frames queued before the sensor change.
		skip = 3;
	},
});
camera.start();
