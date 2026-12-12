import { existsSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { claudeProjectsDir, discoverSessions, encodeProjectFolder } from './adapters/discover.js';
import { aggregate, compareNewestFirst } from './aggregate.js';
import { demoSessionPaths } from './demo.js';
import { SayswhoError } from './errors.js';
import { analyzeFile } from './pipeline.js';
import { redactDocument } from './redact.js';
import { renderHtml } from './report/html.js';
import { renderJson } from './report/json.js';
import { renderMarkdown } from './report/markdown.js';
import { renderTerminal } from './report/terminal.js';
import { EXIT_FAIL_ON, EXIT_OK, EXIT_USAGE } from './types.js';
import type { CliIo, Harness, OutputDocument, OutputFormat, ReportCard, SessionFile, SessionReport, Verdict } from './types.js';
import { VERSION } from './version.js';

const HELP = `sayswho ${VERSION}: checks what the agent said about tests, build, lint and
typecheck against the session log

Usage
  sayswho [options]        ledger for the latest Claude Code session here
  sayswho --all [options]  report card across every project
  sayswho demo [options]   four bundled synthetic sessions, then the card

Scope
  --all                 every project folder (report card)
  --since <when>        sessions modified since <N>d, <N>h or YYYY-MM-DD
                        (report card)
  --session <file|id>   read one Claude Code session: a .jsonl file, or an
                        id (or its first characters) as the card lists it
  --input <file>        read a generic JSON transcript (docs/generic-input.md)
  --project <dir>       use <dir> instead of the current directory
  --claude-dir <dir>    Claude directory (default: $CLAUDE_CONFIG_DIR, else
                        ~/.claude)

Output
  --format <name>       terminal (default), json, markdown or html
  --json                same as --format json
  -o, --out <file>      write the report to <file> instead of stdout
  --redact              hash paths, drop command arguments, claim text, titles
  --no-color            disable colour
  --fail-on <verdicts>  exit 1 if any claim has one of these verdicts:
                        comma list of stale, contradicted, unproven
  -h, --help            show this help
  -V, --version         print the version

Verdicts (evidence status, read from the log)
  PROVEN        a passing run exists and no relevant edit followed it
  STALE         the last passing run predates a later edit
  CONTRADICTED  the last matching run failed
  UNPROVEN      no readable passing run; the reason is always given

Exit codes
  0  success              2  usage error or unreadable input
  1  --fail-on matched    3  internal error

Examples
  sayswho
  sayswho --all --since 30d --redact
  sayswho --session d4a1b2c3
  sayswho --format markdown >> pr-body.md
  sayswho --format html --out timeline.html
  sayswho --fail-on contradicted,stale
`;

const USAGE_HINT = 'Run "sayswho --help" for usage.';
const usage = (message: string, hint: string = USAGE_HINT): SayswhoError => new SayswhoError('usage', message, hint);

type ValueFlag = '--since' | '--session' | '--input' | '--project' | '--claude-dir' | '--format' | '--out' | '--fail-on';
type Switch = '--all' | '--json' | '--redact' | '--no-color';

const VALUE_FLAGS: readonly ValueFlag[] = ['--since', '--session', '--input', '--project', '--claude-dir', '--format', '--out', '--fail-on'];
const SWITCHES: readonly Switch[] = ['--all', '--json', '--redact', '--no-color'];
const FORMATS: readonly OutputFormat[] = ['terminal', 'json', 'markdown', 'html'];
const FAIL_ON_VERDICTS: readonly Verdict[] = ['STALE', 'CONTRADICTED', 'UNPROVEN'];

interface ParsedArgs {
  demo: boolean;
  values: Map<ValueFlag, string>;
  switches: Set<Switch>;
}

/** A stray file path is the natural first attempt after the card says "Read one session": name the flag it needs. */
function strayArgumentHint(arg: string, cwd: string): string {
  if (/\.json$/i.test(arg)) return `To read a generic JSON transcript: sayswho --input ${arg}`;
  if (/\.jsonl$/i.test(arg) || existsSync(resolve(cwd, arg))) return `To read a session file: sayswho --session ${arg}`;
  return `The only command is "demo". ${USAGE_HINT}`;
}

function parseArgs(argv: string[], cwd: string): ParsedArgs | 'help' | 'version' {
  const parsed: ParsedArgs = { demo: false, values: new Map(), switches: new Set() };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    if (!arg.startsWith('-')) {
      if (arg === 'help' && argv.length === 1) return 'help';
      if (arg !== 'demo' || parsed.demo) throw usage(`unexpected argument "${arg}"`, strayArgumentHint(arg, cwd));
      parsed.demo = true;
      continue;
    }
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const written = equals === -1 ? arg : arg.slice(0, equals);
    const name = written === '-o' ? '--out' : written;
    const inline = equals === -1 ? undefined : arg.slice(equals + 1);

    if (name === '-h' || name === '--help') return 'help';
    if (name === '-V' || name === '--version') return 'version';
    const flagSwitch = SWITCHES.find((flag) => flag === name);
    if (flagSwitch !== undefined) {
      if (inline !== undefined) throw usage(`${name} takes no value`);
      parsed.switches.add(flagSwitch);
      continue;
    }
    const flag = VALUE_FLAGS.find((candidate) => candidate === name);
    if (flag === undefined) throw usage(`unknown option ${written}`);
    let value = inline;
    if (value === undefined) {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('-')) throw usage(`${written} needs a value`);
      value = next;
      index += 1;
    }
    if (value === '') throw usage(`${written} needs a value`);
    if (parsed.values.has(flag)) throw usage(`${flag} was given more than once`);
    parsed.values.set(flag, value);
  }
  return parsed;
}

type Scope =
  | { kind: 'demo' }
  | { kind: 'file'; path: string; harness: Harness; projectsDir: string }
  | { kind: 'latest'; projectsDir: string; projectDir: string }
  | { kind: 'card'; projectsDir: string; projectDir: string | null; sinceMs: number | null };

interface Options {
  scope: Scope;
  format: OutputFormat;
  /** `--out` as the user wrote it, for messages. */
  out: string | null;
  redact: boolean;
  failOn: Verdict[];
  color: boolean;
}

function parseSince(value: string, now: Date): number {
  const relative = /^(\d+)([dh])$/.exec(value);
  if (relative) {
    const instant = now.getTime() - Number(relative[1]) * (relative[2] === 'd' ? 86_400_000 : 3_600_000);
    if (!Number.isNaN(new Date(instant).getTime())) return instant;
  }
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (date) {
    const [year, month, day] = [Number(date[1]), Number(date[2]), Number(date[3])];
    const midnight = new Date(year, month - 1, day);
    // Date rolls 2026-02-31 over to March; a date that does not survive the round trip is not a date.
    if (midnight.getFullYear() === year && midnight.getMonth() === month - 1 && midnight.getDate() === day) return midnight.getTime();
  }
  throw usage(`invalid --since value "${value}"`, 'Use a number of days or hours (7d, 12h) or a date (2026-12-01).');
}

function parseFormat(value: string): OutputFormat {
  const format = FORMATS.find((candidate) => candidate === value.toLowerCase());
  if (format === undefined) throw usage(`invalid --format value "${value}"`, 'Choose terminal, json, markdown or html.');
  return format;
}

function parseFailOn(value: string): Verdict[] {
  const verdicts = value.split(',').map((item) => FAIL_ON_VERDICTS.find((verdict) => verdict === item.trim().toUpperCase()));
  if (verdicts.includes(undefined)) {
    throw usage(`invalid --fail-on value "${value}"`, 'Use a comma list of stale, contradicted, unproven.');
  }
  return verdicts.filter((verdict) => verdict !== undefined);
}

function useColor(args: ParsedArgs, format: OutputFormat, io: CliIo): boolean {
  if (args.switches.has('--no-color') || format !== 'terminal') return false;
  const force = io.env.FORCE_COLOR;
  if (force !== undefined && force !== '' && force !== '0') return true;
  return io.isTTY && !args.values.has('--out') && !io.env.NO_COLOR;
}

function resolveScope(args: ParsedArgs, io: CliIo): Scope {
  const given = (flags: readonly (ValueFlag | Switch)[]): (ValueFlag | Switch)[] =>
    flags.filter((flag) => args.values.has(flag as ValueFlag) || args.switches.has(flag as Switch));

  if (args.demo) {
    const [extra] = given(['--session', '--input', '--all', '--since', '--project', '--claude-dir']);
    if (extra !== undefined) throw usage(`demo does not take ${extra}`, '"sayswho demo" always reads the bundled synthetic sessions.');
    return { kind: 'demo' };
  }
  const [first, second] = given(['--session', '--input', '--all']);
  if (first !== undefined && second !== undefined) {
    throw usage(
      `${first} and ${second} cannot be used together`,
      'Pick one: --session reads one Claude Code log, --input one generic transcript, --all every project.',
    );
  }
  const since = args.values.get('--since');
  const session = args.values.get('--session');
  const input = args.values.get('--input');
  if (since !== undefined && (session !== undefined || input !== undefined)) {
    throw usage(
      `--since cannot be used with ${session !== undefined ? '--session' : '--input'}`,
      '--since filters the sessions sayswho discovers; --session and --input name one file.',
    );
  }
  const projectsDir = claudeProjectsDir(io.env, args.values.get('--claude-dir'));
  if (session !== undefined) return { kind: 'file', path: session, harness: 'claude-code', projectsDir };
  if (input !== undefined) return { kind: 'file', path: input, harness: 'generic', projectsDir };

  const projectDir = resolve(io.cwd, args.values.get('--project') ?? '.');
  if (args.switches.has('--all') || since !== undefined) {
    return {
      kind: 'card',
      projectsDir,
      projectDir: args.switches.has('--all') ? null : projectDir,
      sinceMs: since === undefined ? null : parseSince(since, io.now()),
    };
  }
  return { kind: 'latest', projectsDir, projectDir };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function resolveOptions(args: ParsedArgs, io: CliIo): Options {
  const scope = resolveScope(args, io);
  const named = args.values.get('--format');
  const format = named === undefined ? (args.switches.has('--json') ? 'json' : 'terminal') : parseFormat(named);
  if (args.switches.has('--json') && format !== 'json') {
    throw usage(`--json and --format ${format} ask for different formats`, 'Keep one of them.');
  }
  const out = args.values.get('--out') ?? null;
  if (out === null && format === 'html' && io.isTTY) {
    throw usage('HTML needs a destination: add --out report.html', 'Or redirect it: sayswho --format html > report.html');
  }
  if (out !== null) {
    // Checked before any session is read, so a typo does not cost a full scan.
    const parent = dirname(resolve(io.cwd, out));
    if (!isDirectory(parent)) {
      throw usage(`cannot write ${out}: the directory ${parent} does not exist`, 'Create it first; sayswho does not create directories.');
    }
  }
  const failOn = args.values.get('--fail-on');
  return {
    scope,
    format,
    out,
    redact: args.switches.has('--redact'),
    failOn: failOn === undefined ? [] : parseFailOn(failOn),
    color: useColor(args, format, io),
  };
}

const pad = (value: number): string => String(value).padStart(2, '0');

function formatInstant(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function hasNoRecords(report: SessionReport): boolean {
  const { session } = report;
  return session.startedAt === null && session.cwd === null && session.versions.length === 0 && report.prompts.length === 0;
}

const CANDIDATES_SHOWN = 10;

/**
 * `--session` takes a file, or a session id (or its first characters) as the report card prints it. A value
 * that names no file and could be an id is looked up across every project folder.
 */
async function resolveSessionPath(value: string, projectsDir: string, io: CliIo): Promise<string> {
  const path = resolve(io.cwd, value);
  if (existsSync(path) || !/^[\w-]+$/.test(value)) return path;
  let files: SessionFile[];
  try {
    files = await discoverSessions({ projectsDir, projectDir: null, sinceMs: null });
  } catch (error) {
    // Without a Claude directory the value can only have been meant as a file: report it as one.
    if (error instanceof SayswhoError) return path;
    throw error;
  }
  const matches = files.filter((file) => file.sessionId.startsWith(value));
  const [only] = matches;
  if (only !== undefined && matches.length === 1) return only.path;
  if (only === undefined) {
    throw new SayswhoError(
      'not-found',
      `no file and no session id starting with "${value}"`,
      `Looked in ${io.cwd} and ${projectsDir}. Pass a .jsonl path, or a session id from "sayswho --all".`,
    );
  }
  const shown = matches.slice(0, CANDIDATES_SHOWN).map((file) => `${file.sessionId}  ${file.path}`);
  if (matches.length > shown.length) shown.push(`and ${matches.length - shown.length} more`);
  throw new SayswhoError(
    'usage',
    `session id "${value}" matches ${matches.length} sessions`,
    ['Give more of the id, or the file:', ...shown].join('\n  '),
  );
}

function isZeroBytes(path: string): boolean {
  try {
    return statSync(path).size === 0;
  } catch {
    return false;
  }
}

/** Reads the file named by `--session` or `--input`, pointing at the other flag when the file is the other format. */
async function analyzeGivenFile(given: string, harness: Harness, projectsDir: string, io: CliIo): Promise<SessionReport> {
  const path = harness === 'claude-code' ? await resolveSessionPath(given, projectsDir, io) : resolve(io.cwd, given);
  const looksLikeSessionLog = /\.jsonl$/i.test(path);
  let report: SessionReport;
  try {
    report = await analyzeFile(path, harness);
  } catch (error) {
    if (error instanceof SayswhoError && harness === 'generic' && looksLikeSessionLog && !error.message.startsWith('cannot read ')) {
      throw new SayswhoError(error.code, error.message, `This looks like a Claude Code session log; pass it with --session ${given}`);
    }
    throw error;
  }
  // A session that was opened and closed with nothing typed is an empty file, and reads as a session with no
  // claims. Any other file without a single session record is some other tool's output.
  if (harness === 'claude-code' && hasNoRecords(report) && !(looksLikeSessionLog && isZeroBytes(path))) {
    throw new SayswhoError(
      'input',
      `cannot read ${given}: it holds no Claude Code session records`,
      looksLikeSessionLog
        ? 'A Claude Code log has user and assistant records with a sessionId; this file has none.'
        : `If it is a generic JSON transcript, pass it with --input ${given}`,
    );
  }
  return report;
}

interface Scan {
  reports: SessionReport[];
  unreadable: ReportCard['unreadable'];
}

/** Sequential on purpose: one transcript in memory at a time. */
async function scanSessions(files: SessionFile[], io: CliIo): Promise<Scan> {
  const scan: Scan = { reports: [], unreadable: [] };
  let lastProgress = Number.NEGATIVE_INFINITY;
  try {
    for (const [index, file] of files.entries()) {
      if (io.stderrIsTTY) {
        const time = io.now().getTime();
        if (time - lastProgress >= 100) {
          io.stderr(`\rscanning ${index + 1}/${files.length} sessions`);
          lastProgress = time;
        }
      }
      try {
        scan.reports.push(await analyzeFile(file.path, 'claude-code'));
      } catch (error) {
        if (!(error instanceof SayswhoError)) throw error;
        scan.unreadable.push({ path: file.path, message: error.message });
      }
    }
  } finally {
    if (io.stderrIsTTY) io.stderr('\r\x1b[K');
  }
  for (const { path, message } of scan.unreadable) io.stderr(`sayswho: skipped ${path}: ${message}\n`);
  return scan;
}

/** Claude Code files a session under the directory it was started in, so a subdirectory of the project has none. */
async function ancestorWithSessions(projectsDir: string, projectDir: string): Promise<string | null> {
  for (let dir = dirname(projectDir); dir !== dirname(dir); dir = dirname(dir)) {
    const found = await discoverSessions({ projectsDir, projectDir: dir, sinceMs: null }).catch(() => []);
    if (found.length > 0) return dir;
  }
  return null;
}

async function buildDocument(scope: Scope, io: CliIo): Promise<OutputDocument> {
  const document = (mode: OutputDocument['mode'], sessions: SessionReport[], card: ReportCard | null): OutputDocument => ({
    tool: 'sayswho',
    version: VERSION,
    schema: 1,
    mode,
    redacted: false,
    sessions,
    card,
  });

  switch (scope.kind) {
    case 'demo': {
      const reports: SessionReport[] = [];
      for (const path of demoSessionPaths()) reports.push(await analyzeFile(path, 'claude-code'));
      return document('ledger', reports, aggregate(reports));
    }
    case 'file':
      return document('ledger', [await analyzeGivenFile(scope.path, scope.harness, scope.projectsDir, io)], null);
    case 'latest': {
      const [latest] = await discoverSessions({ projectsDir: scope.projectsDir, projectDir: scope.projectDir, sinceMs: null });
      if (latest === undefined) {
        const looked = `Looked in ${join(scope.projectsDir, encodeProjectFolder(scope.projectDir))}.`;
        const ancestor = await ancestorWithSessions(scope.projectsDir, scope.projectDir);
        throw new SayswhoError(
          'not-found',
          `no Claude Code sessions found for ${scope.projectDir}`,
          ancestor === null
            ? `${looked} Try "sayswho --all" for every project on this machine, or "sayswho demo".`
            : `${looked} There are sessions for ${ancestor}: run "sayswho --project ${ancestor}".`,
        );
      }
      return document('ledger', [await analyzeFile(latest.path, 'claude-code')], null);
    }
    case 'card': {
      const files = await discoverSessions({ projectsDir: scope.projectsDir, projectDir: scope.projectDir, sinceMs: scope.sinceMs });
      if (files.length === 0) {
        const where = scope.projectDir === null ? scope.projectsDir : join(scope.projectsDir, encodeProjectFolder(scope.projectDir));
        const hint =
          scope.sinceMs === null
            ? `Looked in ${where}. Try "sayswho demo".`
            : `Looked in ${where} for sessions modified at or after ${formatInstant(scope.sinceMs)}. Try an earlier --since, or "sayswho demo".`;
        throw new SayswhoError('not-found', 'no sessions matched', hint);
      }
      const { reports, unreadable } = await scanSessions(files, io);
      const withClaims = reports
        .filter((report) => report.claims.length > 0)
        .sort((a, b) => compareNewestFirst(a.session, b.session));
      return document('card', withClaims, aggregate(reports, unreadable));
    }
  }
}

function render(document: OutputDocument, options: Options, io: CliIo): string {
  switch (options.format) {
    case 'terminal':
      return renderTerminal(document, { color: options.color, width: io.columns > 0 ? Math.floor(io.columns) : 80 });
    case 'json':
      return renderJson(document);
    case 'markdown':
      return renderMarkdown(document);
    case 'html':
      return renderHtml(document);
  }
}

function writeReport(text: string, out: string, io: CliIo): void {
  try {
    writeFileSync(resolve(io.cwd, out), text);
  } catch (error) {
    throw new SayswhoError('input', `cannot write ${out}: ${error instanceof Error ? error.message : String(error)}`);
  }
  io.stderr(`Wrote ${out}\n`);
}

async function run(argv: string[], io: CliIo): Promise<number> {
  const args = parseArgs(argv, io.cwd);
  if (args === 'help') {
    io.stdout(HELP);
    return EXIT_OK;
  }
  if (args === 'version') {
    io.stdout(`${VERSION}\n`);
    return EXIT_OK;
  }
  const options = resolveOptions(args, io);
  const document = await buildDocument(options.scope, io);
  const text = render(options.redact ? redactDocument(document) : document, options, io);
  if (options.out === null) io.stdout(text);
  else writeReport(text, options.out, io);

  const failed = document.sessions.some((report) => report.claims.some((claim) => options.failOn.includes(claim.verdict)));
  return failed ? EXIT_FAIL_ON : EXIT_OK;
}

/** Runs the CLI and returns the exit code. Never calls process.exit and never writes outside `io` and `--out`. */
export async function main(argv: string[], io: CliIo): Promise<number> {
  try {
    return await run(argv, io);
  } catch (error) {
    if (!(error instanceof SayswhoError)) throw error;
    io.stderr(`sayswho: ${error.message}\n`);
    if (error.hint !== undefined) io.stderr(`  ${error.hint}\n`);
    return EXIT_USAGE;
  }
}
