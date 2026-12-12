import type { CliIo } from './types.js';
/** Runs the CLI and returns the exit code. Never calls process.exit and never writes outside `io` and `--out`. */
export declare function main(argv: string[], io: CliIo): Promise<number>;
