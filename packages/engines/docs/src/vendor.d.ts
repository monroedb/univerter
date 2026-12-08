// Minimal typings for libraries that ship none (or declare the wrong module name).
declare module '@mixmark-io/domino' {
	export function createDocument(html?: string, force?: boolean): Document;
	const domino: { createDocument: typeof createDocument };
	export default domino;
}

declare module '@joplin/turndown-plugin-gfm' {
	import type TurndownService from 'turndown';
	export const gfm: TurndownService.Plugin;
	export const tables: TurndownService.Plugin;
	export const strikethrough: TurndownService.Plugin;
	export const taskListItems: TurndownService.Plugin;
}

declare module 'pdfmake/build/pdfmake.js' {
	interface OutputDocument {
		getBuffer(): Promise<Uint8Array>;
	}
	interface PdfMake {
		fonts: Record<string, Record<string, string>>;
		sharedVirtualfs: { writeFileSync(name: string, data: Uint8Array): void; existsSync(name: string): boolean };
		progressCallback?: (fraction: number) => void;
		setUrlAccessPolicy(cb: (url: string) => boolean): void;
		setLocalAccessPolicy?(cb: (path: string) => boolean): void;
		createPdf(doc: object, options?: object): OutputDocument;
	}
	const pdfMake: PdfMake;
	export default pdfMake;
}
