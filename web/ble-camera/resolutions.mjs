// Image Info supplies the default. Version 2 adds explicit shutter IDs and dimensions.
export function stillSizes(width, height, view) {
	const defaults = [{ id: 0, width, height }];
	if (!width || !height || !view) return defaults;
	// Version 1 explicitly promises both fixed Shutter IDs.
	if (view.byteLength === 1 && view.getUint8(0) === 1) {
		const legacy = [
			{ id: 2, width: 320, height: 240 },
			{ id: 3, width: 640, height: 480 },
		];
		return defaults.concat(legacy.filter((size) => size.width !== width || size.height !== height));
	}
	if (view.byteLength < 6 || view.byteLength > 21 || view.byteLength % 5 !== 1 || view.getUint8(0) !== 2)
		return defaults;
	const sizes = [];
	for (let offset = 1; offset < view.byteLength; offset += 5) {
		const id = view.getUint8(offset);
		const w = view.getUint16(offset + 1, true);
		const h = view.getUint16(offset + 3, true);
		if (id < 2 || !w || !h || (w === width && h !== height) || sizes.some((size) => size.id === id || size.width === w))
			return defaults;
		sizes.push({ id, width: w, height: h });
	}
	return defaults.concat(sizes.filter((size) => size.width !== width || size.height !== height));
}
