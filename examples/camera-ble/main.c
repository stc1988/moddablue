#include "xsmc.h"
#include "mc.defines.h"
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
