const pending = new Map();
export default {
	set(callback) {
		pending.set(callback, false);
		return callback;
	},
	repeat(callback) {
		pending.set(callback, true);
		return callback;
	},
	clear(callback) {
		pending.delete(callback);
	},
	flush() {
		for (let i = 0; pending.size; i++) {
			if (i >= 100) throw new Error("Timer queue did not drain");
			for (const [callback, repeating] of pending) {
				if (!repeating) pending.delete(callback);
				callback();
			}
		}
	},
};
