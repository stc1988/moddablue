# AtomS3R-M12 BLE camera

Use an [M5Stack AtomS3R-M12](https://docs.m5stack.com/ja/core/AtomS3R-M12) with OV3660,
a USB data cable, and a Bluetooth-enabled computer with Chrome and Web Bluetooth.

## Build and flash

Configure the Moddable SDK and ESP-IDF environment. Run from this directory.
The build command was checked with ESP-IDF 6.1.

```sh
mcconfig -m -p esp32/m5atom_s3r_m12 -t build
```

To replace the firmware on the connected M12 (including the factory USB webcam application), run

```sh
mcconfig -m -p esp32/m5atom_s3r_m12 -t deploy
```

## View photos

From this directory, run

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory web
```

Open [the viewer](http://127.0.0.1:8000/) on the same computer. Click **接続**, select **M12 Cam**,
and accept any OS pairing prompt. Click **撮影** for a 320×240 JPEG. **保存** downloads the last
complete photo. **切断** ends the connection. The browser keeps the last photo visible until replaced
or the page is closed. No image is uploaded to the HTTP server.

Click **ライブ開始** to request consecutive JPEGs. The viewer requests the next frame after decoding
the current one and shows average frames per second since starting. **停止** stops requests immediately
and discards any frame still arriving. An error or disconnect also ends live mode. This works with
the same firmware as single shots. The device uses BLE indications for both modes.
Reload the viewer after flashing so that both sides use the updated protocol.

Both modes use 320×240 JPEGs. The example sets `defines.camera.jpeg_quality` to 28 in
`manifest.json` to reduce the number of BLE packets per frame. Higher values increase compression
and reduce detail. Set it to 12 to restore the previous quality, then rebuild and flash.

For FPS comparisons, wait at least eight seconds after pairing before starting live mode.
Check the serial console for the two `M12 BLE` interval samples in microseconds. A zero request
status means the request was submitted. The second sample shows the actual interval at that time.

The camera runs continuously. Only a requested frame is transmitted. A slow transfer may take several
seconds. If pairing was still in progress on the first write, retry after pairing completes.
After a timeout (60 seconds), retry or disconnect and reconnect.

Use in a controlled environment. Any nearby central can initiate pairing when the camera is advertising.
See [pairing and packet format](../../modules/camera/README.md).
