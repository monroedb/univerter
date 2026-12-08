/**
 * The PowerPoint engine's own output in Node (same `convertPptx` code as the app's worker, `@napi-rs/canvas` to
 * decode pictures, tesseract.js for Node), as the reference the app's output must equal byte for byte.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './cases';

type Mode = { target: 'md' | 'txt'; ocr?: 'off' | 'ask' | 'always'; images?: boolean; notes?: boolean; flavor?: 'gfm' | 'commonmark' };

export async function pptxNode(fixturePath: string, mode: Mode): Promise<{ text: string; images: { path: string; bytes: Uint8Array }[] }> {
	const [{ convertPptx }, { nodeDecoder }, { nodeOcr }] = await Promise.all([
		import('../../../../packages/engines/pptx/src/convert.ts'),
		import('../../../../packages/engines/pptx/src/decode-node.ts'),
		import('../../../../packages/engines/pdf-md/src/ocr-node.ts')
	]);
	const bytes = new Uint8Array(readFileSync(join(ROOT, 'fixtures', fixturePath)));
	return convertPptx(bytes, { ocr: 'ask', ...mode, decodeImage: nodeDecoder, ocrEngine: nodeOcr });
}
