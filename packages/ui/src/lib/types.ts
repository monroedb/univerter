import type { Component } from 'svelte';

/** Any lucide icon component (`import Lock from '@lucide/svelte/icons/lock'`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type IconComponent = Component<any>;

export interface Option {
	value: string;
	label: string;
	disabled?: boolean;
}

/** A file handed out by DropZone / DropOverlay. `relativePath` is "" for loose files, "folder/sub/name.ext" for folder drops. */
export interface PickedFile {
	file: File;
	relativePath: string;
}
