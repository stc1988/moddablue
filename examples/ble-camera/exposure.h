#ifndef BLE_CAMERA_EXPOSURE_H
#define BLE_CAMERA_EXPOSURE_H

#include <stdint.h>

// Inspect the Y byte of one pixel per 16x16 cell in a QVGA YCbYCr frame.
// A small bright window or a transient flash should not restart exposure.
typedef struct {
	uint8_t bright, normal, latched, pink, reset;
} ExposureGuard;

static int cameraExposureClipped(ExposureGuard *guard, const uint8_t *pixels)
{
	unsigned clipped = 0, pink = 0, low = 255, high = 0;
	for (unsigned y = 8; y < 240; y += 16)
		for (unsigned x = 8; x < 320; x += 16) {
			const uint8_t *pair = pixels + 2 * (320 * y + x);
			unsigned luma = pair[0];
			if (luma < low) low = luma;
			if (luma > high) high = luma;
			clipped += luma >= 228;
			pink += luma >= 195 && pair[1] >= 131 && pair[1] <= 155 && pair[3] >= 132 && pair[3] <= 155;
		}

	// A stalled pink image can remain below the whiteout threshold.
	if (pink >= 270 && high - low <= 24) {
		if (!guard->reset && ++guard->pink >= 60) {
			guard->reset = 1;
			guard->latched = 1;
			guard->normal = 0;
			return 2;
		}
		guard->normal = 0;
	}
	else guard->pink = 0;

	if (clipped < 240) {
		guard->bright = 0;
		if (!guard->pink && guard->latched && ++guard->normal >= 30)
			guard->latched = guard->reset = 0;
		return 0;
	}
	guard->normal = 0;
	if (guard->latched || ++guard->bright < 8)
		return 0;
	guard->latched = 1;
	return 1;
}

#endif
