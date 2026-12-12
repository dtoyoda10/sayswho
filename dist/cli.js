#!/usr/bin/env node

// src/cli.ts
function main(argv, io) {
  void argv;
  void io;
  throw new Error("not implemented");
}

// src/types.ts
var EXIT_INTERNAL = 3;

// src/bin.ts
var outputFailed = false;
var onStreamError = (error) => {
  if (error.code === "EPIPE" || outputFailed) return;
  outputFailed = true;
  process.exitCode = EXIT_INTERNAL;
};
process.stdout.on("error", onStreamError);
process.stderr.on("error", onStreamError);
function fail(message) {
  process.stderr.write(`sayswho: ${message}
`);
  process.exit(EXIT_INTERNAL);
}
process.on("uncaughtException", (error) => fail(`internal error: ${error.message}`));
function currentDirectory() {
  try {
    return process.cwd();
  } catch {
    return fail("the current directory no longer exists; change to an existing directory and run again");
  }
}
var exitCode = await main(process.argv.slice(2), {
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
  env: process.env,
  cwd: currentDirectory(),
  isTTY: process.stdout.isTTY === true,
  stderrIsTTY: process.stderr.isTTY === true,
  columns: process.stdout.columns ?? 80,
  now: () => /* @__PURE__ */ new Date()
});
if (!outputFailed) process.exitCode = exitCode;
