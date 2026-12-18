const JSON_RPC_CHANNEL = 2;
const REPORT_LENGTH = 63;
const CHUNK_LENGTH = 61;
const MAXIMUM_MESSAGE_LENGTH = 2048;

function completeJSONMessageLength(bytes: number[]): number {
	let depth = 0;
	let escaped = false;
	let inString = false;
	for (let index = 0; index < bytes.length; index++) {
		const byte = bytes[index];
		if (inString) {
			if (escaped) escaped = false;
			else if (byte === 0x5c) escaped = true;
			else if (byte === 0x22) inString = false;
			continue;
		}
		if (byte === 0x22) inString = true;
		else if (byte === 0x7b || byte === 0x5b) depth++;
		else if (byte === 0x7d || byte === 0x5d) {
			depth--;
			if (depth === 0) return index + 1;
		}
	}
	return 0;
}

function makeReport(payload: Uint8Array, offset: number) {
	const length = Math.min(CHUNK_LENGTH, payload.length - offset);
	const report = new Uint8Array(REPORT_LENGTH);
	report[0] = JSON_RPC_CHANNEL;
	report[1] = length;
	report.set(payload.subarray(offset, offset + length), 2);
	return report;
}

function appendReport(bytes: number[], report: Uint8Array): boolean {
	if (report.length < 2 || report[0] !== JSON_RPC_CHANNEL) return false;
	const length = report[1];
	if (length > CHUNK_LENGTH || length > report.length - 2 || bytes.length + length > MAXIMUM_MESSAGE_LENGTH) {
		bytes.length = 0;
		return false;
	}
	for (let i = 0; i < length; i++) bytes.push(report[i + 2]);
	return true;
}

function takeMessage(bytes: number[]) {
	while (bytes.length && (bytes[0] === 0x0d || bytes[0] === 0x0a)) bytes.shift();
	const length = completeJSONMessageLength(bytes);
	if (length) return bytes.splice(0, length);
}

export { appendReport, CHUNK_LENGTH, makeReport, REPORT_LENGTH, takeMessage };
