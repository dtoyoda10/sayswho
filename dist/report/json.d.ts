import type { OutputDocument } from '../types.js';
/** The document as JSON: fixed key order, 2-space indent, trailing newline, no generation timestamp. */
export declare function renderJson(document: OutputDocument): string;
