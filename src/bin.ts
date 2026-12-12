import { main } from './cli.js';
import { EXIT_INTERNAL, EXIT_USAGE } from './types.js';

// A reader that stops early (`sayswho --all | head`) closes the pipe. That is its choice, not a crash.
let outputFailed = false;
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE' || outputFailed) return;
  outputFailed = true;
  // A full disk or a quota behind `> file` is the user's to fix, like a failed `--out`: say so, same exit code.
  process.exitCode = EXIT_USAGE;
  process.stderr.write(`sayswho: cannot write the report to stdout: ${error.message}\n`);
});
process.stderr.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE' || outputFailed) return;
  outputFailed = true;
  process.exitCode = EXIT_INTERNAL;
});

function fail(message: string): never {
  process.stderr.write(`sayswho: ${message}\n`);
  process.exit(EXIT_INTERNAL);
}

process.on('uncaughtException', (error) => fail(`internal error: ${error.message}`));

function currentDirectory(): string {
  try {
    return process.cwd();
  } catch {
    return fail('the current directory no longer exists; change to an existing directory and run again');
  }
}

const exitCode = await main(process.argv.slice(2), {
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
  env: process.env,
  cwd: currentDirectory(),
  isTTY: process.stdout.isTTY === true,
  stderrIsTTY: process.stderr.isTTY === true,
  columns: process.stdout.columns ?? 80,
  now: () => new Date(),
});
if (!outputFailed) process.exitCode = exitCode;
