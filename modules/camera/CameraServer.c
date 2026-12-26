#include <string.h>
#include "xsmc.h"
#include "host/ble_hs.h"
#include "host/ble_gap.h"
#include "os/os_mbuf.h"
#include <stdio.h>
#include "esp_timer.h"

// The SDK forwards the connection descriptor but drops the GAP reason.
// This listener runs on the host task. Never call XS from here.
static int camera_gap_event(struct ble_gap_event *event, void *arg)
{
	if (event->type != BLE_GAP_EVENT_DISCONNECT) {
		const char *operation;
		int status;
		switch (event->type) {
			case BLE_GAP_EVENT_ENC_CHANGE:
				operation = "encryption";
				status = event->enc_change.status;
				break;
			case BLE_GAP_EVENT_PARING_COMPLETE:
				operation = "pairing";
				status = event->pairing_complete.status;
				break;
			case BLE_GAP_EVENT_CONN_UPDATE:
				operation = "interval";
				status = event->conn_update.status;
				break;
			case BLE_GAP_EVENT_NOTIFY_TX:
				operation = "tx";
				status = event->notify_tx.status;
				if (status == BLE_HS_EDONE) return 0;
				break;
			default:
				return 0;
		}
		if (status) {
			printf("BLE Camera GAP %s error=%d t_ms=%u\n", operation, status, (unsigned)(esp_timer_get_time() / 1000));
			fflush(stdout);
		}
		return 0;
	}
	const struct ble_gap_conn_desc *conn = &event->disconnect.conn;
	int reason = event->disconnect.reason;
	int hci = (reason >= BLE_HS_ERR_HCI_BASE && reason < BLE_HS_ERR_L2C_BASE)
		? reason - BLE_HS_ERR_HCI_BASE : -1;
	printf("BLE Camera GAP disconnect t_ms=%u handle=%u reason=%d hci=%d interval_us=%u timeout_ms=%u free_mbuf=%d\n",
		(unsigned)(esp_timer_get_time() / 1000), (unsigned)conn->conn_handle, reason, hci,
		(unsigned)conn->conn_itvl * 1250, (unsigned)conn->supervision_timeout * 10, os_msys_num_free());
	fflush(stdout);
	return 0;
}

void xs_camera_watch_gap(xsMachine *the)
{
	static struct ble_gap_event_listener listener;
	int rc = ble_gap_event_listener_register(&listener, camera_gap_event, NULL);
	if (rc && rc != BLE_HS_EALREADY)
		printf("BLE Camera GAP listener failed status=%d\n", rc);
}

// Notify completion can precede controller transmission. Leave room for
// ATT control traffic and fragmentation in both NimBLE buffer pools.
void xs_camera_buffers_busy(xsMachine *the)
{
	int total = os_msys_count();
	int available = os_msys_num_free();
	xsmcSetBoolean(xsResult, (total - available >= 8) || (available <= 4));
}

void xs_camera_log(xsMachine *the)
{
	printf("BLE Camera %s t_ms=%u\n", xsmcToString(xsArg(0)), (unsigned)(esp_timer_get_time() / 1000));
	fflush(stdout);
}

// Use the same validated peripheral connection handle as the SDK's central adapter.
extern uint16_t xs_ble_server_get_conn_handle(xsMachine *the, xsSlot *slot);

// A bonded central can finish encryption before XS receives onConnect.
// Starting a second SMP request then can leave it pending until timeout.
void xs_camera_secure_if_needed(xsMachine *the)
{
	xsSlot peer = xsArg(0);
	uint16_t handle = xs_ble_server_get_conn_handle(the, &peer);
	struct ble_gap_conn_desc connection;
	int rc = ble_gap_conn_find(handle, &connection);
	if (!rc && connection.sec_state.encrypted) {
		xsmcSetString(xsResult, "already encrypted");
		return;
	}
	if (!rc)
		rc = ble_gap_security_initiate(handle);
	xsmcSetInteger(xsResult, rc);
}

void xs_camera_connection_interval(xsMachine *the)
{
	xsSlot peer = xsArg(0);
	uint16_t handle = xs_ble_server_get_conn_handle(the, &peer);
	struct ble_gap_conn_desc connection;
	if (ble_gap_conn_find(handle, &connection))
		return;

	xsmcSetInteger(xsResult, ((unsigned)connection.conn_itvl * 5 + 3) / 4); // milliseconds, rounded up
	int request = xsmcTest(xsArg(1));
	printf("BLE Camera %s: interval=%u us latency=%u\n", request ? "initial" : "current",
		(unsigned)connection.conn_itvl * 1250, (unsigned)connection.conn_latency);
	if (!request || !connection.sec_state.encrypted || connection.conn_itvl <= 12)
		return;

	const struct ble_gap_upd_params params = {
		.itvl_min = 12, .itvl_max = 12, // 15 ms in 1.25 ms units
		.latency = 0,
		.supervision_timeout = 400, // 4 seconds in 10 ms units
	};
	int result = ble_gap_update_params(handle, &params);
	printf("BLE Camera request 15 ms: status=%d\n", result);
}

void xs_camera_same_prefix(xsMachine *the)
{
	void *bytes, *prefix;
	xsUnsignedValue length, n;
	xsmcGetBufferReadable(xsArg(0), &bytes, &length);
	xsmcGetBufferReadable(xsArg(1), &prefix, &n);
	xsmcSetBoolean(xsResult, n < length && !memcmp(bytes, prefix, n));
}

#include "scan.h"
#include <stdlib.h>

void xs_camera_pack_scan(xsMachine *the)
{
	uint8_t *bytes, *prefix;
	xsUnsignedValue length, n;
	xsmcGetBufferReadable(xsArg(0), (void **)&bytes, &length);
	xsmcGetBufferReadable(xsArg(1), (void **)&prefix, &n);
	if (n != SCAN_START || length <= n || length > 65535 || memcmp(bytes, prefix, n))
		return;
	// Only use the OV3660 predictor when the first Huffman table starts at byte 158.
	if (bytes[158] != 0xff || bytes[159] != 0xc4) return;
	ScanModel *model = malloc(sizeof(ScanModel) + length);
	if (!model) return;
	uint8_t *out = (uint8_t *)(model + 1);
	size_t used = pack_scan(model, bytes, length, out);
	xsTry {
		if (used && used < length)
			xsmcSetArrayBuffer(xsResult, out, used);
	}
	xsCatch {
		free(model);
		xsThrow(xsException);
	}
	free(model);
}
