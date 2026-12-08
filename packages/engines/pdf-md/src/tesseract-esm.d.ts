// tesseract.js's browser ESM build (no bundled typings for this entry point); only `createWorker` is used.
// Referenced from engine.ts so consumers that type-check this package's sources (the app's svelte-check) see it too.
declare module 'tesseract.js/dist/tesseract.esm.min.js' {
	const T: import('./ocr.ts').TesseractLib;
	export default T;
}
