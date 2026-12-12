import type { CliIo } from './types.js';

/** Runs the CLI and returns the exit code. Never calls process.exit and never writes outside `io` and `--out`. */
export function main(argv: string[], io: CliIo): Promise<number> {
  void argv;
  void io;
  throw new Error('not implemented');
}
