import type { OutputDocument, RenderOptions } from '../types.js';
/** The ledger for each session in ledger mode, then the report card when one is present. Ends with a newline. */
export declare function renderTerminal(source: OutputDocument, options: RenderOptions): string;
