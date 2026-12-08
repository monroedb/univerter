import { expect, it } from 'vitest';

it('runs in a real browser with the APIs engines need', async () => {
	expect(typeof OffscreenCanvas).toBe('function');
	expect(typeof createImageBitmap).toBe('function');
	expect(typeof VideoEncoder).toBe('function');
	expect(typeof Worker).toBe('function');
	const fx = await fetch(new URL('../../../../fixtures/pdf/public/two-columns.pdf', import.meta.url));
	expect(fx.ok).toBe(true);
});
