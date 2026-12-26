// Smooth small jumps across JPEG block boundaries only in locally flat regions.
export function deblock(rgba, width, height) {
	function pass(lines, length, stride, step) {
		for (let line = 0; line < lines; line++) {
			for (let x = 8; x + 3 < length; x += 8) {
				const b = line * stride + x * step;
				const a = b - step;
				let jump = 0,
					texture = 0;
				for (let c = 0; c < 3; c++) {
					const left = rgba[a + c],
						right = rgba[b + c];
					jump = Math.max(jump, Math.abs(right - left));
					texture = Math.max(
						texture,
						Math.abs(left - rgba[a + c - 2 * step]),
						Math.abs(right - rgba[b + c + 2 * step]),
					);
				}
				if (jump < 2 || jump > 32 || texture > 6 || texture >= jump) continue;
				const weight = (Math.min(1, (36 - jump) / 16) * (1 - texture / jump)) / 8;
				for (let c = 0; c < 3; c++) {
					const delta = (rgba[b + c] - rgba[a + c]) * weight;
					for (let k = 0; k < 3; k++) {
						const change = Math.round(delta * (3 - k));
						rgba[a + c - k * step] += change;
						rgba[b + c + k * step] -= change;
					}
				}
			}
		}
	}
	pass(height, width, width * 4, 4);
	pass(width, height, 4, width * 4);
}
