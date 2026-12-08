/**
 * Modules the PowerPoint engine (`@univerter/engine-pptx`, D23) reuses so its Markdown follows the same conventions
 * as PDF → Markdown: the block model and Markdown / text writer, credit lines (D20), language-aware spacing (D17), the
 * Symbol / Wingdings map, the equation rebuilder, the picture-of-text classifier and OCR (D15), and the PNG encoder.
 *
 * Re-exports only: nothing here changes how a PDF is converted. None of these modules imports pdf.js at runtime.
 */
export { render, inlineLines, tidySpacing, collapseSpaces, type RenderInput, type InlineOpts } from './markdown.ts';
export { blockText, figureId, type Block, type TextBlock } from './blocks.ts';
export { finishLine, buildLines, markSpaces, lineText, type Line, type Span } from './lines.ts';
export type { Table } from './tables.ts';
export { placeCredits, isCredit } from './credits.ts';
export { paragraphFrench, documentFrench, declaredFrench, langVotes, voteOf } from './lang.ts';
export { mapItemText, normalizeChars, unifyQuotes, BULLET } from './text.ts';
export { SYMBOL_TO_UNICODE, WINGDINGS_BULLETS, WINGDINGS_OTHER, isSymbolFontName } from './symbol-font-map.ts';
export { fontInfoFromName } from './extract.ts';
export { analyzePages, fillFigures, renderAnalysis, type Analysis } from './pipeline.ts';
export { textLikeness, isPictureOfText, tableVerdict, toGray, type PictureTextRegion, type TextStats } from './picture-text.ts';
export { dropNoise, encodePgm, looksLikeText, ocrItems, rereadScripts, tesseractEngine, type OcrEngine, type OcrFactory, type OcrMode, type OcrResult, type TesseractLib } from './ocr.ts';
export { pixelGridClean, readTable } from './ocr-table.ts';
export { buildLexicon, cleanOcrResult, type Correction } from './ocr-clean.ts';
export { ocrSuggestion, type OcrSuggestion, type OcrReport } from './convert.ts';
export { browserOcr, DEFAULT_OCR_ASSETS, ocrMode, configurePdfEngine } from './engine.ts';
export { encodePng } from './png.ts';
export { OCR_LANGUAGES } from './specs.ts';
export type { Box, FontInfo, Glyph, PageData, RenderOptions, Rule, TextItem, OcrTable } from './types.ts';
