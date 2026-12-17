/**
 * The short answer under each tool page's heading: what the pair does, what comes out (with its real limits), and
 * that nothing is uploaded. Two or three sentences that make sense on their own, also used as the page's structured
 * data description. Keep every claim true for the converter's options and the browser support matrix
 * (docs/browser-support.md); when a converter changes, change its sentence here.
 */
import { FORMATS, type RouteEntry } from '@univerter/core';

const AUDIO: Record<string, string> = {
	mp3: 'MP3 plays on almost every device; you choose the bitrate, sample rate and channels.',
	wav: 'WAV is uncompressed audio for editing (16-bit, 24-bit or 32-bit float), so files are much larger than the original.',
	ogg: 'The OGG file uses the Opus codec: small files that still sound good, at the bitrate you choose.',
	flac: "FLAC is lossless and smaller than WAV, though converting from a lossy format can't bring back detail that was already lost.",
	m4a: 'M4A files use AAC audio, which plays well on iPhone, Mac and most other devices.'
};

const IMAGE: Record<string, string> = {
	jpg: 'JPG has no transparency, so transparent areas become white or black; you choose the quality and an optional maximum size.',
	png: 'PNG is lossless and keeps transparency; you can set a maximum size.',
	webp: 'WebP files are usually much smaller than PNG or JPG and keep transparency; choose the quality, or lossless.',
	avif: 'AVIF usually gives the smallest files, but encoding takes longer, and AVIF files are always saved without metadata.'
};

const DATA: Record<string, string> = {
	json: 'With a header row, each row becomes a JSON object keyed by the column names; choose 2 spaces, 4 spaces, tabs or minified.',
	csv: 'Choose a comma, semicolon or tab delimiter; an Excel workbook with several sheets can give one CSV per sheet.',
	yaml: 'The YAML keeps the same structure as the source, in a form that is easy to read and edit.',
	xml: 'You choose the names of the root and item elements.'
};

function detail(route: RouteEntry): string {
	const { converterId: id, from, to } = route;
	if (id === 'pdf-to-md')
		return 'You get Markdown with headings, lists, tables and formulas, and pages that are pictures of text can be read with optional OCR (a one-time download of about 7 MB). Password-protected PDFs are not supported.';
	if (id === 'pdf-to-txt')
		return 'You get plain text in reading order, without headers, footers or page numbers, and scanned pages can be read with optional OCR. Password-protected PDFs are not supported.';
	if (id === 'pdf-to-png' || id === 'pdf-to-jpg')
		return `Every page, or a page range you choose, becomes its own ${FORMATS[to].label} at 72, 150 or 300 dpi.`;
	if (id === 'docx-to-md') return 'Headings, lists, tables and links are kept, and pictures can be saved into an images folder next to the Markdown.';
	if (id === 'html-to-md') return 'Headings, lists and links are kept, and tables too in GitHub-flavoured Markdown, the default.';
	if (id === 'md-to-html') return 'You get one clean HTML page from your Markdown.';
	if (id === 'md-to-pdf') return 'You get a print-ready PDF in A4 or US Letter, set in a serif or sans-serif typeface.';
	if (id === 'pptx-to-md')
		return 'Slide titles, bullet levels, tables, equations and speaker notes come through, and slides that are pictures of text can be read with optional OCR. Old .ppt files need to be saved as .pptx first.';
	if (id === 'pptx-to-txt') return 'You get the plain text of every slide in reading order, with speaker notes. Old .ppt files need to be saved as .pptx first.';
	if (id === 'svg-to-png') return 'The vector image is rendered at the scale or exact width you choose, on a transparent or white background.';
	if (id === 'gif-to-png') return 'Every frame of the GIF is saved as its own PNG, or just the first frame if that is all you need.';
	if (id === 'video-to-gif') return 'Pick a stretch of up to 60 seconds, 2 to 30 frames per second and up to 1280 pixels wide. GIFs grow quickly, so short clips work best.';
	if (id === 'video-to-mp3') return 'Only the soundtrack is kept, saved as an MP3 at the bitrate you choose.';
	if (id === 'video-to-mp4')
		return from === 'mov'
			? "The MP4 uses H.264 video and AAC audio, so it plays almost everywhere. iPhone videos recorded in HEVC need a browser that can decode HEVC, such as Safari (Firefox can't)."
			: 'The MP4 uses H.264 video and AAC audio, so it plays almost everywhere; you choose the resolution and quality.';
	if (id === 'video-to-webm') return 'The WebM uses VP9 or VP8 video with Opus audio, the open formats of the web; you choose the resolution and quality.';
	if (id.startsWith('audio-to-')) return AUDIO[to]!;
	if (id === 'image-to-jpg' && from === 'heic')
		return 'You choose the quality and an optional maximum size, and location and camera details (EXIF) are removed unless you turn that off.';
	if (id.startsWith('image-to-')) return IMAGE[to]!;
	if (id.startsWith('data-to-')) return DATA[to]!;
	return '';
}

/** The closing sentence; the page links "free Mac app" to /download/. */
export const SUMMARY_FOLDER = 'Drop a whole folder to convert many files at once, or use the';
export const SUMMARY_MAC = 'free Mac app';

/** Everything but the closing sentence. */
export function routeSummaryBody(route: RouteEntry): string {
	const from = route.from === 'heic' ? 'HEIC photos from an iPhone' : FORMATS[route.from].label;
	const to = route.to === 'txt' ? 'plain text' : FORMATS[route.to].label;
	const first = `Univerter converts ${from} to ${to} for free in your browser, and nothing is uploaded: your files never leave your device.`;
	return [first, detail(route)].filter(Boolean).join(' ');
}

/** "Univerter converts HEIC photos from an iPhone to JPG for free in your browser, …" (3–4 sentences). */
export const routeSummary = (route: RouteEntry): string => `${routeSummaryBody(route)} ${SUMMARY_FOLDER} ${SUMMARY_MAC}.`;
