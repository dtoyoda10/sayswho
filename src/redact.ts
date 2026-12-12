import type { OutputDocument } from './types.js';

/** A copy that is safe to share: paths hashed, command arguments and claim text dropped, titles removed. */
export function redactDocument(document: OutputDocument): OutputDocument {
  void document;
  throw new Error('not implemented');
}
