# BLE Camera

Include this directory after the Moddable base manifest on ESP32. Import the default class from
`moddablue/camera`. Construct one `new CameraServer()` at startup. It advertises as **M12 Cam** and
accepts one connection at a time. Advertising resumes on disconnect.

Call `server.offer(frame)` for every disposable JPEG buffer from the camera. Ownership transfers to the
server. It closes unused frames immediately and releases the selected frame after transfer or cancellation.
See the [M12 example](../../examples/camera-m5atom-s3r-m12/main.js).

## Wire protocol

The server requests immediate Just Works pairing and bonding. The shutter requires link encryption.
There is no passkey, MITM protection or allowlist. A nearby new central can pair while advertising.
Use in a controlled environment.

| Attribute | UUID                                 | Operation                     |
| --------- | ------------------------------------ | ----------------------------- |
| Camera    | a21f0100-9392-4c9b-867e-c4f397854210 | Primary service               |
| Shutter   | a21f0101-9392-4c9b-867e-c4f397854210 | Encrypted write with response |
| Image     | a21f0102-9392-4c9b-867e-c4f397854210 | Indicate                      |

Five seconds after encryption, the ESP32 checks the connection interval. If it exceeds 15 ms,
the server requests 15 ms with zero peripheral latency and a 4-second supervision timeout once
per connection. The central can decline or choose another interval. Image transfer continues with
the negotiated parameters. The firmware logs the initial interval, the request status if attempted,
and a second interval sample three seconds later. The ESP32 binding uses the Moddable NimBLE
peripheral helper `xs_ble_server_get_conn_handle`.

Subscribe to Image, then write a one-byte request ID (1–255) to Shutter. Invalid or unsubscribed
requests are ignored. Each valid request replaces the previous one and selects the next offered JPEG.
Each packet contains the request ID, a uint16 byte offset, a uint16 total JPEG length (both
little-endian), then JPEG bytes. The server requests MTU 247 and fits each packet to the negotiated
ATT payload. The server waits for confirmation of each indication before sending the next packet.

Reassemble contiguous bytes from offset zero to the declared length. Ignore other request IDs.
Unsubscribe, disconnect, transmission error, invalid frame length (outside 1–65535 bytes) or a
60-second deadline cancels the transfer without an error packet. Retry with a new ID.
