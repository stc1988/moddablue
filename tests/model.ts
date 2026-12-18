import {
	applyServiceUpdate,
	createInitialModel,
	setActionPending,
} from "../examples/ancs-notifications/NotificationModel.ts";

// Keep these assertions portable between Node.js and the XS command-line host.
const model = createInitialModel();
for (let uid = 0; uid <= 20; uid++) {
	applyServiceUpdate(model, { notification: { uid, title: "original", receivedAt: 0 } });
}
const ids = model.notifications.map((n) => n.uid);
if (ids.length !== 20 || ids.some((id, index) => id !== 20 - index))
	throw new Error("Expected the newest 20 notifications in descending order");
setActionPending(model, 19, true);
if (!model.notifications[1].pendingAction) throw new Error("Missing pending action");
applyServiceUpdate(model, { notification: { uid: 19, message: "edited" } });
const item = model.notifications[1];
if (
	item.uid !== 19 ||
	item.pendingAction ||
	item.title !== "original" ||
	item.message !== "edited" ||
	model.notifications.length !== 20
)
	throw new Error("Partial update must merge in place and clear pending action");
applyServiceUpdate(model, { clearNotifications: true });
if (model.notifications.length) throw new Error("Expected empty notification list");
