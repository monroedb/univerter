import { describe, expect, it } from 'vitest';
import { BlobSink } from './blob-sink.ts';

const bytes = (...n: number[]) => new Uint8Array(n);
const read = async (sink: BlobSink) => [...new Uint8Array(await sink.toBlob('x/y').arrayBuffer())];

describe('BlobSink', () => {
	it('appends sequential writes', async () => {
		const s = new BlobSink();
		s.write({ data: bytes(1, 2, 3), position: 0 });
		s.write({ data: bytes(4, 5), position: 3 });
		expect(s.byteLength).toBe(5);
		expect(await read(s)).toEqual([1, 2, 3, 4, 5]);
	});

	it('patches earlier bytes (MP4 mdat size, Matroska segment size)', async () => {
		const s = new BlobSink();
		s.write({ data: bytes(0, 0, 0, 0, 9, 9), position: 0 });
		s.write({ data: bytes(7, 7, 7, 7), position: 6 });
		s.write({ data: bytes(1, 2), position: 2 }); // inside the first part
		s.write({ data: bytes(5, 6), position: 5 }); // straddles both parts
		expect(await read(s)).toEqual([0, 0, 1, 2, 9, 5, 6, 7, 7, 7]);
	});

	it('handles a patch that extends past the end, and gaps', async () => {
		const s = new BlobSink();
		s.write({ data: bytes(1, 1, 1), position: 0 });
		s.write({ data: bytes(2, 2, 2), position: 2 });
		expect(await read(s)).toEqual([1, 1, 2, 2, 2]);
		const g = new BlobSink();
		g.write({ data: bytes(3), position: 2 });
		expect(await read(g)).toEqual([0, 0, 3]);
	});

	it('copies data so the muxer can reuse its buffer', async () => {
		const s = new BlobSink();
		const buf = bytes(1, 2, 3);
		s.write({ data: buf, position: 0 });
		buf.fill(0);
		expect(await read(s)).toEqual([1, 2, 3]);
	});

	it('works as a WritableStream', async () => {
		const s = new BlobSink();
		const w = s.writable().getWriter();
		await w.write({ type: 'write', data: bytes(1, 2), position: 0 });
		await w.write({ type: 'write', data: bytes(3), position: 2 });
		await w.close();
		const blob = s.toBlob('audio/mpeg');
		expect(blob.type).toBe('audio/mpeg');
		expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([1, 2, 3]);
	});
});
