import type { OutputDocument, RenderOptions } from '../types.js';

/** The ledger for each session in ledger mode, then the report card when one is present. Ends with a newline. */
export function renderTerminal(document: OutputDocument, options: RenderOptions): string {
  void document;
  void options;
  throw new Error('not implemented');
}
