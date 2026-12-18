import { GATTClient } from "embedded:io/bluetoothle/central";
import {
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
} from "moddablue/ancs/internal/protocol";
import TextDecoder from "text/decoder";

type GATTCharacteristic = Parameters<GATTClient["subscribe"]>[0];
type GATTClientOptions = ConstructorParameters<typeof GATTClient>[0] & { mtu: number };

const ANCS_SERVICE_UUID = "7905f431-b5ce-4e99-a40f-4b1e122d00d0";
const NOTIFICATION_SOURCE_UUID = "9fbf120d-6301-42d9-8c58-25e699a21dbd";
const CONTROL_POINT_UUID = "69d1d8f3-45e1-49a8-9821-9bbdfdaad9d9";
const DATA_SOURCE_UUID = "22eac6e9-24d6-4bb5-be44-b36ace7c7bfb";
const GENERIC_ATTRIBUTE_SERVICE_UUID = "1801";
const SERVICE_CHANGED_UUID = "2a05";
const GATT_CLIENT_MTU = 185;

const EventID = Object.freeze({ added: 0, modified: 1, removed: 2 });
const EventFlag = Object.freeze({ silent: 1, important: 2, preExisting: 4, positiveAction: 8, negativeAction: 16 });
const CategoryID = Object.freeze({
	other: 0,
	incomingCall: 1,
	missedCall: 2,
	voiceMail: 3,
	social: 4,
	schedule: 5,
	email: 6,
	news: 7,
	healthAndFitness: 8,
	businessAndFinance: 9,
	location: 10,
	entertainment: 11,
});

const ANCS_ERROR_DEFINITIONS = Object.freeze({
	160: Object.freeze({ code: "unknownCommand", message: "ANCS command was not recognized" }),
	161: Object.freeze({ code: "invalidCommand", message: "ANCS command was improperly formatted" }),
	162: Object.freeze({ code: "invalidParameter", message: "ANCS command referenced an invalid object" }),
	163: Object.freeze({ code: "actionFailed", message: "ANCS notification action failed" }),
});

const decoder = new TextDecoder();

type ANCSAction = "positive" | "negative";

interface ANCSNotification {
	uid: number;
	event: number;
	flags: number;
	category: number;
	categoryCount: number;
	appIdentifier?: string;
	appName?: string;
	title?: string;
	subtitle?: string;
	message?: string;
	messageSize?: string;
	date?: string;
	positiveActionLabel?: string;
	negativeActionLabel?: string;
	hasPositiveAction?: boolean;
	hasNegativeAction?: boolean;
}

interface ANCSClientDelegate {
	onANCSConnected?(address: unknown): void;
	onANCSReady?(): void;
	onANCSNotification?(notification: ANCSNotification): void;
	onANCSNotificationRemoved?(notification: ANCSNotification): void;
	onANCSServiceChanged?(change: { startHandle: number; endHandle: number }): void;
	onANCSError?(error: unknown): void;
}

interface ANCSClientOptions {
	appNames?: Map<string, string>;
}

type ANCSCharacteristicName = "serviceChanged" | "notificationSource" | "controlPoint" | "dataSource";
type ANCSCharacteristics = Partial<Record<ANCSCharacteristicName, GATTCharacteristic>>;
type ActiveRequest =
	| { type: "notification"; notification: ANCSNotification }
	| { type: "app"; appIdentifier: string; notification: ANCSNotification };

class ANCSClient {
	declare delegate: ANCSClientDelegate;
	#gatt: GATTClient | undefined;
	#characteristics: ANCSCharacteristics = {};
	#requests: ANCSNotification[] = [];
	#activeRequest: ActiveRequest | undefined;
	#response = new ResponseAccumulator(GATT_CLIENT_MTU);
	#appNames: Map<string, string>;

	constructor(delegate: ANCSClientDelegate, options: ANCSClientOptions = {}) {
		this.delegate = delegate;
		this.#appNames = options.appNames ?? new Map();
	}

	connect(address) {
		if (this.#gatt) return false;

		const client = this;
		const options: GATTClientOptions = {
			address,
			mtu: GATT_CLIENT_MTU,
			security: { bond: true, ioCapabilities: "none", immediate: true },
			onReady() {
				client.delegate?.onANCSConnected?.(address);
			},
			onSecured(state) {
				trace(`[ancs/client] secured encrypted=${state.encrypted} bonded=${state.bonded}\n`);
				client.#discover(this);
			},
			onReadable(count) {
				while (count--) {
					const value = this.read();
					if (!value) continue;
					if (value.handle === client.#characteristics.serviceChanged?.handle)
						client.#handleServiceChanged(new Uint8Array(value));
					else if (value.handle === client.#characteristics.notificationSource?.handle)
						client.#handleNotificationSource(new Uint8Array(value));
					else if (value.handle === client.#characteristics.dataSource?.handle)
						client.#handleDataSource(new Uint8Array(value));
				}
			},
			onError(error) {
				client.#reset();
				client.delegate?.onANCSError?.(error);
			},
		};
		this.#gatt = new GATTClient(options);
		return true;
	}

	disconnect() {
		if (!this.#gatt) return;
		this.#gatt.close();
		this.#reset();
	}

	performAction(uid: number, action: ANCSAction | number) {
		const controlPoint = this.#characteristics.controlPoint;
		if (!this.#gatt || !controlPoint) return false;
		const actionID = typeof action === "string" ? ActionID[action] : action;
		const packet = makeActionRequest(uid, actionID);
		if (!packet) return false;
		this.#gatt.write(controlPoint, packet, { response: true }, (error) => {
			if (error) this.delegate?.onANCSError?.(normalizeControlPointError(error));
		});
		return true;
	}

	#discover(gatt) {
		gatt.getPrimaryServices([GENERIC_ATTRIBUTE_SERVICE_UUID], (serviceError, services) => {
			if (serviceError || !services.length) {
				this.#discoverANCS(gatt);
				return;
			}
			gatt.getCharacteristics(services[0], [SERVICE_CHANGED_UUID], (characteristicError, characteristics) => {
				if (characteristicError || !characteristics.length) {
					this.#discoverANCS(gatt);
					return;
				}
				this.#characteristics.serviceChanged = characteristics[0];
				gatt.subscribe(this.#characteristics.serviceChanged, (subscribeError) => {
					if (subscribeError) this.#characteristics.serviceChanged = undefined;
					this.#discoverANCS(gatt);
				});
			});
		});
	}

	#discoverANCS(gatt) {
		gatt.getPrimaryServices([ANCS_SERVICE_UUID], (serviceError, services) => {
			if (serviceError || !services.length) return this.delegate?.onANCSError?.(serviceError ?? "ANCS not found");
			gatt.getCharacteristics(
				services[0],
				[NOTIFICATION_SOURCE_UUID, CONTROL_POINT_UUID, DATA_SOURCE_UUID],
				(error, characteristics) => {
					if (error) return this.delegate?.onANCSError?.(error);
					for (const characteristic of characteristics) {
						const uuid = String(characteristic.uuid).toLowerCase();
						if (uuid === NOTIFICATION_SOURCE_UUID) this.#characteristics.notificationSource = characteristic;
						else if (uuid === CONTROL_POINT_UUID) this.#characteristics.controlPoint = characteristic;
						else if (uuid === DATA_SOURCE_UUID) this.#characteristics.dataSource = characteristic;
					}
					if (
						!this.#characteristics.notificationSource ||
						!this.#characteristics.controlPoint ||
						!this.#characteristics.dataSource
					)
						return this.delegate?.onANCSError?.("ANCS characteristics incomplete");
					gatt.subscribe(this.#characteristics.dataSource, (dataError) => {
						if (dataError) return this.delegate?.onANCSError?.(dataError);
						gatt.subscribe(this.#characteristics.notificationSource, (notificationError) => {
							if (notificationError) return this.delegate?.onANCSError?.(notificationError);
							this.delegate?.onANCSReady?.();
						});
					});
				},
			);
		});
	}

	#handleServiceChanged(bytes) {
		if (bytes.length < 4) return;
		this.delegate?.onANCSServiceChanged?.({
			startHandle: bytes[0] | (bytes[1] << 8),
			endHandle: bytes[2] | (bytes[3] << 8),
		});
	}

	#handleNotificationSource(bytes) {
		const notification = parseNotificationSource(bytes);
		if (!notification) return;
		if (notification.event === EventID.removed) {
			this.delegate?.onANCSNotificationRemoved?.(notification);
			return;
		}
		this.#requests.push(notification);
		this.#requestNext();
	}

	#requestNext() {
		if (this.#activeRequest || !this.#requests.length) return;
		this.#activeRequest = { type: "notification", notification: this.#requests.shift() };
		this.#response.clear();
		const packet = makeNotificationAttributeRequest(this.#activeRequest.notification.uid);
		this.#gatt.write(this.#characteristics.controlPoint, packet, { response: true }, (error) => {
			if (!error) return;
			this.delegate?.onANCSError?.(normalizeControlPointError(error));
			this.#activeRequest = undefined;
			this.#requestNext();
		});
	}

	#handleDataSource(fragment) {
		if (!this.#activeRequest) return;
		this.#response.append(fragment);
		if (this.#activeRequest.type === "app") this.#handleAppAttributeResponse();
		else this.#handleNotificationAttributeResponse();
	}

	#handleNotificationAttributeResponse() {
		const parsed = parseNotificationAttributeResponse(this.#response.view(), decoder);
		if (!parsed) return;
		const notification = this.#activeRequest.notification;
		if (parsed.uid !== notification.uid) {
			this.delegate?.onANCSError?.("ANCS response UID mismatch");
			this.#completeRequest();
			return;
		}

		Object.assign(notification, parsed.attributes);
		notification.hasPositiveAction = Boolean(notification.flags & EventFlag.positiveAction);
		notification.hasNegativeAction = Boolean(notification.flags & EventFlag.negativeAction);
		const appIdentifier = notification.appIdentifier;
		if (!appIdentifier) {
			this.#deliverNotification(notification);
			return;
		}
		if (this.#appNames.has(appIdentifier)) {
			notification.appName = this.#appNames.get(appIdentifier);
			this.#deliverNotification(notification);
			return;
		}

		this.#activeRequest = { type: "app", appIdentifier, notification };
		this.#response.clear();
		this.#gatt.write(
			this.#characteristics.controlPoint,
			makeAppAttributeRequest(new Uint8Array(ArrayBuffer.fromString(appIdentifier))),
			{ response: true },
			(error) => {
				if (!error) return;
				this.delegate?.onANCSError?.(normalizeControlPointError(error));
				notification.appName = appIdentifier;
				this.#deliverNotification(notification);
			},
		);
	}

	#handleAppAttributeResponse() {
		const parsed = parseAppAttributeResponse(this.#response.view(), decoder);
		if (!parsed) return;
		if (this.#activeRequest?.type !== "app") return;
		const { appIdentifier, notification } = this.#activeRequest;
		if (parsed.appIdentifier !== appIdentifier) {
			this.delegate?.onANCSError?.("ANCS app response identifier mismatch");
			notification.appName = appIdentifier;
		} else {
			notification.appName = parsed.displayName || appIdentifier;
			this.#appNames.set(appIdentifier, notification.appName);
		}
		this.#deliverNotification(notification);
	}

	#deliverNotification(notification) {
		this.delegate?.onANCSNotification?.(notification);
		this.#completeRequest();
	}

	#completeRequest() {
		this.#activeRequest = undefined;
		this.#response.clear();
		this.#requestNext();
	}

	#reset() {
		this.#gatt = undefined;
		this.#characteristics = {};
		this.#requests.length = 0;
		this.#activeRequest = undefined;
		this.#response.clear();
	}
}

function normalizeControlPointError(error: unknown) {
	let status: number | undefined;
	if (typeof error === "number") status = error;
	else if (typeof error === "object" && error && "status" in error && typeof error.status === "number")
		status = error.status;
	else if (error instanceof Error) status = Number(error.message);
	else if (typeof error === "string") status = Number(error);

	if (status === undefined || !Number.isInteger(status)) return error;
	const code = status > 0xff ? status & 0xff : status;
	const definition = ANCS_ERROR_DEFINITIONS[code];
	if (!definition) return error;

	const normalized = new Error(definition.message) as Error & { code: string; status: number };
	normalized.name = "ANCSControlPointError";
	normalized.code = definition.code;
	normalized.status = status;
	return normalized;
}

export type { ANCSAction, ANCSClientDelegate, ANCSClientOptions, ANCSNotification };
export { ActionID, AppAttributeID, CategoryID, EventFlag, EventID, NotificationAttributeID };
export default ANCSClient;
