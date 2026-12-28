const keys = ["brightness", "contrast", "saturation", "sharpness", "denoise", "whiteBalance"];

function records(view, width) {
	if (!view.byteLength || view.getUint8(0) !== 1 || (view.byteLength - 1) % width)
		throw new Error("画質設定の形式が不正です");
	const result = new Map();
	for (let i = 1; i < view.byteLength; i += width) {
		const id = view.getUint8(i);
		if (!id || result.has(id)) throw new Error("画質項目の ID が不正です");
		result.set(id, width === 3 ? { min: view.getInt8(i + 1), max: view.getInt8(i + 2) } : view.getInt8(i + 1));
	}
	return result;
}

export function createControls(select) {
	const reset = select("#reset");
	const hint = select("#hint");
	const fields = keys.map((key, i) => {
		const input = select(`#${key}`);
		const display = select(`#${key}-value`);
		input.oninput = () => {
			display.value = Number(input.min) < 0 && input.valueAsNumber > 0 ? `+${input.value}` : input.value;
		};
		return {
			input,
			display,
			rangeCell: select(`#${key}-range`),
			reported: select(`#${key}-reported`),
			id: i + 1,
			initial: 0,
			current: 0,
		};
	});
	let characteristic;
	function clear(message = "接続時に対応項目を確認します。") {
		characteristic = undefined;
		reset.disabled = true;
		hint.textContent = message;
		for (const { input, display, rangeCell, reported } of fields) {
			rangeCell.textContent = reported.textContent = "—";
			input.disabled = true;
			display.value = "—";
		}
	}
	reset.onclick = () => {
		for (const { input, initial } of fields) {
			if (input.disabled) continue;
			input.value = String(initial);
			input.oninput();
		}
	};
	function showValues(values) {
		for (const field of fields) {
			const value = values.get(field.id);
			field.reported.textContent = value === undefined ? "—" : String(value);
			field.current = value;
		}
	}
	async function load(camera, service, active, request, stage = (_label) => {}) {
		let fallback;
		try {
			let config, limits;
			try {
				const caps = await camera.getCharacteristic(service.replace("0100", "0103"));
				if (!active()) return;
				config = await camera.getCharacteristic(service.replace("0100", "0104"));
				if (!caps || !config) throw new DOMException("設定項目なし", "NotFoundError");
				if (!active()) return;
				stage("画質範囲の読み取り（暗号化）");
				limits = records(await caps.readValue(), 3);
			} catch (error) {
				if (!active() || error.name !== "NotFoundError") throw error;
				stage("互換設定の取得");
				fallback = await request();
				limits = records(fallback.limits, 3);
				config = {
					async readValue() {
						return fallback.values;
					},
					async writeValueWithResponse(bytes) {
						fallback = await request(bytes);
					},
				};
			}
			if (!active()) return;
			stage("画質の現在値の読み取り");
			const values = records(await config.readValue(), 2);
			if (!active()) return;
			characteristic = config;
			showValues(values);
			for (const field of fields) {
				const range = limits.get(field.id);
				field.rangeCell.textContent = range ? `${range.min} 〜 ${range.max}` : "非対応";
				const value = values.get(field.id);
				if (!range || range.min >= range.max || !Number.isInteger(value) || value < range.min || value > range.max)
					continue;
				const input = field.input;
				input.min = String(range.min);
				input.max = String(range.max);
				field.initial = value;
				input.disabled = false;
				reset.disabled = false;
			}
			reset.onclick();
			hint.textContent = reset.disabled
				? "調整できる項目がありません。"
				: "次の撮影から反映します。ライブ中は自動で更新します。";
			return fallback?.info;
		} catch (error) {
			if (active())
				clear(
					error.message === "設定応答がありません"
						? "設定応答がありません。カメラのファームウェアを確認してください。"
						: "画質設定を取得できません。撮影のみ利用できます。",
				);
		}
	}
	function apply() {
		const config = characteristic;
		if (!config) return;
		const bytes = [1];
		const changes = [];
		for (const field of fields) {
			const value = field.input.valueAsNumber;
			if (field.input.disabled || field.current === value) continue;
			bytes.push(field.id, value);
			changes.push({ field, value });
		}
		if (!changes.length) return;
		return (async () => {
			let values;
			try {
				await config.writeValueWithResponse(Uint8Array.from(bytes));
				values = records(await config.readValue(), 2);
			} catch (error) {
				if (characteristic === config) clear("設定を反映できませんでした。再接続してください。");
				throw error;
			}
			if (characteristic !== config) return;
			showValues(values);
			for (const { field, value } of changes) {
				const { input, current } = field;
				if (current === value) continue;
				if (input.min !== "0" || input.max !== "100" || !Number.isInteger(current) || current < 0 || current > 100)
					throw new Error("設定値が一致しません");
				// A sensor may quantize the request. Preserve edits made during the write.
				if (input.valueAsNumber === value) {
					input.value = String(current);
					input.oninput();
				}
			}
		})();
	}
	return {
		clear,
		load,
		apply,
		changed: () => fields.some(({ input, current }) => !input.disabled && input.valueAsNumber !== current),
	};
}
