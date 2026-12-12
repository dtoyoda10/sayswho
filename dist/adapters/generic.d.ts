import type { Session } from '../types.js';
/** Reads the documented generic JSON transcript (docs/generic-input.md). */
export declare function readGenericSession(path: string): Promise<Session>;
