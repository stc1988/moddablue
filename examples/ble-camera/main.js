import Camera from "embedded:io/image/in/camera";
import Bitmap from "commodetto/Bitmap";
import config from "mc/config";
import CameraServer from "moddablue/camera";
import Timer from "timer";

function log(message) {
	native("xs_camera_log").call(null, message);
}
log("starting");
const software = config.softwareJPEG;
// The SDK exports YUV422, but the installed Bitmap typings omit it.
const formats = /** @type {typeof Bitmap & { readonly YUV422: number }} */ (Bitmap);
const imageType = config.fastCAM ? formats.YUV422 : software ? Bitmap.RGB565BE : "jpeg";
function encode(frame) {
	return native("xs_camera_encode_jpeg").call(null, frame, camera.width, camera.height);
}
function encodeAsync(frame, done, continuous) {
	native("xs_camera_encode_jpeg").call(null, frame, done, continuous);
}
let skip = 0;
const defaultWidth = config.fastPreview ? 160 : 320;
let switching = false;
let targetWidth = defaultWidth;
const changes = {};
function openCamera(width) {
	return new Camera({
		width,
		height: (width * 3) / 4,
		imageType,
		format: "buffer/disposable",
		onReadable() {
			if (switching) return;
			const frame = camera.read();
			if (!frame) return;
			if (targetWidth !== camera.width) {
				frame.close();
				switching = true;
				camera.stop();
				// Leave onReadable and allow queued callbacks to drain before closing.
				Timer.set(reopen, 150);
				return;
			}
			if (skip) {
				skip--;
				frame.close();
				return;
			}
			if (config.fastCAM) {
				const recovery = native("xs_camera_check_exposure").call(null, frame);
				if (recovery) {
					const action = Math.abs(recovery) === 2 ? "sensor" : "exposure";
					log(action + (recovery > 0 ? " restarted" : " restart failed"));
					skip = 3;
					frame.close();
					return;
				}
				return server.offerAsync(frame, encodeAsync);
			}
			server.offer(frame, software ? encode : undefined);
		},
	});
}
let camera = openCamera(defaultWidth);
function reopen() {
	camera.close();
	try {
		camera = openCamera(targetWidth);
	} catch (error) {
		log(`camera reopen failed: ${error}`);
		camera = openCamera(defaultWidth);
		targetWidth = defaultWidth;
	}
	switching = false;
	camera.configure(changes);
	skip = 3;
	camera.start();
	log(`camera width=${camera.width}`);
}
if (camera.imageType !== imageType) throw new Error("Unexpected camera format");
if (config.fastCAM) camera.configure({ contrast: 25 }); // GC0308 level -1 on the 0..100 scale.
const controls = {};
for (const name of Object.keys(camera.configuration)) {
	controls[name] = { min: 0, max: 100 };
}
log(`${camera.identification.model} JPEG ${camera.width}x${camera.height} controls=${Object.keys(controls).join(",")}`);
const canSwitch = !software && camera.identification.model === "OV3660";
const server = new CameraServer({
	packedMJPEG: config.packedMJPEG === true,
	adaptiveMJPEG: config.adaptiveMJPEG === "true",
	log,
	frameInfo: { imageType: "jpeg", width: camera.width, height: camera.height },
	controls,
	stillSizes: !canSwitch
		? undefined
		: [
				{ id: 2, width: 320, height: 240 },
				{ id: 3, width: 640, height: 480 },
			],
	onResolution: !canSwitch
		? undefined
		: (width) => {
				targetWidth = width || defaultWidth;
			},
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
	onConfigure(values) {
		camera.configure(values);
		Object.assign(changes, values);
		log(`configured ${JSON.stringify(values)}`);
		// Drain frames queued before the sensor change.
		skip = 3;
	},
});
if (config.fastCAM) native("xs_camera_init_encoder").call(null);
camera.start();
