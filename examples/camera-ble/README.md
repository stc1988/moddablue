# BLE Camera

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

Open [the viewer](http://127.0.0.1:8000/) on the same computer. Click **接続**, select **BLE Cam**,
and accept any OS pairing prompt. Click **撮影** for a 320×240 JPEG. **保存** downloads the last
complete photo as `camera-YYYYMMDD-HHmmss-SSS.jpg` using the browser’s local time when the final packet arrived (including milliseconds).
**切断** ends the connection. The browser keeps the last photo visible until replaced
or the page is closed. No image is uploaded to the HTTP server.

The preview initially uses the reported dimensions. Each decoded JPEG is centered at its native size in CSS pixels and scales down proportionally when space is limited.

Use **表示倍率** to zoom from 100% (the fitted preview) to 400% in 25% steps. Scroll the preview to inspect enlarged details. Zoom persists across frames and leaves downloaded JPEGs unchanged.

Click **ライブ開始** to request consecutive JPEGs. The viewer requests the next frame after decoding
the current one and shows average frames per second since starting. **停止** stops requests immediately
and discards any frame still arriving. An error or disconnect also ends live mode. This works with
the same firmware as single shots. The device uses BLE indications for both modes.
Reload the viewer after flashing so that both sides use the updated protocol.

The release firmware prints `BLE Camera starting`, JPEG dimensions, detected controls and the
advertising name on the USB serial console at 115200 baud. Connect before reset to see startup.
Connection, encryption, capability requests and applied configuration changes are also logged.

## Image controls

On every connection the viewer reads the current image format and dimensions, supported ranges
and current controls. It disables unsupported controls. If the browser cannot find the control characteristics, the viewer
requests a snapshot over the encrypted shutter and image channel. This handles cached service
layouts without removing the pairing. If no reply arrives within three seconds, the viewer
keeps capture available. Older devices without these characteristics
can still send JPEGs using the original one-byte shutter command. The viewer shows decoded dimensions
after reception. Format and resolution are read-only.

The expandable **カメラからの受信情報** panel separates the camera’s reported output from the latest decoded frame dimensions and JPEG byte count. It shows supported ranges and values read on connection and after writes. Pending slider edits leave these values unchanged.

The M12 adapter intersects the OV3660 ranges below with the keys reported by `camera.configuration`.

| Control       | Range                                       |
| ------------- | ------------------------------------------- |
| Brightness    | −3…3                                        |
| Contrast      | −3…3                                        |
| Saturation    | −4…4                                        |
| Sharpness     | −3…3                                        |
| Denoise       | 0…8                                         |
| White balance | 0 auto, 1 sunny, 2 cloudy, 3 office, 4 home |

**接続時に戻す** restores the slider values read at connection time. Before the next shot (including
live frames), the viewer writes only changed values and verifies them by reading them back.
The M12 applies changes with `camera.configure()` and skips three frames to drain queued images.
**保存** saves the last received JPEG. Sliders do not edit existing images.

To use another JPEG camera, supply its own adapter and ranges as described in the
[camera module](../../modules/camera/README.md). The viewer selects devices by service UUID.

Both modes use 320×240 JPEGs. The example sets `defines.camera.jpeg_quality` to 28 in
`manifest.json` to reduce the number of BLE packets per frame. Higher values increase compression
and reduce detail. Set it to 12 to restore the previous quality, then rebuild and flash.

For FPS comparisons, wait at least eight seconds after pairing before starting live mode.
Check the serial console for the two `BLE Camera` interval samples in microseconds. A zero request
status means the request was submitted. The second sample shows the actual interval at that time.

The camera runs continuously. Only a requested frame is transmitted. A slow transfer may take several
seconds. If pairing was still in progress on the first write, retry after pairing completes.
After a timeout (60 seconds), retry or disconnect and reconnect.

Use in a controlled environment. Any nearby central can initiate pairing when the camera is advertising.
See [pairing and packet format](../../modules/camera/README.md).
