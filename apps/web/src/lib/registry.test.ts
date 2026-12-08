import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '@univerter/core';
import { registry } from './registry';

describe('app registry', () => {
	it('registers the whole MVP catalogue without clashes', () => {
		const ids = registry.all().map((s) => s.id);
		for (const id of ['pdf-to-md', 'pdf-to-txt', 'docx-to-md', 'html-to-md', 'md-to-html', 'md-to-pdf', 'pdf-to-png', 'pdf-to-jpg',
			'image-to-jpg', 'image-to-png', 'image-to-webp', 'image-to-avif', 'svg-to-png', 'gif-to-png',
			'audio-to-mp3', 'audio-to-wav', 'audio-to-ogg', 'audio-to-flac', 'audio-to-m4a',
			'video-to-mp4', 'video-to-webm', 'video-to-gif', 'video-to-mp3', 'data-to-json', 'data-to-csv', 'data-to-yaml', 'data-to-xml']) {
			expect(ids).toContain(id);
		}
		for (const c of CATEGORIES) expect(registry.byCategory(c.id).length).toBeGreaterThan(0);
	});
	it('has the routes the brief names', () => {
		for (const slug of ['pdf-to-markdown', 'heic-to-jpg', 'mov-to-mp4', 'mp4-to-gif', 'mp4-to-mp3', 'csv-to-json', 'xlsx-to-csv', 'svg-to-png', 'gif-to-png'])
			expect(registry.route(slug), slug).toBeDefined();
		expect(registry.routes().length).toBeGreaterThan(60);
	});
	it('keeps engines lazy: loaders are functions, never eager imports', () => {
		for (const s of registry.all()) expect(s.engine.toString()).toMatch(/import\(|dynamic_import/);
	});
});
