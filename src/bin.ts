import { main } from './cli.js';
import { EXIT_INTERNAL } from './types.js';

// A reader that stops early (`sayswho --all | head`) closes the pipe. That is its choice, not a crash.
let outputFailed = false;
const onStreamError = (error: NodeJS.ErrnoException): void => {
  if (error.code === 'EPIPE' || outputFailed) return;
  outputFailed = true;
  process.exitCode = EXIT_INTERNAL;
};
process.stdout.on('error', onStreamError);
process.stderr.on('error', onStreamError);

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
