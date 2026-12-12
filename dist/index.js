// src/types.ts
var CLAIM_KINDS = ["tests", "build", "lint", "typecheck"];
var VERDICTS = ["PROVEN", "STALE", "CONTRADICTED", "UNPROVEN"];
var UNPROVEN_REASONS = [
  "no-matching-run",
  "run-denied",
  "run-in-background",
  "run-did-not-complete",
  "output-redirected",
  "output-truncated",
  "status-masked",
  "ambiguous-exit",
  "no-tests-ran"
];
var RUNNER_IDS = [
  "vitest",
  "jest",
  "node-test",
  "pytest",
  "unittest",
  "go-test",
  "cargo-test",
  "bun-test",
  "tsc",
  "mypy",
  "pyright",
  "eslint",
  "ruff",
  "biome",
  "go-lint",
  "cargo-build",
  "go-build",
  "vite-build",
  "script",
  "make"
];
var EXIT_OK = 0;
var EXIT_FAIL_ON = 1;
var EXIT_USAGE = 2;
var EXIT_INTERNAL = 3;

// src/errors.ts
var SayswhoError = class extends Error {
  code;
  hint;
  constructor(code, message, hint) {
    super(message);
    this.name = "SayswhoError";
    this.code = code;
    this.hint = hint;
  }
};

// src/version.ts
var VERSION = "0.1.0";
var OBSERVED_CLAUDE_CODE_VERSIONS = { from: "2.1.314", to: "2.1.341" };

// src/adapters/claude-code.ts
function readClaudeSession(path, options = {}) {
  void path;
  void options;
  throw new Error("not implemented");
}

// src/adapters/discover.ts
function encodeProjectFolder(cwd) {
  return cwd.replace(/[^A-Za-z0-9]/g, "-");
}
function claudeProjectsDir(env, override) {
  void env;
  void override;
  throw new Error("not implemented");
}
function discoverSessions(query) {
  void query;
  throw new Error("not implemented");
}

// src/adapters/generic.ts
function readGenericSession(path) {
  void path;
  throw new Error("not implemented");
}

// src/claims/extract.ts
function extractClaims(text) {
  void text;
  throw new Error("not implemented");
}

// src/evidence/command.ts
function analyzeCommand(command) {
  void command;
  throw new Error("not implemented");
}
function isRunnerCommand(command) {
  void command;
  throw new Error("not implemented");
}

// src/evidence/edits.ts
function isRelevantEdit(path) {
  void path;
  throw new Error("not implemented");
}

// src/evidence/outcome.ts
function assessRun(run) {
  void run;
  throw new Error("not implemented");
}

// src/evidence/registry.ts
var RUNNERS = [];

// src/verdict.ts
function judgeSession(session) {
  void session;
  throw new Error("not implemented");
}

// src/aggregate.ts
function aggregate(reports, unreadable = []) {
  void reports;
  void unreadable;
  throw new Error("not implemented");
}

// src/pipeline.ts
function analyzeFile(path, harness) {
  void path;
  void harness;
  throw new Error("not implemented");
}

// src/redact.ts
function redactDocument(document) {
  void document;
  throw new Error("not implemented");
}

// src/report/terminal.ts
function renderTerminal(document, options) {
  void document;
  void options;
  throw new Error("not implemented");
}

// src/report/json.ts
function renderJson(document) {
  void document;
  throw new Error("not implemented");
}

// src/report/markdown.ts
function renderMarkdown(document) {
  void document;
  throw new Error("not implemented");
}

// src/report/html.ts
function renderHtml(document) {
  void document;
  throw new Error("not implemented");
}

// src/cli.ts
function main(argv, io) {
  void argv;
  void io;
  throw new Error("not implemented");
}
export {
  CLAIM_KINDS,
  EXIT_FAIL_ON,
  EXIT_INTERNAL,
  EXIT_OK,
  EXIT_USAGE,
  OBSERVED_CLAUDE_CODE_VERSIONS,
  RUNNERS,
  RUNNER_IDS,
  SayswhoError,
  UNPROVEN_REASONS,
  VERDICTS,
  VERSION,
  aggregate,
  analyzeCommand,
  analyzeFile,
  assessRun,
  claudeProjectsDir,
  discoverSessions,
  encodeProjectFolder,
  extractClaims,
  isRelevantEdit,
  isRunnerCommand,
  judgeSession,
  main,
  readClaudeSession,
  readGenericSession,
  redactDocument,
  renderHtml,
  renderJson,
  renderMarkdown,
  renderTerminal
};
