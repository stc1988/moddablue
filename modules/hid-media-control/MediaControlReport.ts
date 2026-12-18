const MAX_CONSUMER_CONTROL_USAGE = 0x03ff;

function createMediaReport(usage: number) {
	if (!Number.isInteger(usage) || usage < 0 || usage > MAX_CONSUMER_CONTROL_USAGE) {
		throw new RangeError(`usage must be an integer from 0 through ${MAX_CONSUMER_CONTROL_USAGE}.`);
	}
	return Uint8Array.of(usage & 0xff, usage >> 8);
}

export { createMediaReport };
