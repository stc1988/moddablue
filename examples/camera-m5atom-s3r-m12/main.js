import Camera from "embedded:io/image/in/camera";
import CameraServer from "moddablue/camera";

const server = new CameraServer();
const camera = new Camera({
	width: 320,
	height: 240,
	imageType: "jpeg",
	format: "buffer/disposable",
	onReadable() {
		const frame = camera.read();
		if (frame) server.offer(frame);
	},
});
camera.start();
