# BLE Camera

Include this directory after the Moddable base manifest on ESP32. Import the default class from
`moddablue/camera`. Construct one `new CameraServer()` at startup. The advertising name and the GAP Device Name
(service 0x1800, characteristic 0x2A00) both use `deviceName` (default **BLE Camera**, 1–29 UTF-8 bytes without NUL). Names up to 8 bytes fit in the primary advertisement. Longer names go in the scan response while the service UUID stays in the primary advertisement. The server accepts one connection at a time. Advertising resumes on disconnect.

Call `server.offer(frame)` for every disposable JPEG buffer from the camera. Ownership transfers to the
server. It closes unused frames immediately and releases the selected frame after transfer or cancellation. When a packed copy replaces the selected JPEG, the original frame is released before transmitting the copy.
For raw sensors, call `server.offer(frame, encode)`. The synchronous encoder runs only when
a photo is pending or continuous mode has room for one prepared JPEG. It returns a JPEG ArrayBuffer of 1–65535 bytes. An empty, missing or oversized
result leaves the request pending for the next frame until timeout. The server closes the raw
frame immediately after encoding, including when the encoder throws.

For an asynchronous raw encoder, use `server.offerAsync(frame, encode)`. The server owns the
disposable frame. It calls `encode(frame, done, continuous)` on demand. The third argument is true only for MJPEG. Call `done(jpegArrayBuffer)` once on the
XS thread when the encoder has stopped reading the frame, or `done(undefined)` on failure. The
same size limits apply. The server closes the frame after completion, even when the request was
cancelled or replaced. A synchronous exception also releases the frame and propagates to the caller.
Only one conversion can be active. During MJPEG, the latest waiting raw frame can replace an
older one while another credit is available. The server drops stale results across stream restarts.
Use the same offer method throughout a session.

See the [BLE Camera application guide and sequence diagrams](../../examples/ble-camera/README.md) and [firmware example](../../examples/ble-camera/main.js).

## Camera adapter

Pass these optional constructor settings to support a different JPEG camera.

- Optional `log(message)` receives advertising, connection, encryption, capabilities read, fallback metadata, ignored shutter requests, send failures and disconnect events.
  The `security:` message reports `already encrypted` or a NimBLE status (0 means request
  accepted, not encryption completed). The `encrypted` event confirms link encryption.
  With logging enabled, a passive NimBLE GAP listener prints errors from security, connection
  updates and transmissions as well as disconnect diagnostics directly
  to the serial console (not via the JS callback). It reports the raw reason, decimal HCI
  reason or -1 for other error domains, connection handle, interval, supervision timeout
  and free mbuf blocks at teardown. These counts do not measure pre-disconnect capacity.
  On continuous stream termination the callback receives `MJPEG end` with locally completed
  frames, buffer wait count, milliseconds since START or the last grant, and the current ID
  (zero while awaiting credit). This also runs for normal stops and replacement requests.
  For individually requested images, after the last successful send callback it also reports the frame ID, JPEG bytes,
  pre-transfer overhead including frame wait (`wait_ms`), cumulative encoder time (`encode_ms`,
  or `sensor` for JPEG input), time from packet preparation through the last callback (`ble_ms`),
  and time from shutter acceptance through the last callback (`total_ms`). Cancelled transfers and
  metadata responses produce no frame timing line. The appended `mode` is `indicate` or `notify`. Only Indicate measures through peer confirmation.
- `frameInfo` reports the active `{ imageType: "jpeg", width, height }` at construction.
  Dimensions are integers from 1 to 65535. Omitting the option reports unknown dimensions (both zero).
- Optional `onResolution(width)` enables the Still Resolution characteristic. After releasing the previous request, the server calls it with the selected width for an explicit still size, or 0 for the default size on a normal shot, live request or MJPEG start. Only offer frames at the requested size after switching. The callback is not called for individual MJPEG frames.
- Optional `stillSizes` requires `onResolution` and nonzero `frameInfo` dimensions. Supply 1–4 entries such as `[{id: 3, width: 640, height: 480}]`. IDs are unique integers from 2 to 255. Widths must be unique and both dimensions must be integers from 1 to 65535. A width matching the default must have the same height. Without this option, callback-only applications retain version 1 (IDs 2 and 3 for widths 320 and 640).
- `controls` maps supported names to inclusive integer `{ min, max }` ranges within −128…127.
  It defaults to an empty object. Unknown names or invalid ranges throw.
- With nonempty controls, supply synchronous `readConfiguration()` returning the current values by
  name and `onConfigure(changes)` applying only the supplied fields. The adapter should omit
  unsupported controls and discard any stale frames after a change.

## Wire protocol

On connection the server checks NimBLE’s current encryption state. If the central has
already restored encryption, the server skips the redundant security request. Otherwise it
initiates security immediately (Just Works pairing with bonding for new peers).
The shutter and all configuration access still require link encryption.
There is no passkey, MITM protection or allowlist. A nearby new central can pair while advertising.
Use in a controlled environment.

| Attribute                   | UUID                                 | Operation                            |
| --------------------------- | ------------------------------------ | ------------------------------------ |
| Camera                      | a21f0100-9392-4c9b-867e-c4f397854210 | Primary service                      |
| Shutter                     | a21f0101-9392-4c9b-867e-c4f397854210 | Encrypted write with response        |
| Image                       | a21f0102-9392-4c9b-867e-c4f397854210 | Indicate                             |
| Capabilities                | a21f0103-9392-4c9b-867e-c4f397854210 | Encrypted read                       |
| Configuration               | a21f0104-9392-4c9b-867e-c4f397854210 | Encrypted read / write with response |
| Image Info                  | a21f0105-9392-4c9b-867e-c4f397854210 | Encrypted read                       |
| Live Image                  | a21f0106-9392-4c9b-867e-c4f397854210 | Notify                               |
| Still Resolution (optional) | a21f0107-9392-4c9b-867e-c4f397854210 | Encrypted read                       |

The three metadata characteristics start with version byte 1. Control IDs are 1 brightness,
2 contrast, 3 saturation, 4 sharpness, 5 denoise and 6 whiteBalance. IDs are unsigned bytes.
Values and limits are signed int8. Record order has no significance.

- Capabilities contains zero or more (ID, minimum, maximum) triples.
- Configuration reads return (ID, value) pairs for supported, in-range integer values.
  Write one or more pairs after the version byte. Unsupported or duplicate IDs, invalid lengths,
  wrong versions and out-of-range values cause the entire write to be ignored. Read back to
  verify the sensor applied the request. Settings persist across shots until changed or restarted.
- Image Info contains format byte 1 (JPEG), then width and height as little-endian uint16 values.
  This is the default size at startup, unchanged by per-shot requests.
- Still Resolution version 2 starts with byte 2 followed by 1–4 five-byte records (Shutter size ID, uint16 LE width, uint16 LE height). Combine these with the Image Info default, showing identical dimensions once. Send a one-byte request for the default or `[requestId, sizeId]` for a listed size. Unlisted size IDs are ignored except 1, reserved for live requests. The JPEG carries the actual dimensions. Legacy value `01` implies 2 for 320×240 and 3 for 640×480 but has no explicit list. The viewer recognizes both versions. Missing or invalid capability data or unknown default dimensions restrict it to the default.

Five seconds after encryption, the ESP32 checks the connection interval. If it exceeds 15 ms,
the server requests 15 ms with zero peripheral latency and a 4-second supervision timeout once
per connection. The central can decline or choose another interval. Image transfer continues with
the negotiated parameters. The firmware logs the initial interval, the request status if attempted,
and a second interval sample three seconds later. The ESP32 binding uses the Moddable NimBLE
peripheral helper `xs_ble_server_get_conn_handle`.

If Still Resolution is missing from the GATT cache or cannot be read, subscribe to Image and write `[0, 7]` to Shutter. This cancels the previous request and returns the same capability bytes (one zero byte for fixed-size cameras) via Image with ID 0 and a five-second server deadline. The viewer waits up to 1.5 seconds for this optional response.

Subscribe to Image, then write a one-byte request ID (1–255) to Shutter. Invalid or unsubscribed
requests are ignored. Each valid request replaces the previous one and selects the next offered JPEG.
Each packet contains the request ID, a uint16 byte offset, a uint16 total JPEG length (both
little-endian), then JPEG bytes. The server requests MTU 247 and fits each packet to the negotiated
ATT payload. The server waits for confirmation of each indication before sending the next packet.

For optional live notifications, keep Image subscribed and also subscribe to Live Image.
Write `[id, 1]` to Shutter with a nonzero ID to receive the same packet layout on Live Image.
The server ignores this command without both subscriptions. Notify waits for local send completion only. For individual requests, after each group of four packets
with data remaining, the server waits one connection interval before continuing.
Before each Notify, it normally waits one interval and checks again if eight or more NimBLE
mbuf blocks are in use or at most four remain free. The pending packet retains its offset.
It uses 30 ms initially and updates this delay from the two interval samples rounded up
to whole milliseconds. Ending or replacing a transfer cancels the pending timer. A one-byte request always uses
Image, even when both channels are enabled. Unsubscribing Live Image cancels only a live
transfer. The browser retries incomplete live frames with a fresh ID and switches to
one-byte requests for the rest of the live session after three consecutive failures.

Reassemble contiguous bytes from offset zero to the declared length. Ignore other request IDs.
Unsubscribe, disconnect, transmission error, invalid frame length (outside 1–65535 bytes) or a
60-second deadline cancels the transfer without an error packet. Retry with a new ID.

### Continuous JPEG (MJPEG over BLE)

Keep both subscriptions active. These encrypted Shutter writes use the existing Live Image
packet layout, without HTTP multipart headers. By default each frame is an independent JPEG.

| Bytes             | Effect                                                                                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[0, 2, firstID]` | Replace the active request, starting at ID 1–255 with permission to send two frames. IDs increment and wrap from 255 to 1.                            |
| `[0, 4]`          | Grant two frames, capping unused credits at two (four after accepting 06). The viewer grants on the first valid fragment of each pair’s second frame. |
| `[0, 6]`          | With packedMJPEG enabled, allow scan coding and add two credits once per stream. Repeats are ignored.                                                 |
| `[0, 5]`          | Allow raw DEFLATE frames for this stream after caching the first JPEG prefix. Does not grant credit.                                                  |
| `[0, 3]`          | Stop continuous mode and discard any prepared frame.                                                                                                  |

A frame consumes one credit when scheduled. The server can prepare one more JPEG during
transmission or a pacing delay if credit remains. It releases the camera buffer once the JPEG is copied or encoding completes.
In adaptive MJPEG mode, even without unused credit, the server keeps a copy of the latest
valid sensor JPEG and replaces it on each new valid offer. When scheduled, a copy made
without credit more than 50 ms earlier is discarded and the server waits for a new frame.
The server never sends without credit or runs a software encoder speculatively without credit.
Continuous mode defaults to four packets per burst across frame boundaries.
The experimental constructor option `adaptiveMJPEG: true` (default false) starts each stream at four,
increases the limit by one after each full burst up to six, and resets it to four whenever
the mbuf check blocks a packet. Individual requests are unaffected. A partial burst can continue with the next
JPEG. After a full burst the default delay is one connection interval. Adaptive mode waits
half the interval rounded up to whole milliseconds (8 ms at 15 ms). If that much time has already elapsed since the last send callback of a partial burst, the next adaptive frame starts with a fresh packet budget. A failed mbuf check
normally incurs a full interval. With adaptive mode and accepted `[0, 6]`, both the full-burst delay and the mbuf retry delay are a quarter interval rounded up (4 ms at 15 ms). Each scheduled frame and each wait for credit
has a five-second deadline. Subscription loss, a replacement capture, a metadata request,
a send error or disconnect also cancels the stream. Stop before writing settings and
restart with a fresh ID. Ignore late packets after stopping. The viewer retries
MJPEG with a fresh ID after three seconds without matching data, a reassembly error,
a credit write failure or three consecutive decode errors. A displayed frame resets the retry
count. After two unsuccessful retries the viewer stops and keeps MJPEG selected.

### Optional lossless transport for MJPEG

The experimental constructor option `packedMJPEG: true` (default false) enables the following extension.
The first frame is a full JPEG. If longer than 600 bytes, up to 623 leading bytes are cached for this stream only.
After receiving the first frame, the viewer can independently enable DEFLATE with `[0, 5]` and scan coding with `[0, 6]`. Without a supported command the server sends ordinary JPEGs. Older servers ignore unknown commands. Neither the reference bytes nor the opt-in
survive a restart, including one caused by a configuration change.

For a matching 600-byte prefix, the server may send the original JPEG length (uint16 little-endian)
followed by the remaining bytes compressed with raw DEFLATE (no zlib wrapper). Only the first fragment
uses offset `0xffff`, which cannot occur in an ordinary nonempty fragment. The total length and all
subsequent offsets refer to the packed bytes including the two length bytes. Reassemble from zero,
inflate the suffix, prepend the cached prefix and verify the original length before decoding or saving.
Reject a marker without a cached prefix, a repeated marker, or output beyond the declared length.

The viewer requests scan coding if the first JPEG exceeds 623 bytes and has FF DA at bytes 609–610 (zero based).
With a matching 623-byte prefix and the first Huffman marker FF C4 at offset 158, the server tries scan coding first. Other layouts, such as the CAM encoder’s FF C0 at 158, can still use the extended credits and negotiated DEFLATE. The first scan-coded fragment uses offset
`0xfffe` and the same length framing as above. Interpret this marker only at the start of a frame.
The [encoder](scan.h) and [decoder](../../web/ble-camera/scan.mjs) define the bit format.
A fresh binary range model per frame tracks OV3660 Huffman symbols to predict scan bits.
The decoder restores FF stuffing, the final FF D9 and the cached prefix to reproduce the JPEG exactly.
If scan coding is unavailable or fails, try negotiated DEFLATE. If neither format reduces the
payload, send the full JPEG at offset zero without replacing the reference. Individual requests and metadata remain unchanged.

### Cached service compatibility

When only Shutter and Image are discoverable, subscribe to Image and write `[0, 1]` to the encrypted
Shutter to request a snapshot. To update controls, write zero followed by a versioned Configuration
write instead. The server cancels any current transfer, validates changes as above and returns the
current snapshot even if the requested values were rejected. The response uses Image framing with
ID zero and a five-second transfer deadline. Concatenate the six Image Info bytes, one byte giving
the length of Capabilities, then the full Capabilities and Configuration read records, including
their version bytes. Wait for the response before issuing the next command.
