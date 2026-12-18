// Drive the SDK callbacks synchronously. Only the Apple service is present.
export class GATTClient {
	writes = [];
	subscriptions = [];
	constructor(options) {
		Object.assign(this, options);
		GATTClient.current = this;
	}
	getPrimaryServices([uuid], done) {
		done(null, uuid.length === 4 ? [] : [{ uuid }]);
	}
	getCharacteristics(_service, uuids, done) {
		done(
			null,
			uuids.map((uuid) => ({ uuid, handle: uuid })),
		);
	}
	subscribe({ uuid }, done) {
		this.subscriptions.push(uuid);
		done();
	}
	write({ uuid }, bytes, { response }, done) {
		this.writes.push({ uuid, bytes: [...bytes], response });
		done();
	}
	values = new Map();
	read(characteristic, done) {
		if (!characteristic) return this.notification;
		if (!this.values.has(characteristic.uuid)) throw new Error(`Unexpected read of ${characteristic.uuid}`);
		done(null, this.values.get(characteristic.uuid));
	}
	receive(handle, bytes) {
		if (!this.subscriptions.includes(handle)) throw new Error(`Not subscribed to ${handle}`);
		this.notification = Object.assign(Uint8Array.from(bytes).buffer, { handle });
		this.onReadable(1);
	}
}

export function connect(client) {
	client.connect("peer");
	const gatt = GATTClient.current;
	gatt.onSecured({ encrypted: true, bonded: true });
	return gatt;
}

export class GATTServer {
	static properties = {
		read: 2,
		writeWithoutResponse: 4,
		write: 8,
		readEncrypted: 514,
		writeEncrypted: 4104,
		subscribeEncrypted: 32784,
	};
	constructor(options) {
		GATTServer.current = options;
	}
}

export function host() {
	const { services, onConnect } = GATTServer.current;
	const reports = [];
	const connection = {
		notify(_characteristic, buffer, done) {
			reports.push([...new Uint8Array(buffer)]);
			done?.();
		},
	};
	onConnect(connection);
	const characteristics = services.find((s) => s.uuid === "1812").characteristics;
	function report(type, id) {
		return characteristics.find(
			(c) =>
				c.uuid === "2a4d" &&
				c.descriptors.some((d) => d.uuid === "2908" && d.value[1] === type && (id === undefined || d.value[0] === id)),
		);
	}
	return { connection, reports, report };
}
