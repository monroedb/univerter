/**
 * Expected composited pixels of fixtures/images/public/animated.gif (64×48, 6 frames; see make-fixtures.mjs).
 * Shared by the Node compositor test and the browser GIF tests.
 */
export type Rgba = readonly [number, number, number, number];

const GRAY: Rgba = [128, 128, 128, 255];
const CLEAR: Rgba = [0, 0, 0, 0];
const RED: Rgba = [255, 0, 0, 255];
const GREEN: Rgba = [0, 255, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];
const YELLOW: Rgba = [255, 255, 0, 255];
const MAGENTA: Rgba = [255, 0, 255, 255];

/** Probe points: [x, y, expected colour per frame 0..5]. */
export const GIF_PROBES: readonly (readonly [number, number, readonly Rgba[]])[] = [
	[60, 44, [GRAY, GRAY, GRAY, GRAY, GRAY, GRAY]], // background corner
	[7, 7, [GRAY, RED, RED, RED, RED, RED]], // red square, disposal 1 (kept)
	[23, 7, [GRAY, GRAY, GREEN, CLEAR, CLEAR, CLEAR]], // green, disposal 2 (cleared to transparent)
	[39, 7, [GRAY, GRAY, GRAY, BLUE, GRAY, GRAY]], // blue, disposal 3 (restored to previous)
	[10, 30, [GRAY, GRAY, GRAY, GRAY, YELLOW, YELLOW]], // yellow, opaque part
	[5, 25, [GRAY, GRAY, GRAY, GRAY, GRAY, GRAY]], // yellow square's transparent corner shows the gray below
	[23, 27, [GRAY, GRAY, GRAY, GRAY, GRAY, MAGENTA]]
];

export const GIF_FRAMES = 6;
export const GIF_SIZE = { width: 64, height: 48 } as const;
