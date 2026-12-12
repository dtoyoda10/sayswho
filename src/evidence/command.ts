import type {
  ClaimKind,
  CommandAnalysis,
  MaskReason,
  OutputFilter,
  RunnerId,
  RunnerInvocation,
} from '../types.js';
import { posix } from 'node:path';
import { kindsForName, runnerKinds } from './registry.js';

type Operator = '&&' | '||' | ';' | '&' | '|' | ')' | '';

interface Redirect {
  /** True for `>`, `>>`, `1>`, `&>`: the ones that take stdout away from the log. */
  stdout: boolean;
  target: string;
}

interface SimpleCommand {
  words: string[];
  redirects: Redirect[];
  text: string;
  /** The operator that follows the command. */
  op: Operator;
}

/** A `( … )` or `{ …; }` group: what follows it applies to every command inside. */
interface Group {
  start: number;
  end: number;
  redirects: Redirect[];
  op: Operator;
}

interface Parsed {
  commands: SimpleCommand[];
  groups: Group[];
}

const HEREDOC = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/;

function stripHeredocs(command: string): string {
  const kept: string[] = [];
  let delimiter: string | null = null;
  for (const line of command.split('\n')) {
    if (delimiter !== null) {
      if (line.trim() === delimiter) delimiter = null;
      continue;
    }
    const match = line.includes('<<<') ? null : HEREDOC.exec(line);
    if (match) {
      delimiter = match[2] ?? null;
      kept.push(line.replace(HEREDOC, ' '));
    } else {
      kept.push(line);
    }
  }
  return kept.join('\n');
}

/** Index just past the `)` that closes the `(` at `open`, honouring quotes and nesting. */
function skipParens(text: string, open: number): number {
  let depth = 0;
  let i = open;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === "'") {
      const close = text.indexOf("'", i + 1);
      i = close === -1 ? text.length : close + 1;
      continue;
    }
    if (ch === '"') {
      i = skipDoubleQuote(text, i);
      continue;
    }
    if (ch === '(') depth++;
    if (ch === ')') {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return text.length;
}

/** Index just past the closing `"` of the double-quoted string that starts at `open`. */
function skipDoubleQuote(text: string, open: number): number {
  let i = open + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '$' && text[i + 1] === '(') {
      i = skipParens(text, i + 1);
      continue;
    }
    if (ch === '"') return i + 1;
    i++;
  }
  return text.length;
}

const WORD_END = new Set([' ', '\t', '\n', '|', '&', ';', '(', ')', '<', '>']);

/** Reads one shell word at `start`: quotes are removed, substitutions are kept verbatim as opaque text. */
function readWord(text: string, start: number): { value: string; end: number } {
  let value = '';
  let i = start;
  while (i < text.length) {
    const ch = text[i] as string;
    if (ch === '\\') {
      value += text[i + 1] ?? '';
      i += 2;
    } else if (ch === "'") {
      const close = text.indexOf("'", i + 1);
      const end = close === -1 ? text.length : close;
      value += text.slice(i + 1, end);
      i = end + 1;
    } else if (ch === '"') {
      const end = skipDoubleQuote(text, i);
      value += text.slice(i + 1, Math.max(i + 1, end - 1));
      i = end;
    } else if (ch === '`') {
      const close = text.indexOf('`', i + 1);
      const end = close === -1 ? text.length : close + 1;
      value += text.slice(i, end);
      i = end;
    } else if (ch === '$' && text[i + 1] === '(') {
      const end = skipParens(text, i + 1);
      value += text.slice(i, end);
      i = end;
    } else if (ch === '$' && text[i + 1] === '{') {
      const close = text.indexOf('}', i);
      const end = close === -1 ? text.length : close + 1;
      value += text.slice(i, end);
      i = end;
    } else if (WORD_END.has(ch)) {
      break;
    } else {
      value += ch;
      i++;
    }
  }
  return { value, end: Math.min(i, text.length) };
}

const REDIRECT = /(\d*)(&>>?|>>|>\||>&|>|<<<|<<|<&|<)/y;

function parse(command: string): Parsed {
  const text = stripHeredocs(command).replace(/\\\r?\n/g, '');
  const commands: SimpleCommand[] = [];
  const groups: Group[] = [];
  const openGroups: number[] = [];
  let closing: Group | null = null;
  let words: string[] = [];
  let redirects: Redirect[] = [];
  let segmentStart = 0;
  let i = 0;

  const flushGroup = (op: Operator): void => {
    if (closing === null) return;
    closing.redirects = redirects;
    closing.op = op;
    groups.push(closing);
    closing = null;
    redirects = [];
  };

  const endCommand = (op: Operator, at: number, next: number): void => {
    if (closing !== null && words.length === 0) {
      // `( … ) 2>&1 | tail`: the redirects and the operator belong to the group that just closed.
      flushGroup(op);
    } else if (words.length > 0 || redirects.length > 0) {
      commands.push({ words, redirects, text: text.slice(segmentStart, at).trim(), op });
    }
    words = [];
    redirects = [];
    segmentStart = next;
  };

  const closeGroup = (at: number, next: number): void => {
    endCommand(')', at, next);
    const start = openGroups.pop();
    if (start !== undefined && commands.length > start) {
      closing = { start, end: commands.length - 1, redirects: [], op: '' };
    }
  };

  while (i < text.length) {
    const ch = text[i] as string;
    const next = text[i + 1];
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
    } else if (ch === '\n') {
      endCommand(';', i, i + 1);
      i++;
    } else if (ch === '#' && (i === 0 || WORD_END.has(text[i - 1] as string))) {
      const eol = text.indexOf('\n', i);
      const end = eol === -1 ? text.length : eol;
      endCommand(';', i, end);
      i = end;
    } else if (ch === ';') {
      endCommand(';', i, i + 1);
      i++;
    } else if (ch === '&' && next === '&') {
      endCommand('&&', i, i + 2);
      i += 2;
    } else if (ch === '|' && next === '|') {
      endCommand('||', i, i + 2);
      i += 2;
    } else if (ch === '|') {
      const width = next === '&' ? 2 : 1;
      endCommand('|', i, i + width);
      i += width;
    } else if (ch === '&' && next !== '>') {
      endCommand('&', i, i + 1);
      i++;
    } else if (ch === '(') {
      endCommand(';', i, i + 1);
      openGroups.push(commands.length);
      i++;
    } else if (ch === ')') {
      closeGroup(i, i + 1);
      i++;
    } else {
      REDIRECT.lastIndex = i;
      const redirect = REDIRECT.exec(text);
      if (redirect) {
        const [whole, fd = '', operator = ''] = redirect;
        let at = i + whole.length;
        if ((operator === '<' || operator === '>') && text[at] === '(') {
          // Process substitution: an opaque word, not a redirection.
          const end = skipParens(text, at);
          words.push(text.slice(i, end));
          i = end;
          continue;
        }
        while (text[at] === ' ' || text[at] === '\t') at++;
        const target = readWord(text, at);
        const toDescriptor = operator === '>&' && /^(\d+|-)$/.test(target.value);
        const stdout =
          operator.includes('>') && (operator.startsWith('&') || fd === '' || fd === '1') && !toDescriptor;
        if (operator.includes('>')) {
          redirects.push({ stdout, target: toDescriptor ? `&${target.value}` : target.value });
        }
        i = Math.max(target.end, at);
        if (i === at && target.value === '' && i < text.length && !WORD_END.has(text[i] as string)) i++;
        continue;
      }
      const word = readWord(text, i);
      if (word.end === i) {
        i++;
        continue;
      }
      const raw = text.slice(i, word.end);
      if (raw === '{' && words.length === 0) {
        openGroups.push(commands.length);
        segmentStart = word.end;
      } else if (raw === '}' && words.length === 0) {
        closeGroup(i, word.end);
      } else {
        if (words.length === 0) flushGroup(';');
        words.push(word.value);
      }
      i = word.end;
    }
  }
  endCommand('', text.length, text.length);
  return { commands, groups };
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const SHELL_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!']);
/** Wrappers that are dropped together with their options; the listed options take a separate value word. */
const WRAPPERS: Record<string, readonly string[]> = {
  time: [],
  nice: ['-n'],
  command: [],
  exec: [],
  sudo: ['-u', '-g'],
  env: ['-u', '-C'],
  timeout: ['-k', '-s', '--signal', '--kill-after'],
  'xvfb-run': ['-s', '--server-args', '-n', '-e', '-f', '-w'],
  npx: ['-p', '--package'],
  bunx: ['-p', '--package'],
};
const SUBCOMMAND_WRAPPERS = new Map<string, ReadonlySet<string>>([
  ['pnpm', new Set(['exec', 'dlx'])],
  ['yarn', new Set(['exec', 'dlx'])],
  ['uv', new Set(['run'])],
  ['poetry', new Set(['run'])],
  ['pipenv', new Set(['run'])],
]);

function baseName(word: string): string {
  const slash = word.lastIndexOf('/');
  return slash === -1 ? word : word.slice(slash + 1);
}

function dropOptions(words: string[], from: number, valueOptions: readonly string[] = []): number {
  let i = from;
  while (i < words.length) {
    const word = words[i] as string;
    if (ASSIGNMENT.test(word)) i++;
    else if (valueOptions.includes(word)) i += 2;
    else if (word.startsWith('-') && word.length > 1) i++;
    else break;
  }
  return i;
}

/** Drops assignments and wrappers so the first word is the program that really runs. */
/** Where `-m` sits in `python -B -X dev -m unittest`: interpreter options may come before it. Null when there is none. */
function moduleFlagAt(words: readonly string[]): number | null {
  let at = 1;
  while (at < words.length) {
    const word = words[at] as string;
    if (word === '-m') return at;
    if (word === '-X' || word === '-W') at += 2;
    else if (/^-[BIEsSuOqbdv]+$/.test(word)) at += 1;
    else return null;
  }
  return null;
}

function normalise(input: string[]): string[] {
  let words = input;
  for (let pass = 0; pass < 12; pass++) {
    let i = 0;
    while (i < words.length && ASSIGNMENT.test(words[i] as string)) i++;
    words = words.slice(i);
    const first = words[0];
    if (first === undefined) return words;
    const program = baseName(first);
    const second = words[1];
    const valueOptions = Object.hasOwn(WRAPPERS, program) ? WRAPPERS[program] : undefined;
    if (SHELL_KEYWORDS.has(first)) {
      words = words.slice(1);
    } else if (valueOptions !== undefined) {
      // `timeout` also takes one positional word, the duration, before the command.
      words = words.slice(dropOptions(words, 1, valueOptions) + (program === 'timeout' ? 1 : 0));
    } else if (second !== undefined && SUBCOMMAND_WRAPPERS.get(program)?.has(second)) {
      words = words.slice(dropOptions(words, 2));
    } else if (/^(python[\d.]*|py)$/.test(program) && moduleFlagAt(words) !== null) {
      words = words.slice((moduleFlagAt(words) as number) + 1);
    } else {
      return [program, ...words.slice(1)];
    }
  }
  return words;
}

const PACKAGE_MANAGER_BUILTINS = new Set([
  'install',
  'i',
  'add',
  'remove',
  'ci',
  'exec',
  'dlx',
  'init',
  'link',
  'publish',
  'pack',
  'config',
  'cache',
  'ls',
  'list',
  'outdated',
  'update',
  'upgrade',
  'version',
  'why',
  'audit',
  'start',
  'dev',
  'create',
  'login',
  'whoami',
  'prune',
  'rebuild',
  'store',
  'import',
  'patch',
  'set',
  'get',
  'global',
  'workspace',
  'workspaces',
  'up',
]);
const PACKAGE_MANAGER_VALUE_OPTIONS = new Set(['--prefix', '-C', '--dir', '--cwd', '--filter', '-F', '-w', '--workspace']);
/** Options that make any of these programs print something and exit without checking anything. */
const NON_CHECKS = new Set(['--version', '-V', '--help', '-h']);
const TSC_NON_CHECKS = new Set(['-v', '--init', '--showConfig']);
const PYTEST_NON_CHECKS = new Set(['--collect-only', '--co', '--fixtures', '--markers', '--setup-plan']);
const JEST_NON_CHECKS = new Set(['--listTests', '--showConfig']);
const ESLINT_NON_CHECKS = new Set(['-v', '--print-config', '--init', '--env-info']);
const RUFF_NON_CHECKS = new Set(['--show-settings', '--show-files']);
/** Node options that take their value as the next word, so that word is not the script. */
const NODE_VALUE_OPTIONS = new Set([
  '-r',
  '--require',
  '--import',
  '--loader',
  '--experimental-loader',
  '-C',
  '--conditions',
  '--env-file',
  '--test-reporter',
  '--test-reporter-destination',
  '--test-name-pattern',
  '--test-skip-pattern',
  '--test-concurrency',
  '--test-shard',
  '--test-timeout',
]);

/** `--test` is node's own option only before the script: `node gen.js --test` passes it to the script. */
function isNodeTestRun(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const word = args[i] as string;
    if (word === '--test') return true;
    if (NODE_VALUE_OPTIONS.has(word)) i++;
    else if (!word.startsWith('-')) return false;
  }
  return false;
}

interface Match {
  runner: RunnerId;
  kinds: ClaimKind[];
  kindsFromOutput: boolean;
}

function fixed(runner: RunnerId): Match {
  return { runner, kinds: [...runnerKinds(runner)], kindsFromOutput: false };
}

function skipManagerOptions(args: string[], from: number): number {
  let i = from;
  while (i < args.length) {
    const word = args[i] as string;
    if (PACKAGE_MANAGER_VALUE_OPTIONS.has(word)) i += 2;
    else if (word.startsWith('-')) i++;
    else break;
  }
  return i;
}

function scriptName(program: string, args: string[]): string | null {
  const at = skipManagerOptions(args, 0);
  const sub = args[at];
  if (sub === undefined) return null;
  if (sub === 'run' || sub === 'run-script') {
    if (sub === 'run-script' && program !== 'npm') return null;
    return args[skipManagerOptions(args, at + 1)] ?? null;
  }
  if (sub === 'test' || (program === 'npm' && sub === 't')) return 'test';
  if (program === 'pnpm' || program === 'yarn') return PACKAGE_MANAGER_BUILTINS.has(sub) ? null : sub;
  return null;
}

function makeTargets(args: string[]): string[] {
  const targets: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i] as string;
    if (word === '-C' || word === '-f' || word === '--directory' || word === '--file') i++;
    else if (word === '-j' && /^\d+$/.test(args[i + 1] ?? '')) i++;
    else if (!word.startsWith('-') && !ASSIGNMENT.test(word)) targets.push(word);
  }
  return targets;
}

function matchRunner(words: string[]): Match | null {
  const [program, ...args] = words;
  if (program === undefined) return null;
  const sub = args[0] === undefined || !args[0].startsWith('+') ? args[0] : args[1];
  const has = (options: ReadonlySet<string>): boolean => args.some((arg) => options.has(arg));
  if (has(NON_CHECKS)) return null;
  switch (program) {
    case 'vitest':
      return sub === 'bench' || sub === 'init' || sub === 'list' ? null : fixed('vitest');
    case 'jest':
      return has(JEST_NON_CHECKS) ? null : fixed('jest');
    case 'node':
      return isNodeTestRun(args) ? fixed('node-test') : null;
    case 'pytest':
    case 'py.test':
      return has(PYTEST_NON_CHECKS) ? null : fixed('pytest');
    case 'unittest':
      return fixed('unittest');
    case 'go':
      // `-c` only compiles the test binary and `-list` only names the tests.
      if (sub === 'test') return args.some((arg) => arg === '-c' || /^--?list(=|$)/.test(arg)) ? null : fixed('go-test');
      if (sub === 'vet') return fixed('go-lint');
      return sub === 'build' ? fixed('go-build') : null;
    case 'golangci-lint':
      return sub === 'run' ? fixed('go-lint') : null;
    case 'cargo':
      if (sub === 'nextest' && !args.includes('run')) return null;
      if (sub === 'test' || sub === 'nextest') return args.includes('--no-run') ? null : fixed('cargo-test');
      return sub === 'build' || sub === 'check' ? fixed('cargo-build') : null;
    case 'tsc':
    case 'vue-tsc': {
      if (has(TSC_NON_CHECKS)) return null;
      const kinds: ClaimKind[] = args.includes('--noEmit') ? ['typecheck'] : ['typecheck', 'build'];
      return { runner: 'tsc', kinds, kindsFromOutput: false };
    }
    case 'mypy':
      return fixed('mypy');
    case 'pyright':
    case 'basedpyright':
      return fixed('pyright');
    case 'eslint':
      return has(ESLINT_NON_CHECKS) ? null : fixed('eslint');
    case 'ruff':
      if (has(RUFF_NON_CHECKS)) return null;
      return sub === 'check' || sub === '.' || (sub === 'format' && args.includes('--check')) ? fixed('ruff') : null;
    case 'biome':
      return sub === 'check' || sub === 'lint' || sub === 'ci' ? fixed('biome') : null;
    case 'vite':
      return sub === 'build' ? fixed('vite-build') : null;
    case 'bun':
      if (sub === 'test') return fixed('bun-test');
      return scriptMatch(program, args);
    case 'npm':
    case 'pnpm':
    case 'yarn':
      return scriptMatch(program, args);
    case 'make':
    case 'gmake':
      return makeMatch(args);
    default:
      return null;
  }
}

function scriptMatch(program: string, args: string[]): Match | null {
  const name = scriptName(program, args);
  const named = name === null ? null : kindsForName(name);
  return named === null ? null : { runner: 'script', kinds: named.kinds, kindsFromOutput: named.fromOutput };
}

function makeMatch(args: string[]): Match | null {
  const targets = makeTargets(args);
  if (targets.length === 0) return { runner: 'make', kinds: ['build'], kindsFromOutput: false };
  const kinds = new Set<ClaimKind>();
  let fromOutput = false;
  for (const target of targets) {
    const named = kindsForName(target);
    named?.kinds.forEach((kind) => kinds.add(kind));
    fromOutput ||= named?.fromOutput === true;
  }
  if (kinds.size > 0) return { runner: 'make', kinds: [...kinds], kindsFromOutput: false };
  return fromOutput ? { runner: 'make', kinds: [], kindsFromOutput: true } : null;
}

const FILTER_PROGRAMS = new Map<string, OutputFilter>([
  ['tail', 'tail'],
  ['head', 'head'],
  ['grep', 'grep'],
  ['egrep', 'grep'],
  ['fgrep', 'grep'],
  ['rg', 'grep'],
]);

function isFile(redirect: Redirect): boolean {
  return redirect.stdout && !redirect.target.startsWith('&');
}

interface Shape {
  masks: MaskReason[];
  filters: OutputFilter[];
  outputRedirected: boolean;
  /** Lines the filters let through at most (`tail -5`: 5); null when a filter may drop lines anywhere. */
  lineLimit: number | null;
}

export type ShapedInvocation = RunnerInvocation &
  Pick<Shape, 'lineLimit'> & {
    /**
     * How many times the command can run this same invocation (`npm test || npm test`: 2; inside a retry loop:
     * Infinity); 1 when it runs once. Different directories or loop items are different suites, not attempts.
     */
    attempts: number;
    /** The invocation names a file, a path or a name filter: it runs part of the suite. */
    narrowed: boolean;
    /** What the command prints about this invocation's own exit status (`; echo $?`, `&& echo OK || echo FAIL`). */
    exitMarker: ExitMarker | null;
  };

export type ExitMarker = (
  | { type: 'status'; /** Regex source for the printed line; group 1 is the status. */ line: string; bare: boolean }
  | { type: 'words'; pass: string; fail: string }
) & {
  /** False when the status also covers commands chained before the runner (`cd app && npm test; echo $?`). */
  sole: boolean;
};

export interface ShapedAnalysis extends CommandAnalysis {
  invocations: ShapedInvocation[];
}

/** N of `tail -N`, `tail -n N`, `head -N`, `head -n N` and `--lines=N`; 10 when no count is given; null when unreadable. */
function lineCount(args: readonly string[]): number | null {
  let limit = 10;
  for (let i = 0; i < args.length; i++) {
    const word = args[i] as string;
    const value = /^-(\d+)$/.exec(word)?.[1] ?? /^(?:-n|--lines=)(\d+)$/.exec(word)?.[1];
    if (value !== undefined) limit = Number(value);
    else if ((word === '-n' || word === '--lines') && /^\d+$/.test(args[i + 1] ?? '')) limit = Number(args[++i]);
    else return null;
  }
  return limit;
}

/** Follows the operators after command `index` (and after every group that contains it). */
function shapeOf(parsed: Parsed, index: number, pipefail: boolean): Shape {
  const { commands, groups } = parsed;
  const masks = new Set<MaskReason>();
  const filters: OutputFilter[] = [];
  let lineLimit: number | null = Infinity;
  let outputRedirected = (commands[index]?.redirects ?? []).some(isFile);

  // `;` masks a status only when another command follows inside the same group.
  const follow = (op: Operator, next: number, limit: number): void => {
    let after = op;
    let at = next;
    if (op === '|') {
      if (!pipefail) masks.add('pipe');
      let last = commands[at];
      while (last !== undefined) {
        const [program = '', ...args] = normalise(last.words);
        const filter = FILTER_PROGRAMS.get(baseName(program)) ?? 'other';
        filters.push(filter);
        const limit = filter === 'tail' || filter === 'head' ? lineCount(args) : null;
        lineLimit = limit === null || lineLimit === null ? null : Math.min(lineLimit, limit);
        at++;
        if (last.op !== '|') break;
        last = commands[at];
      }
      if (last === undefined) return;
      if (last.redirects.some(isFile)) outputRedirected = true;
      after = last.op;
    }
    // A failing command skips the rest of its `&&` chain, so the operator that ends the chain decides what
    // hides its status: `lint && build; echo done` exits 0 whether or not lint passed.
    while (after === '&&') {
      const skipped = groups
        .filter((group) => group.start === at && !(group.start <= index && group.end >= index))
        .reduce<Group | undefined>((widest, group) => (widest === undefined || group.end > widest.end ? group : widest), undefined);
      if (skipped !== undefined) {
        after = skipped.op;
        at = skipped.end + 1;
        continue;
      }
      while (commands[at]?.op === '|') at++;
      const last = commands[at];
      if (last === undefined || at > limit) return;
      after = last.op;
      at++;
    }
    if (after === '||') masks.add('or-fallback');
    else if (after === '&') masks.add('background');
    else if (after === ';' && at <= limit) masks.add('semicolon');
  };

  const enclosing = groups.filter((group) => group.start <= index && group.end >= index);
  const innermostEnd = Math.min(commands.length - 1, ...enclosing.map((group) => group.end));
  follow(commands[index]?.op ?? '', index + 1, innermostEnd);
  for (const group of enclosing) {
    if (group.redirects.some(isFile)) outputRedirected = true;
    follow(group.op, group.end + 1, commands.length - 1);
  }
  return { masks: [...masks], filters, outputRedirected, lineLimit: filters.length > 0 ? lineLimit : null };
}

function isInPlaceOption(program: string, word: string): boolean {
  if (program === 'sed') return /^-[A-Za-z]*i/.test(word) || word.startsWith('--in-place');
  return /^-(?![MIe])[A-Za-z0-9]*i/.test(word);
}

/** Files rewritten by `sed -i` / `perl -i`: the operands after the script. */
function inPlaceTargets(program: string, args: string[]): string[] {
  if (!args.some((word) => isInPlaceOption(program, word))) return [];
  const operands: string[] = [];
  let scriptGiven = false;
  for (let i = 0; i < args.length; i++) {
    const word = args[i] as string;
    if (word === '--') continue;
    if (word === '--expression' || word === '--file' || /^-[A-Za-z0-9]*[ef]$/.test(word)) {
      scriptGiven = true;
      i++;
    } else if (word.startsWith('--expression=')) {
      scriptGiven = true;
    } else if (word !== '' && !word.startsWith('-')) {
      operands.push(word);
    }
  }
  return scriptGiven ? operands : operands.slice(1);
}

/** The working directory itself: what a command changed when its text does not name the files. */
const WORKING_TREE = '.';
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree']);
const GIT_TREE_COMMANDS = new Set(['merge', 'rebase', 'cherry-pick', 'revert', 'pull', 'mv']);
const GIT_STASH_READ_ONLY = new Set(['list', 'show', 'drop', 'clear', 'create', 'store']);
const GIT_APPLY_READ_ONLY = new Set(['--check', '--stat', '--numstat', '--summary', '--cached']);
const GIT_NEW_BRANCH = new Set(['-b', '-B', '-c', '-C', '--create', '--orphan']);
/** Deleting these never changes what a check sees: they are rebuilt or reinstalled, not edited. */
const GENERATED_NAMES = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'target', '__pycache__', '.cache']);
const PACKAGE_CHANGES = new Set(['install', 'i', 'add', 'remove', 'rm', 'uninstall']);

function operands(args: readonly string[]): string[] {
  return args.filter((word) => word !== '' && !word.startsWith('-'));
}

/** What a git command changes in the working tree; nothing for commands that only read it or touch the index. */
function gitWrites(args: readonly string[]): string[] {
  let at = 0;
  while (at < args.length && (args[at] as string).startsWith('-')) at += GIT_VALUE_OPTIONS.has(args[at] as string) ? 2 : 1;
  const sub = args[at] ?? '';
  const rest = args.slice(at + 1);
  const has = (options: ReadonlySet<string>): boolean => rest.some((word) => options.has(word));
  switch (sub) {
    case 'stash':
      return GIT_STASH_READ_ONLY.has(rest[0] ?? '') ? [] : [WORKING_TREE];
    case 'apply':
      return has(GIT_APPLY_READ_ONLY) ? [] : [WORKING_TREE];
    case 'reset':
      return rest.includes('--hard') ? [WORKING_TREE] : [];
    case 'clean':
      return rest.includes('--dry-run') || rest.some((word) => /^-[a-zA-Z]*n/.test(word)) ? [] : [WORKING_TREE];
    case 'rm':
      return rest.includes('--cached') ? [] : operands(rest);
    case 'restore':
      return rest.some((word) => word === '--staged' || word === '-S') &&
        !rest.some((word) => word === '--worktree' || word === '-W')
        ? []
        : [WORKING_TREE];
    case 'checkout':
    case 'switch':
      // Creating a branch keeps every file as it is.
      return has(GIT_NEW_BRANCH) ? [] : [WORKING_TREE];
    default:
      return GIT_TREE_COMMANDS.has(sub) ? [WORKING_TREE] : [];
  }
}

/**
 * What `git`, `mv`, `rm`, `cp`, a fixing linter, a formatter or a package install changes. The harness reports
 * none of these as edits, yet each can change what the next check would see.
 */
function treeWrites(program: string, args: readonly string[]): string[] {
  const named = operands(args);
  const namedOrTree = named.length > 0 ? named : [WORKING_TREE];
  switch (program) {
    case 'git':
      return gitWrites(args);
    case 'mv':
      return named;
    case 'rm':
      return named.filter((path) => !GENERATED_NAMES.has(baseName(path.replace(/\/+$/, ''))));
    case 'cp':
      return named.slice(-1);
    case 'prettier':
      return args.includes('--write') || args.includes('-w') ? namedOrTree : [];
    case 'eslint':
      return args.includes('--fix') ? namedOrTree : [];
    case 'ruff':
      if (args[0] === 'format') return args.includes('--check') || args.includes('--diff') ? [] : [WORKING_TREE];
      return args.includes('--fix') || args.includes('--unsafe-fixes') ? [WORKING_TREE] : [];
    case 'npm':
    case 'pnpm':
    case 'yarn':
    case 'bun': {
      const at = skipManagerOptions([...args], 0);
      return PACKAGE_CHANGES.has(args[at] ?? '') && operands(args.slice(at + 1)).length > 0 ? ['package.json'] : [];
    }
    default:
      return [];
  }
}

function writesOf(command: SimpleCommand): string[] {
  const words = normalise(command.words);
  const program = words[0] ?? '';
  const args = words.slice(1);
  const paths: string[] = [];
  if (program === 'sed' || program === 'perl') paths.push(...inPlaceTargets(program, args));
  if (program === 'tee') paths.push(...args.filter((word) => !word.startsWith('-') && !word.startsWith('>(')));
  paths.push(...treeWrites(program, args));
  return paths;
}

function redirectTargets(redirects: Redirect[]): string[] {
  return redirects.filter((r) => isFile(r) && r.target !== '' && r.target !== '/dev/null').map((r) => r.target);
}

/**
 * A target that starts with a shell expansion (`$OUT/report.json`, `$(mktemp)`) names a place the log does not
 * give. Counting it as an edit inside the project would turn passing runs STALE on scratch-file writes.
 */
function isResolvable(path: string): boolean {
  return !path.startsWith('$');
}

const DIRECTORY_CHANGES = new Set(['cd', 'pushd', 'popd']);
const LOOP_WORDS = new Set(['for', 'while', 'until']);

function changesDirectory(command: SimpleCommand): boolean {
  return DIRECTORY_CHANGES.has(normalise(command.words)[0] ?? '');
}

/** True when command `index` sits in a loop that repeats it unchanged: no loop item, no directory change. */
function inRetryLoop(commands: readonly SimpleCommand[], index: number): boolean {
  let start = -1;
  for (let i = index; i >= 0; i--) {
    if (i < index && commands[i]?.words[0] === 'done') return false;
    if (LOOP_WORDS.has(commands[i]?.words[0] ?? '')) {
      start = i;
      break;
    }
  }
  if (start === -1) return false;
  const header = commands[start] as SimpleCommand;
  let end = commands.findIndex((command, i) => i > index && command.words[0] === 'done');
  if (end === -1) end = commands.length;
  const body = commands.slice(start, end);
  if (body.some(changesDirectory)) return false;
  if (header.words[0] === 'for') {
    const variable = header.words[1] ?? '';
    if (!/^[A-Za-z_]\w*$/.test(variable)) return false;
    const used = new RegExp(`\\$\\{?${variable}\\b`);
    return !body.slice(1).some((command) => used.test(command.text));
  }
  // `while read pkg; do …` walks a list; `while ! npm test; do …` and `until npm test; do …` repeat one command.
  return !body.some((command) => normalise(command.words)[0] === 'read') && !body.some((command) => /\$\{?[A-Za-z_]/.test(command.text));
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function echoText(command: SimpleCommand | undefined): string | null {
  if (command === undefined || command.words[0] !== 'echo' || command.redirects.length > 0) return null;
  return command.words.slice(1).filter((word) => !/^-[neE]+$/.test(word)).join(' ');
}

/**
 * The marker a command prints for the runner at `index`. Strict about whose status it is: `$?` only straight
 * after the runner itself (not after a pipe, where it is the filter's), `${PIPESTATUS[0]}` only straight after
 * a pipeline the runner heads.
 */
function exitMarkerOf(commands: readonly SimpleCommand[], index: number): ExitMarker | null {
  const self = commands[index];
  const before = commands[index - 1];
  if (self === undefined || before?.op === '|' || before?.op === '||') return null;
  const sole = before === undefined || before.op === ';' || before.op === '';
  let end = index;
  while (commands[end]?.op === '|') end++;
  const piped = end > index;
  const after = commands[end];
  if (after === undefined) return null;
  if (after.op === ';') {
    const text = echoText(commands[end + 1]);
    if (text === null) return null;
    const variable = piped ? '${PIPESTATUS[0]}' : '$?';
    const parts = text.split(variable);
    if (parts.length !== 2 || /[$`]/.test(parts.join(''))) return null;
    const [head = '', tail = ''] = parts;
    return { type: 'status', line: `^${escapeRegex(head.trim() === '' ? '' : head)}(\\d+)${escapeRegex(tail)}$`, bare: text.trim() === variable, sole };
  }
  if (after.op === '&&' && !piped) {
    const pass = echoText(commands[end + 1]);
    const fail = echoText(commands[end + 2]);
    if (commands[end + 1]?.op !== '||' || pass === null || fail === null) return null;
    const clean = (text: string): boolean => text.trim() !== '' && !/[$`]/.test(text);
    if (!clean(pass) || !clean(fail) || pass.trim() === fail.trim()) return null;
    return { type: 'words', pass: pass.trim(), fail: fail.trim(), sole };
  }
  return null;
}

const NAME_FILTERS = new Set(['-k', '-t', '-m', '--testNamePattern', '--grep', '-run', '--run', '--test-name-pattern', '--filter']);
const NOT_A_PATH = new Set(['run', 'test', 'watch', 'nextest', '.', './...', '--']);

/** A path, a file or a name filter among the arguments: the run covers part of the suite. Test runners only. */
function isNarrowed(match: Match, words: readonly string[]): boolean {
  if (!match.kinds.includes('tests') && !match.kindsFromOutput) return false;
  let args = words.slice(1);
  if (match.runner === 'script' || match.runner === 'make') {
    const separator = args.indexOf('--');
    if (separator === -1) return false;
    args = args.slice(separator + 1);
  }
  if (match.runner === 'node-test') return false;
  for (let i = 0; i < args.length; i++) {
    const word = args[i] as string;
    if (NAME_FILTERS.has(word) || /^(?:-k|-t|--testNamePattern|--grep|-run|--filter)=?\S/.test(word)) return true;
    if (word.startsWith('-')) {
      // An option's value (`--reporter dot`, `-c pytest.ini`) is not a path.
      if (!word.includes('=') && /^--?[A-Za-z][\w-]*$/.test(word) && /^(?:--reporter|--config|-c|--project|--root|--maxWorkers|-n|-p|-o|--tb|--cov|--timeout|-j|--color|--count|-count|-timeout|--pool)$/.test(word)) i++;
      continue;
    }
    if (ASSIGNMENT.test(word) || NOT_A_PATH.has(word)) continue;
    return true;
  }
  return false;
}

/** The directory after `cd <target>`: a literal path is followed; a variable, `~`, `-`, `pushd` or `popd` is unknown. */
function nextDirectory(current: string | null, words: readonly string[]): string | null {
  const target = words.slice(1).find((word) => word !== '--' && !/^-[LPe@]+$/.test(word));
  if (words[0] !== 'cd' || target === undefined || !/^[\w./@+-]+$/.test(target) || target === '-') return null;
  if (target.startsWith('/')) return posix.normalize(target);
  return current === null ? null : posix.join(current, target);
}

/** Splits a shell command line into segments and finds runner invocations, exit-status masks and file writes. */
export function analyzeCommand(command: string): ShapedAnalysis {
  const parsed = parse(String(command ?? ''));
  const invocations: ShapedInvocation[] = [];
  const found: { index: number; key: string }[] = [];
  const writes: string[] = [];
  /** Where relative paths land: '' is the command's starting directory, null a place the log does not give. */
  let directory: string | null = '';
  let pipefail = false;
  parsed.commands.forEach((simple, index) => {
    const words = normalise(simple.words);
    if (words[0] === 'set' && words.some((word) => word === 'pipefail')) pipefail = true;
    if (DIRECTORY_CHANGES.has(words[0] ?? '')) {
      directory = nextDirectory(directory, words);
    } else {
      for (const path of [...writesOf(simple), ...redirectTargets(simple.redirects)]) {
        // `$OUT/report.json` after a `cd` is still a place the log does not give: joining it to the directory would invent a project path.
        if (!isResolvable(path)) continue;
        if (path.startsWith('/') || path.startsWith('~') || directory === '') writes.push(path);
        else if (directory !== null) writes.push(posix.join(directory, path));
        // After `cd "$SCRATCH"` the log does not say where a relative path lands: not counted as an edit.
      }
    }
    const match = matchRunner(words);
    if (match === null) return;
    // Bare flags do not change which suite runs: `ruff check --fix src; ruff check src` checks the same files twice.
    const key = simple.words.filter((word) => !SHELL_KEYWORDS.has(word) && !/^--?[A-Za-z][\w-]*$/.test(word)).join('\0');
    found.push({ index, key });
    invocations.push({
      ...match,
      segment: simple.text,
      ...shapeOf(parsed, index, pipefail),
      attempts: inRetryLoop(parsed.commands, index) ? Infinity : 1,
      narrowed: isNarrowed(match, words),
      exitMarker: exitMarkerOf(parsed.commands, index),
    });
  });
  // The same invocation written twice with no directory change in between is a second attempt, not a second suite.
  found.forEach(({ key }, at) => {
    const same = found.filter((other) => other.key === key);
    if (same.length < 2) return;
    const from = Math.min(...same.map((other) => other.index));
    const to = Math.max(...same.map((other) => other.index));
    if (parsed.commands.slice(from, to + 1).some(changesDirectory)) return;
    const invocation = invocations[at];
    if (invocation !== undefined && invocation.attempts === 1) invocation.attempts = same.length;
  });
  for (const group of parsed.groups) writes.push(...redirectTargets(group.redirects));
  return { invocations, writes: [...new Set(writes)].filter(isResolvable) };
}

const RUNNER_HINT =
  /vitest|jest|node|pytest|py\.test|unittest|\bgo\b|cargo|\bbun\b|tsc|mypy|pyright|eslint|ruff|biome|golangci-lint|vite|npm|yarn|make/;

/** True when the command contains at least one runner invocation. Cheap: used to decide whether to keep output. */
export function isRunnerCommand(command: string): boolean {
  const text = String(command ?? '');
  return RUNNER_HINT.test(text) && analyzeCommand(text).invocations.length > 0;
}
