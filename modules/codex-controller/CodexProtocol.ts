import {
	type ActionKey,
	type AgentKey,
	type AgentStatus,
	type AmbientStatus,
	type EncoderStepKey,
	HID_KEY,
	LIGHTING_EFFECT,
	type LightingEffect,
	type LightingStatus,
} from "moddablue/codex-controller/service";

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function isDecimalDigit(character: string): boolean {
	return character >= "0" && character <= "9";
}

function isAgentKey(key: string): key is AgentKey {
	return key.length === 4 && key.startsWith("AG0") && key[3] >= "0" && key[3] <= "5";
}

function isActionKey(key: string): key is ActionKey {
	return key.length === 5 && key.startsWith("ACT") && isDecimalDigit(key[3]) && isDecimalDigit(key[4]);
}

function isEncoderStepKey(key: string): key is EncoderStepKey {
	return key === HID_KEY.ENC_CW || key === HID_KEY.ENC_CC;
}

function optionalNumber(
	source: Record<string, unknown>,
	key: string,
	minimum: number,
	maximum: number,
	integer = false,
): number | undefined {
	const value = source[key];
	if (value === undefined) return undefined;
	if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) return undefined;
	if (integer && !Number.isInteger(value)) return undefined;
	return value;
}

function toLightingStatus(value: unknown): LightingStatus | undefined {
	if (!isRecord(value)) return undefined;
	const color = optionalNumber(value, "c", 0, 0xffffff, true);
	const brightness = optionalNumber(value, "b", 0, 1);
	const effect = optionalNumber(value, "e", LIGHTING_EFFECT.OFF, LIGHTING_EFFECT.SHALLOW_BREATH, true) as
		| LightingEffect
		| undefined;
	const speed = optionalNumber(value, "s", 0, 1);
	const magic = optionalNumber(value, "m", 0, 1);
	if (
		color === undefined &&
		brightness === undefined &&
		effect === undefined &&
		speed === undefined &&
		magic === undefined
	) {
		return undefined;
	}
	return {
		...(color === undefined ? {} : { color }),
		...(brightness === undefined ? {} : { brightness }),
		...(effect === undefined ? {} : { effect }),
		...(speed === undefined ? {} : { speed }),
		...(magic === undefined ? {} : { magic }),
	};
}

function toAgentStatus(value: unknown): AgentStatus | undefined {
	if (!isRecord(value)) return undefined;
	const id = optionalNumber(value, "id", 0, 5, true);
	if (id === undefined) return undefined;
	const lighting = toLightingStatus(value) ?? {};
	const syncKeysBacklight = optionalNumber(value, "sk", 0, 1, true);
	const syncAmbient = optionalNumber(value, "sa", 0, 1, true);
	return {
		key: `AG0${id}` as AgentKey,
		...lighting,
		...(syncKeysBacklight === undefined ? {} : { syncKeysBacklight: syncKeysBacklight === 1 }),
		...(syncAmbient === undefined ? {} : { syncAmbient: syncAmbient === 1 }),
	};
}

function toAgentStatuses(value: unknown): AgentStatus[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const statuses: AgentStatus[] = [];
	for (const item of value) {
		const status = toAgentStatus(item);
		if (status) statuses.push(status);
	}
	return statuses;
}

function toAmbientStatus(value: unknown): AmbientStatus | undefined {
	if (!isRecord(value)) return undefined;
	const ambient = toLightingStatus(value.ambient);
	const keys = toLightingStatus(value.keys);
	if (!ambient && !keys) return undefined;
	return {
		...(ambient ? { ambient } : {}),
		...(keys ? { keys } : {}),
	};
}

function toFocusedApp(value: unknown): string | undefined {
	if (!isRecord(value) || typeof value.appName !== "string") return undefined;
	return value.appName;
}

const DEFAULT_FIRMWARE_REVISION = "v1.0";

function makeResponse(id: unknown, method: string, batteryLevel: number) {
	if (id === undefined || !method) return;
	let result: Record<string, unknown> = { ok: 1 };
	if (method === "device.status") {
		result = {
			version: DEFAULT_FIRMWARE_REVISION,
			profile_index: 0,
			layer_index: 1,
			battery: batteryLevel,
			is_charging: false,
		};
	} else if (method === "sys.version") {
		result = { version: DEFAULT_FIRMWARE_REVISION };
	}
	return { id, method, result };
}

export {
	DEFAULT_FIRMWARE_REVISION,
	isActionKey,
	isAgentKey,
	isEncoderStepKey,
	isRecord,
	makeResponse,
	toAgentStatuses,
	toAmbientStatus,
	toFocusedApp,
};
