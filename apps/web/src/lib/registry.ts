/**
 * The app's converter registry: every ConverterSpec from every engine package (docs/DECISIONS.md D2/D3).
 * Shared file. It is imported by the UI (routes, search, menus) and by the engine
 * worker. Specs are light; engines stay behind dynamic imports and never enter the app shell.
 */
import { Registry } from '@univerter/core';
import { specs as pdfMd } from '@univerter/engine-pdf-md/specs';
import { specs as docs } from '@univerter/engine-docs/specs';
import { specs as image } from '@univerter/engine-image/specs';
import { specs as av } from '@univerter/engine-av/specs';
import { specs as data } from '@univerter/engine-data/specs';
import { specs as pptx } from '@univerter/engine-pptx/specs';
import { devSpecs } from './dev/dev-converters';

// The dev-only test converter is compiled out of production builds (import.meta.env.DEV is false there).
export const registry = new Registry([...pdfMd, ...docs, ...image, ...av, ...data, ...pptx, ...(import.meta.env.DEV ? devSpecs : [])]);
