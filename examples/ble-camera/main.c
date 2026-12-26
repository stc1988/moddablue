#include "xsmc.h"
#include "mc.defines.h"
#ifdef MODDEF_CAMERA_FAST_CAM
#include "xsHost.h"
#include "exposure.h"
#include "esp_jpeg_enc.h"
#include "esp_camera.h"
#include "esp_log_write.h"
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

// Single producer, one in-flight frame. Only the XS task touches JS values.
static struct {
	TaskHandle_t task;
	xsMachine *machine;
	xsSlot callback;
	jpeg_enc_handle_t encoder;
	uint8_t *pixels, *jpeg;
	int length;
	uint8_t quality;
} worker;

static void deliverJPEG(void *machine, void *refcon, uint8_t *message, uint16_t messageLength)
{
	xsMachine *the = machine;
	xsBeginHost(the);
		xsmcVars(2);
		xsVar(0) = worker.callback;
		xsForget(worker.callback);
		worker.pixels = NULL;
		if (worker.length > 0 && worker.length <= 65535)
			xsmcSetArrayBuffer(xsVar(1), worker.jpeg, worker.length);
		xsCallFunction1(xsVar(0), xsUndefined, xsVar(1));
	xsEndHost(the);
}

static void encodeLoop(void *unused)
{
	uint8_t quality = 50;
	for (;;) {
		ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
		int rc = JPEG_ERR_OK;
		if (worker.quality != quality) {
			rc = jpeg_enc_set_quality(worker.encoder, worker.quality);
			if (rc == JPEG_ERR_OK)
				quality = worker.quality;
		}
		if (rc == JPEG_ERR_OK)
			rc = jpeg_enc_process(worker.encoder, worker.pixels, 320 * 240 * 2,
				worker.jpeg, 65536, &worker.length);
		if (rc != JPEG_ERR_OK) {
			esp_log_write(ESP_LOG_ERROR, "camera", "JPEG encode failed: %d\n", rc);
			worker.length = 0;
		}
		// The frame remains owned by the callback until XS accepts completion.
		while (modMessagePostToMachine(worker.machine, NULL, 0, deliverJPEG, NULL))
			vTaskDelay(1);
	}
}

static int configureTiming(sensor_t *sensor)
{
	// GC0308 corrupts the left edge at HBLANK <= 72. 84 was the first clean setting tested.
	// Page 0: HBLANK low byte and high nibble. Keep VBLANK unchanged.
	return sensor->set_reg(sensor, 0xfe, 0xff, 0) ||
		sensor->set_reg(sensor, 0x01, 0xff, 84) ||
		sensor->set_reg(sensor, 0x0f, 0x0f, 0);
}

void xs_camera_init_encoder(xsMachine *the)
{
	sensor_t *sensor = esp_camera_sensor_get();
	if (!sensor || sensor->id.PID != GC0308_PID)
		xsUnknownError("Expected GC0308");
	if (configureTiming(sensor))
		xsUnknownError("GC0308 timing failed");

	jpeg_enc_config_t config = DEFAULT_JPEG_ENC_CONFIG();
	config.width = 320;
	config.height = 240;
	config.src_type = JPEG_PIXEL_FORMAT_YCbYCr;
	config.subsampling = JPEG_SUBSAMPLE_420;
	config.quality = 50;
	worker.machine = the;
	worker.jpeg = heap_caps_aligned_alloc(16, 65536, MALLOC_CAP_SPIRAM);
	if (!worker.jpeg || jpeg_enc_open(&config, &worker.encoder) != JPEG_ERR_OK ||
		xTaskCreatePinnedToCore(encodeLoop, "camera-jpeg", 8192, NULL, 5, &worker.task, 1) != pdPASS) {
		if (worker.encoder) jpeg_enc_close(worker.encoder);
		heap_caps_free(worker.jpeg);
		xsUnknownError("JPEG worker unavailable");
	}
}

void xs_camera_encode_jpeg(xsMachine *the)
{
	void *pixels;
	xsUnsignedValue size;
	xsmcGetBufferReadable(xsArg(0), &pixels, &size);
	if (size != 320 * 240 * 2 || ((uintptr_t)pixels & 15))
		xsRangeError("Expected aligned QVGA YUV422");
	if (worker.pixels)
		xsUnknownError("JPEG worker busy");
	worker.quality = xsmcTest(xsArg(2)) ? MODDEF_CAMERA_STREAM_QUALITY : 50;
	worker.callback = xsArg(1);
	xsRemember(worker.callback);
	worker.pixels = pixels;
	xTaskNotifyGive(worker.task);
}
#else
void xs_camera_init_encoder(xsMachine *the)
{
	xsUnknownError("Fast CAM disabled");
}

#ifdef MODDEF_CAMERA_SOFTWARE_JPEG
#include "img_converters.h"
#include <stdlib.h>
#endif

void xs_camera_encode_jpeg(xsMachine *the)
{
#ifdef MODDEF_CAMERA_SOFTWARE_JPEG
	int width = xsmcToInteger(xsArg(1));
	int height = xsmcToInteger(xsArg(2));
	void *pixels;
	xsUnsignedValue size;
	xsmcGetBufferReadable(xsArg(0), &pixels, &size);
	if (width != 320 || height != 240 || size != 320 * 240 * 2)
		xsRangeError("Expected a QVGA RGB565 frame");

	uint8_t *jpeg = NULL;
	size_t length = 0;
	if (!fmt2jpg(pixels, size, width, height, PIXFORMAT_RGB565, 50, &jpeg, &length))
		return;
	xsTry {
		if (length && length <= 65535)
			xsmcSetArrayBuffer(xsResult, jpeg, length);
	}
	xsCatch {
		free(jpeg);
		xsThrow(xsException);
	}
	free(jpeg);
#else
	xsUnknownError("Software JPEG disabled");
#endif
}
#endif

void xs_camera_check_exposure(xsMachine *the)
{
#ifdef MODDEF_CAMERA_FAST_CAM
	static ExposureGuard guard;
	void *pixels;
	xsUnsignedValue size;
	xsmcGetBufferReadable(xsArg(0), &pixels, &size);
	int recovery = size == 320 * 240 * 2 ? cameraExposureClipped(&guard, pixels) : 0;
	if (!recovery)
		return;

	// GC0308 page 0, AEC_MODE3 bit 7. Re-enable even if a write fails.
	// Seed exposure with one anti-flicker step and restore the driver gain.
	sensor_t *sensor = esp_camera_sensor_get();
	if (!sensor || sensor->id.PID != GC0308_PID)
		return;
	if (recovery == 2) {
		camera_status_t saved = sensor->status;
		int failed = sensor->reset(sensor) ||
			sensor->set_pixformat(sensor, PIXFORMAT_YUV422) ||
			sensor->set_framesize(sensor, FRAMESIZE_QVGA) ||
			configureTiming(sensor) ||
			sensor->set_contrast(sensor, saved.contrast) ||
			sensor->set_saturation(sensor, saved.saturation) ||
			sensor->set_sharpness(sensor, saved.sharpness) ||
			sensor->set_wb_mode(sensor, saved.wb_mode);
		xsmcSetInteger(xsResult, failed ? -2 : 2);
		return;
	}
	int rc = sensor->set_reg(sensor, 0xfe, 0xff, 0);
	if (!rc) {
		rc = sensor->set_reg(sensor, 0xd2, 0x80, 0);
		if (!rc) {
			rc |= sensor->set_reg(sensor, 0x03, 0x0f, 0);
			rc |= sensor->set_reg(sensor, 0x04, 0xff, 120);
			rc |= sensor->set_reg(sensor, 0x50, 0xff, 0x14);
		}
		rc |= sensor->set_reg(sensor, 0xd2, 0x80, 0x80);
	}
	xsmcSetInteger(xsResult, rc ? -1 : 1);
#endif
}
