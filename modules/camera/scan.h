#ifndef CAMERA_SCAN_H
#define CAMERA_SCAN_H

#include <stdint.h>
#include <stddef.h>
#include <string.h>

// OV3660 JPEG layout. Keep the bit model in sync with web/ble-camera/scan.mjs.
#define SCAN_START 623
typedef struct {
	uint8_t counts[4096][2];
	unsigned block, ac, run, bits, depth, index, code, prev[4];
} ScanModel;

static unsigned scan_context(ScanModel *s) {
	unsigned base = ((s->block >= 2) * 2 + !!s->ac) * 1024;
	if (s->bits) return base + 768 + s->bits;
	unsigned band = s->ac ? (s->ac == 1 ? 0 : s->ac <= 4 ? 1 : 2) : (s->prev[s->block] == 0 ? 0 : s->prev[s->block] <= 2 ? 1 : 2);
	return base + band * 256 + s->depth * 16 + (s->code & 15);
}

// Track Huffman symbols only to predict bits. Encode every scan bit unchanged.
static int scan_step(ScanModel *s, const uint8_t *jpeg, unsigned bit) {
	static const unsigned tables[] = {163, 196, 379, 412};
	if (s->bits) {
		if (--s->bits) return 1;
	} else {
		unsigned table = (s->block >= 2) * 2 + !!s->ac;
		const uint8_t *counts = jpeg + tables[table];
		unsigned count = counts[s->depth++];
		s->code = s->code * 2 + bit;
		if (s->code >= count) {
			s->code -= count;
			s->index += count;
			return s->depth < 16;
		}
		if (s->index + s->code >= (s->ac ? 162 : 12)) return 0;
		unsigned sym = counts[16 + s->index + s->code];
		s->depth = s->index = s->code = 0;
		s->bits = sym & 15;
		if (!s->ac) {
			s->prev[s->block] = s->bits;
			s->run = 1;
		} else s->run = sym ? 1 + (sym >> 4) : 64;
		if (s->bits) return 1;
	}
	s->ac += s->run;
	if (s->ac >= 64) {
		s->block = (s->block + 1) & 3;
		s->ac = 0;
	}
	return 1;
}

static size_t pack_scan(ScanModel *s, const uint8_t *src, size_t length, uint8_t *dst) {
	if (length <= SCAN_START + 2 || length > 65535 || src[length-2]!=255 || src[length-1]!=217) return 0;
	memset(s, 0, sizeof(*s));
	uint32_t lo = 0, hi = UINT32_MAX;
	size_t out = 2;
	dst[0] = length;
	dst[1] = length >> 8;
	for (size_t i=SCAN_START; i<length-2; i++) {
		unsigned x = src[i];
		for (int j=7; j>=0; j--) {
			unsigned bit = (x >> j) & 1;
			uint8_t *c = s->counts[scan_context(s)];
			uint32_t mid = lo + (hi-lo) / (c[0]+c[1]+2) * (c[0]+1);
			if (bit) lo = mid+1; else hi = mid;
			if (++c[bit]==255) { c[0] >>= 1; c[1] >>= 1; }
			while ((lo ^ hi) < 0x1000000) {
				if (out >= length-4) return 0;
				dst[out++] = lo >> 24;
				lo <<= 8;
				hi = (hi << 8) | 255;
			}
			if (!scan_step(s, src, bit)) return 0;
		}
		if (x == 255 && (++i >= length-2 || src[i])) return 0;
	}
	for (int j=24; j>=0; j-=8) dst[out++] = lo >> j;
	return out;
}

#endif
