import assert from "node:assert/strict";
import test from "node:test";
import { applyServiceUpdate, createInitialModel } from "../examples/ancs-notifications/NotificationModel.ts";
import MockNotificationService from "../examples/ancs-notifications/services/MockNotificationService.ts";
import Timer from "./timer.mjs";

test("notification model handles eviction, partial updates and clearing", async () => {
	await import("./model.ts");
});

test("mock service removes only the dismissed notification after confirmation", () => {
	const model = createInitialModel();
	const service = new MockNotificationService();
	service.delegate = { onServiceUpdate: (update) => applyServiceUpdate(model, update) };
	service.addNextNotification();
	service.addNextNotification();
	const [latest, first] = model.notifications;
	assert.equal(service.performAction(latest.uid, "positive"), false);
	assert.equal(service.dismiss(latest.uid), true);
	assert.equal(model.notifications.length, 2);
	Timer.flush();
	assert.deepEqual(model.notifications, [first]);
	assert.equal(service.dismiss(latest.uid), false);
});
