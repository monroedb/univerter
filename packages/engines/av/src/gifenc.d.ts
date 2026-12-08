// Minimal types for gifenc 1.0.3 (MIT), which ships none. Only what this package uses.
declare module 'gifenc' {
	export type Palette = number[][];
	export interface GifStream {
		reset(): void;
		bytesView(): Uint8Array;
	}
	export interface GifEncoderInstance {
		readonly stream: GifStream;
		writeFrame(
			index: Uint8Array,
			width: number,
			height: number,
			opts?: { palette?: Palette; delay?: number; repeat?: number; transparent?: boolean; transparentIndex?: number; dispose?: number }
		): void;
		finish(): void;
		bytes(): Uint8Array;
		bytesView(): Uint8Array;
		reset(): void;
	}
	export function GIFEncoder(opts?: { initialCapacity?: number; auto?: boolean }): GifEncoderInstance;
	export function quantize(
		rgba: Uint8Array | Uint8ClampedArray,
		maxColors: number,
		opts?: { format?: 'rgb565' | 'rgb444' | 'rgba4444'; oneBitAlpha?: boolean | number; clearAlpha?: boolean }
	): Palette;
	export function applyPalette(rgba: Uint8Array | Uint8ClampedArray, palette: Palette, format?: 'rgb565' | 'rgb444' | 'rgba4444'): Uint8Array;
}
