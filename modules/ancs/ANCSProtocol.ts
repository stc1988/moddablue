const NotificationAttributeID = Object.freeze({
	appIdentifier: 0,
	title: 1,
	subtitle: 2,
	message: 3,
	messageSize: 4,
	date: 5,
	positiveActionLabel: 6,
	negativeActionLabel: 7,
});
const ActionID = Object.freeze({ positive: 0, negative: 1 });
const AppAttributeID = Object.freeze({ displayName: 0 });
const REQUESTED_ATTRIBUTES = Object.freeze([
	[NotificationAttributeID.appIdentifier],
	[NotificationAttributeID.title, 96],
	[NotificationAttributeID.subtitle, 96],
	[NotificationAttributeID.message, 384],
	[NotificationAttributeID.messageSize],
	[NotificationAttributeID.date],
	[NotificationAttributeID.positiveActionLabel],
	[NotificationAttributeID.negativeActionLabel],
]);
const ATTRIBUTE_NAMES = Object.freeze([
	"appIdentifier",
	"title",
	"subtitle",
	"message",
	"messageSize",
	"date",
	"positiveActionLabel",
	"negativeActionLabel",
]);

class ResponseAccumulator {
	#bytes;
	length = 0;

	constructor(initialCapacity: number) {
		this.#bytes = new Uint8Array(initialCapacity);
	}

	append(fragment: Uint8Array) {
		const required = this.length + fragment.length;
		if (required > this.#bytes.length) {
			let capacity = this.#bytes.length || 1;
			while (capacity < required) capacity *= 2;
			const bytes = new Uint8Array(capacity);
			bytes.set(this.#bytes.subarray(0, this.length));
			this.#bytes = bytes;
		}
		this.#bytes.set(fragment, this.length);
		this.length = required;
	}

	clear() {
		this.length = 0;
	}

	view() {
		return this.#bytes.subarray(0, this.length);
	}
}

function makeNotificationAttributeRequest(uid: number) {
	let length = 5;
	for (const attribute of REQUESTED_ATTRIBUTES) length += attribute.length === 2 ? 3 : 1;
	const packet = new Uint8Array(length);
	packet[0] = 0;
	writeUID(packet, 1, uid);
	let offset = 5;
	for (const [id, maximumLength] of REQUESTED_ATTRIBUTES) {
		packet[offset++] = id;
		if (maximumLength !== undefined) {
			packet[offset++] = maximumLength & 0xff;
			packet[offset++] = maximumLength >> 8;
		}
	}
	return packet;
}

function makeAppAttributeRequest(identifier: Uint8Array) {
	const packet = new Uint8Array(identifier.length + 3);
	packet[0] = 1;
	packet.set(identifier, 1);
	packet[identifier.length + 1] = 0;
	packet[identifier.length + 2] = AppAttributeID.displayName;
	return packet;
}

function parseNotificationAttributeResponse(bytes: Uint8Array, decoder: Decoder) {
	if (bytes.length < 5 || bytes[0] !== 0) return;
	const attributes: Record<string, string> = {};
	let offset = 5;
	let count = 0;
	while (count < REQUESTED_ATTRIBUTES.length) {
		if (offset + 3 > bytes.length) return;
		const id = bytes[offset++];
		const length = bytes[offset++] | (bytes[offset++] << 8);
		if (offset + length > bytes.length) return;
		if (ATTRIBUTE_NAMES[id]) attributes[ATTRIBUTE_NAMES[id]] = decoder.decode(bytes.subarray(offset, offset + length));
		offset += length;
		count++;
	}
	return { uid: readUID(bytes, 1), attributes };
}

function parseAppAttributeResponse(bytes: Uint8Array, decoder: Decoder) {
	if (bytes.length < 2 || bytes[0] !== 1) return;
	let offset = 1;
	while (offset < bytes.length && bytes[offset] !== 0) offset++;
	if (offset === bytes.length) return;
	const appIdentifier = decoder.decode(bytes.subarray(1, offset));
	offset++;
	if (offset + 3 > bytes.length) return;
	const id = bytes[offset++];
	const length = bytes[offset++] | (bytes[offset++] << 8);
	if (offset + length > bytes.length) return;
	if (id !== AppAttributeID.displayName) return { appIdentifier, displayName: "" };
	return { appIdentifier, displayName: decoder.decode(bytes.subarray(offset, offset + length)) };
}

function readUID(bytes: Uint8Array, offset: number) {
	return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

function writeUID(bytes: Uint8Array, offset: number, uid: number) {
	bytes[offset] = uid;
	bytes[offset + 1] = uid >> 8;
	bytes[offset + 2] = uid >> 16;
	bytes[offset + 3] = uid >> 24;
}

interface Decoder {
	decode(bytes: Uint8Array): string;
}

function makeActionRequest(uid: number, actionID: number) {
	if (actionID !== ActionID.positive && actionID !== ActionID.negative) return false;
	const packet = new Uint8Array(6);
	packet[0] = 2;
	writeUID(packet, 1, uid);
	packet[5] = actionID;
	return packet;
}

function parseNotificationSource(bytes: Uint8Array) {
	if (bytes.length < 8) return;
	return {
		event: bytes[0],
		flags: bytes[1],
		category: bytes[2],
		categoryCount: bytes[3],
		uid: readUID(bytes, 4),
	};
}

export {
	ActionID,
	AppAttributeID,
	makeActionRequest,
	makeAppAttributeRequest,
	makeNotificationAttributeRequest,
	NotificationAttributeID,
	parseAppAttributeResponse,
	parseNotificationAttributeResponse,
	parseNotificationSource,
	ResponseAccumulator,
};
