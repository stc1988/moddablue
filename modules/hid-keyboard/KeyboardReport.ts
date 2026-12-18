const ASCII_A = 0x61;
const ASCII_1 = 0x31;
const MODIFIER = {
	LEFT_CONTROL: 0x01,
	LEFT_SHIFT: 0x02,
	LEFT_ALT: 0x04,
	LEFT_GUI: 0x08,
	RIGHT_CONTROL: 0x10,
	RIGHT_SHIFT: 0x20,
	RIGHT_ALT: 0x40,
	RIGHT_GUI: 0x80,
} as const;
Object.freeze(MODIFIER);

type Modifier = (typeof MODIFIER)[keyof typeof MODIFIER] | number;

const KEY_CODE = {
	A: 0x04,
	B: 0x05,
	C: 0x06,
	D: 0x07,
	E: 0x08,
	F: 0x09,
	G: 0x0a,
	H: 0x0b,
	I: 0x0c,
	J: 0x0d,
	K: 0x0e,
	L: 0x0f,
	M: 0x10,
	N: 0x11,
	O: 0x12,
	P: 0x13,
	Q: 0x14,
	R: 0x15,
	S: 0x16,
	T: 0x17,
	U: 0x18,
	V: 0x19,
	W: 0x1a,
	X: 0x1b,
	Y: 0x1c,
	Z: 0x1d,
	NUMBER_1: 0x1e,
	NUMBER_2: 0x1f,
	NUMBER_3: 0x20,
	NUMBER_4: 0x21,
	NUMBER_5: 0x22,
	NUMBER_6: 0x23,
	NUMBER_7: 0x24,
	NUMBER_8: 0x25,
	NUMBER_9: 0x26,
	NUMBER_0: 0x27,
	ENTER: 0x28,
	ESCAPE: 0x29,
	BACKSPACE: 0x2a,
	TAB: 0x2b,
	SPACE: 0x2c,
	MINUS: 0x2d,
	EQUAL: 0x2e,
	LEFT_BRACKET: 0x2f,
	RIGHT_BRACKET: 0x30,
	BACKSLASH: 0x31,
	SEMICOLON: 0x33,
	SINGLE_QUOTE: 0x34,
	GRAVE_ACCENT: 0x35,
	COMMA: 0x36,
	PERIOD: 0x37,
	FORWARD_SLASH: 0x38,
	CAPS_LOCK: 0x39,
	F1: 0x3a,
	F2: 0x3b,
	F3: 0x3c,
	F4: 0x3d,
	F5: 0x3e,
	F6: 0x3f,
	F7: 0x40,
	F8: 0x41,
	F9: 0x42,
	F10: 0x43,
	F11: 0x44,
	F12: 0x45,
	PRINT_SCREEN: 0x46,
	SCROLL_LOCK: 0x47,
	PAUSE: 0x48,
	INSERT: 0x49,
	HOME: 0x4a,
	PAGE_UP: 0x4b,
	DELETE: 0x4c,
	END: 0x4d,
	PAGE_DOWN: 0x4e,
	RIGHT_ARROW: 0x4f,
	LEFT_ARROW: 0x50,
	DOWN_ARROW: 0x51,
	UP_ARROW: 0x52,
	NUM_LOCK: 0x53,
	KEYPAD_FORWARD_SLASH: 0x54,
	KEYPAD_ASTERISK: 0x55,
	KEYPAD_MINUS: 0x56,
	KEYPAD_PLUS: 0x57,
	KEYPAD_ENTER: 0x58,
	KEYPAD_1: 0x59,
	KEYPAD_2: 0x5a,
	KEYPAD_3: 0x5b,
	KEYPAD_4: 0x5c,
	KEYPAD_5: 0x5d,
	KEYPAD_6: 0x5e,
	KEYPAD_7: 0x5f,
	KEYPAD_8: 0x60,
	KEYPAD_9: 0x61,
	KEYPAD_0: 0x62,
	KEYPAD_PERIOD: 0x63,
	NON_US_BACKSLASH: 0x64,
	APPLICATION: 0x65,
} as const;
Object.freeze(KEY_CODE);

type KeyCode = (typeof KEY_CODE)[keyof typeof KEY_CODE];

function shiftedCharacter(character: string) {
	switch (character) {
		case "!":
			return "1";
		case "@":
			return "2";
		case "#":
			return "3";
		case "$":
			return "4";
		case "%":
			return "5";
		case "^":
			return "6";
		case "&":
			return "7";
		case "*":
			return "8";
		case "(":
			return "9";
		case ")":
			return "0";
		case "_":
			return "-";
		case "+":
			return "=";
		case "{":
			return "[";
		case "}":
			return "]";
		case "|":
			return "\\";
		case ":":
			return ";";
		case '"':
			return "'";
		case "~":
			return "`";
		case "<":
			return ",";
		case ">":
			return ".";
		case "?":
			return "/";
		default:
			return undefined;
	}
}

function keyInfoForCharacter(character: string): { keyCode: number; modifiers: number } | undefined {
	if (character.length !== 1) return undefined;

	let modifiers = 0;
	const shifted = shiftedCharacter(character);
	if (shifted !== undefined) {
		character = shifted;
		modifiers |= MODIFIER.LEFT_SHIFT;
	}

	let code = character.charCodeAt(0);
	if (code >= 0x41 && code <= 0x5a) {
		modifiers |= MODIFIER.LEFT_SHIFT;
		code += 0x20;
	}

	if (code >= 0x61 && code <= 0x7a) {
		return { keyCode: KEY_CODE.A + code - ASCII_A, modifiers };
	}
	if (code >= 0x31 && code <= 0x39) {
		return { keyCode: KEY_CODE.NUMBER_1 + code - ASCII_1, modifiers };
	}

	switch (code) {
		case 0x30:
			return { keyCode: KEY_CODE.NUMBER_0, modifiers };
		case 0x08:
			return { keyCode: KEY_CODE.BACKSPACE, modifiers };
		case 0x09:
			return { keyCode: KEY_CODE.TAB, modifiers };
		case 0x0a:
		case 0x0d:
			return { keyCode: KEY_CODE.ENTER, modifiers };
		case 0x20:
			return { keyCode: KEY_CODE.SPACE, modifiers };
		case 0x27:
			return { keyCode: KEY_CODE.SINGLE_QUOTE, modifiers };
		case 0x2c:
			return { keyCode: KEY_CODE.COMMA, modifiers };
		case 0x2d:
			return { keyCode: KEY_CODE.MINUS, modifiers };
		case 0x2e:
			return { keyCode: KEY_CODE.PERIOD, modifiers };
		case 0x2f:
			return { keyCode: KEY_CODE.FORWARD_SLASH, modifiers };
		case 0x3b:
			return { keyCode: KEY_CODE.SEMICOLON, modifiers };
		case 0x3d:
			return { keyCode: KEY_CODE.EQUAL, modifiers };
		case 0x5b:
			return { keyCode: KEY_CODE.LEFT_BRACKET, modifiers };
		case 0x5c:
			return { keyCode: KEY_CODE.BACKSLASH, modifiers };
		case 0x5d:
			return { keyCode: KEY_CODE.RIGHT_BRACKET, modifiers };
		case 0x60:
			return { keyCode: KEY_CODE.GRAVE_ACCENT, modifiers };
		default:
			return undefined;
	}
}

function createKeyReport(keyCodes: (KeyCode | number)[], modifiers: number): Uint8Array {
	if (keyCodes.length > 6) {
		throw new RangeError("A keyboard HID report can contain at most 6 key codes.");
	}

	const report = Uint8Array.of(modifiers & 0xff, 0, 0, 0, 0, 0, 0, 0);
	for (let i = 0; i < keyCodes.length; i++) {
		report[i + 2] = keyCodes[i] & 0xff;
	}
	return report;
}

export { createKeyReport, KEY_CODE, type KeyCode, keyInfoForCharacter, MODIFIER, type Modifier };
