import type { OutputDocument } from './types.js';
/** A copy that is safe to share: paths hashed, command arguments and claim text dropped, titles removed. */
export declare function redactDocument(document: OutputDocument): OutputDocument;
