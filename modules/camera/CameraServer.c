#include "xsmc.h"
#include "host/ble_hs.h"
#include "host/ble_gap.h"
#include "os/os_mbuf.h"
#include <stdio.h>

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
	printf("BLE Camera %s\n", xsmcToString(xsArg(0)));
	fflush(stdout);
}

// Use the same validated peripheral connection handle as the SDK's central adapter.
extern uint16_t xs_ble_server_get_conn_handle(xsMachine *the, xsSlot *slot);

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
