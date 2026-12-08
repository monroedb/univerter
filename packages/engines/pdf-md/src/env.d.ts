// Vite asset URL imports (`?url`), used to load pdf.js's worker from our own origin.
declare module '*?url' {
	const url: string;
	export default url;
}
