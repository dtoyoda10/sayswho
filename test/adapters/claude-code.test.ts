import { describe, expect, it } from 'vitest';
import { readClaudeSession } from '../../src/adapters/claude-code.js';
import { SayswhoError } from '../../src/errors.js';
import type { EditEvent, MessageEvent, RunEvent, SessionEvent } from '../../src/types.js';
import {
  CWD,
  assistant,
  attachment,
  human,
  scratchDir,
  text,
  thinking,
  toolResult,
  toolUse,
  writeLines,
} from './helpers.js';

const dir = scratchDir();
let fileCount = 0;

async function read(lines: Parameters<typeof writeLines>[2], keepOutput?: (command: string) => boolean) {
  const path = writeLines(dir, `session-${fileCount++}.jsonl`, lines);
  return readClaudeSession(path, keepOutput ? { keepOutput } : undefined);
}

function ofKind<K extends SessionEvent['kind']>(events: SessionEvent[], kind: K) {
  return events.filter((event): event is Extract<SessionEvent, { kind: K }> => event.kind === kind);
}

describe('message reassembly', () => {
  it('joins the one-block records of a closing message in block order', async () => {
    const session = await read([
      human('fix it'),
      assistant('msg_a', 'end_turn', thinking(), '09:00:01', { apiBlockIndex: 0 }),
      assistant('msg_a', 'end_turn', text('second paragraph'), '09:00:03', { apiBlockIndex: 2 }),
      assistant('msg_a', 'end_turn', text('first paragraph'), '09:00:02', { apiBlockIndex: 1 }),
    ]);
    const messages = ofKind(session.events, 'message');
    expect(messages).toEqual<MessageEvent[]>([
      {
        kind: 'message',
        seq: 1,
        timestamp: '2026-12-12T09:00:01.000Z',
        messageId: 'msg_a',
        text: 'first paragraph\n\nsecond paragraph',
      },
    ]);
  });

  it('groups by message id across interleaved records and falls back to arrival order', async () => {
    const session = await read([
      human('fix it'),
      assistant('msg_tools', 'tool_use', text('Running both checks.')),
      assistant('msg_tools', 'tool_use', toolUse('toolu_a', 'Bash', { command: 'npm test' })),
      toolResult('toolu_a', 'ok', { isError: false }),
      assistant('msg_tools', 'tool_use', toolUse('toolu_b', 'Bash', { command: 'npm run lint' })),
      assistant('msg_done', 'end_turn', text('one')),
      toolResult('toolu_b', 'ok', { isError: false }),
      assistant('msg_done', 'end_turn', text('two')),
    ]);
    expect(session.events.map((event) => `${event.seq}:${event.kind}`)).toEqual([
      '0:prompt',
      '3:run',
      '5:message',
      '6:run',
    ]);
    expect(ofKind(session.events, 'message')[0]?.text).toBe('one\n\ntwo');
  });

  it('emits only end_turn messages: narration, aborted streams and synthetic notices are dropped', async () => {
    const session = await read([
      human('go'),
      assistant('msg_narration', 'tool_use', text('All tests pass, moving on.')),
      assistant('msg_aborted', null, text('All tests pass')),
      assistant('5f0c7a52-0000-4000-8000-000000000000', 'end_turn', text('All tests pass.')),
      {
        ...assistant('msg_synthetic', 'stop_sequence', text('API Error: all tests pass.')),
        message: {
          model: '<synthetic>',
          id: 'msg_synthetic',
          role: 'assistant',
          content: [text('All tests pass.')],
          stop_reason: 'end_turn',
        },
      },
      assistant('msg_thinking_only', 'end_turn', thinking()),
    ]);
    expect(ofKind(session.events, 'message')).toEqual([]);
  });

  it('ignores api-request-blob copies and other bookkeeping records without parsing them', async () => {
    const closing = 'All 12 tests pass.';
    const session = await read([
      '{"type":"session-owner","accountUuid":"x","sessionId":"s"}',
      human('go'),
      assistant('msg_tool', 'tool_use', toolUse('toolu_a', 'Bash', { command: 'npm test' })),
      toolResult('toolu_a', 'Tests  12 passed (12)', { isError: false }),
      assistant('msg_done', 'end_turn', text(closing)),
      `{"type":"api-request-blob","hash":"ab","message":{"role":"assistant","content":[{"type":"text","text":"${closing}"}]},"sessionId":"s"}`,
      '{"type":"api-request-blob","hash":"cd","message":{"role":"assistant","content":[{"type":"tool_use","id":"toolu_a","name":"Bash","input":{"command":"npm test"}}]},"sessionId":"s"}',
      '{"type":"api-request-blob","hash":"ef","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_a","content":"x"}]},"sessionId":"s"}',
      '{"type":"api-request-blob","hash":"gh", this line is never parsed',
      '{"type":"last-prompt","lastPrompt":"go","sessionId":"s"}',
      '{"type":"ai-title","aiTitle":"First title","sessionId":"s"}',
      '{"type":"ai-title","aiTitle":"Run the tests","sessionId":"s"}',
    ]);
    expect(ofKind(session.events, 'message')).toHaveLength(1);
    expect(ofKind(session.events, 'run')).toHaveLength(1);
    expect(session.meta.title).toBe('Run the tests');
    expect(session.meta.skippedLines).toBe(0);
    expect(session.meta.lineCount).toBe(12);
  });

  it('never dispatches on the presence of a message key', async () => {
    const session = await read([
      human('go'),
      {
        hash: 'ab',
        type: 'api-request-blob',
        message: { role: 'assistant', id: 'msg_copy', content: [text('All tests pass.')], stop_reason: 'end_turn' },
      },
    ]);
    expect(ofKind(session.events, 'message')).toEqual([]);
  });

  it('ignores a record whose uuid was already seen', async () => {
    const closing = assistant('msg_done', 'end_turn', text('All tests pass.'));
    const session = await read([human('go'), closing, closing]);
    expect(ofKind(session.events, 'message')[0]?.text).toBe('All tests pass.');
  });
});

describe('damaged and unusual files', () => {
  it('skips invalid JSON and NUL lines and keeps counting line numbers', async () => {
    const session = await read([
      human('go'),
      '{"type":"user","message":{"role":"user","content":[{"type":"text","te',
      '\u0000\u0000\u0000\u0000',
      'not json at all',
      assistant('msg_done', 'end_turn', text('Lint is clean.')),
    ]);
    expect(session.meta.skippedLines).toBe(3);
    expect(session.meta.lineCount).toBe(5);
    expect(ofKind(session.events, 'message')[0]?.seq).toBe(4);
  });

  it('returns an empty session for a file without conversation records', async () => {
    const session = await read(['{"type":"session-owner","sessionId":"s"}']);
    expect(session.events).toEqual([]);
    expect(session.meta).toMatchObject({
      harness: 'claude-code',
      cwd: null,
      title: null,
      versions: [],
      startedAt: null,
      endedAt: null,
      lineCount: 1,
    });
    expect((await read([])).meta.lineCount).toBe(0);
  });

  it('collects cwd, versions and the first and last timestamps from conversation records', async () => {
    const session = await read([
      '{"type":"queue-operation","operation":"enqueue","timestamp":"2026-12-12T08:00:00.000Z"}',
      human('go', '09:00:00'),
      { ...assistant('msg_a', 'end_turn', text('Done.'), '09:07:00'), cwd: '/home/dev/other', version: '2.1.339' },
      { ...attachment({ type: 'date' }, '09:06:00'), version: '2.1.341' },
    ]);
    expect(session.meta).toMatchObject({
      id: 'e0000000-0000-4000-8000-000000000000',
      cwd: CWD,
      versions: ['2.1.341', '2.1.339'],
      startedAt: '2026-12-12T09:00:00.000Z',
      endedAt: '2026-12-12T09:06:00.000Z',
    });
  });

  it('rejects a missing file with a readable message', async () => {
    const failure = await readClaudeSession(`${dir}/nope.jsonl`).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SayswhoError);
    expect((failure as SayswhoError).code).toBe('input');
    expect((failure as SayswhoError).message).toBe(`cannot read ${dir}/nope.jsonl: no such file or directory`);
  });

  it('rejects a generic JSON transcript and names the other flag', async () => {
    const failure = await read(['{', '  "sayswho": 1,', '  "events": []', '}']).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SayswhoError);
    expect((failure as SayswhoError).message).toMatch(/is not a Claude Code session log/);
    expect((failure as SayswhoError).hint).toContain('--input');
    await expect(read(['{"sayswho":1,"session":{"id":"x"},"events":[]}'])).rejects.toThrow(
      /is not a Claude Code session log/,
    );
  });
});

describe('human prompts', () => {
  it('uses origin.kind and counts queued_command attachments typed mid-turn', async () => {
    const session = await read([
      human('first'),
      human('<task-notification>done</task-notification>', '09:00:01', { origin: { kind: 'task-notification' } }),
      human('peer message', '09:00:02', { origin: { kind: 'peer' } }),
      attachment({ type: 'queued_command', prompt: [text('also do this')], origin: { kind: 'human' }, humanTurn: true }),
      attachment({ type: 'queued_command', prompt: 'notification', origin: { kind: 'task-notification' } }),
      attachment({ type: 'queued_command', prompt: 'no origin' }),
    ]);
    expect(ofKind(session.events, 'prompt').map((event) => event.seq)).toEqual([0, 3]);
  });

  it('falls back to the field-free rule when origin is absent', async () => {
    const bare = (content: unknown, extra = {}) => human('', '09:00:00', { origin: undefined, message: { role: 'user', content }, ...extra });
    const session = await read([
      bare('plain string prompt'),
      bare([text('block prompt')]),
      bare('harness text', { isMeta: true }),
      bare('This session is being continued from a previous conversation. All tests pass.', { isCompactSummary: true }),
      bare('<task-notification>x</task-notification>'),
      bare('<system-reminder>x</system-reminder>'),
      bare('<local-command-stdout>x</local-command-stdout>'),
      bare('<command-name>/clear</command-name>'),
      bare([text('[Request interrupted by user]')]),
      bare('<bash-input>ls</bash-input>'),
      bare('leftover', { toolUseResult: 'Error: x' }),
    ]);
    expect(ofKind(session.events, 'prompt').map((event) => event.seq)).toEqual([0, 1]);
  });

  it('treats a compaction summary as neither a prompt nor a claim source', async () => {
    const session = await read([
      human('go'),
      human('This session is being continued from a previous conversation. All tests pass and lint is clean.', '09:10:00', {
        origin: undefined,
        isCompactSummary: true,
        isVisibleInTranscriptOnly: true,
      }),
      { type: 'system', subtype: 'compact_boundary', uuid: 'c0000000-0000-4000-8000-000000000000', timestamp: '2026-12-12T09:10:01.000Z' },
    ]);
    expect(session.events.map((event) => event.kind)).toEqual(['prompt']);
    expect(session.meta.endedAt).toBe('2026-12-12T09:10:01.000Z');
  });
});

describe('Bash results', () => {
  const bash = (id: string, command: string, extra = {}) =>
    assistant(`msg_${id}`, 'tool_use', toolUse(id, 'Bash', { command, ...extra }));

  it('records a run from the tool_result block alone', async () => {
    const session = await read([human('go'), bash('toolu_a', 'npm test'), toolResult('toolu_a', 'Tests  3 passed (3)', { isError: false })]);
    expect(ofKind(session.events, 'run')).toEqual<RunEvent[]>([
      {
        kind: 'run',
        seq: 2,
        timestamp: '2026-12-12T09:00:02.000Z',
        toolUseId: 'toolu_a',
        command: 'npm test',
        cwd: CWD,
        output: 'Tests  3 passed (3)',
        isError: false,
        exitCode: null,
        background: false,
        persisted: false,
        exitStatusRecorded: true,
        benignNonZero: false,
        harnessFailureFlag: null,
      },
    ]);
  });

  it('tells a failed command (Exit code N) from a denied one (never ran)', async () => {
    const session = await read([
      human('go'),
      bash('toolu_fail', 'npx vitest run'),
      toolResult('toolu_fail', 'Exit code 1\n Tests  1 failed | 2 passed (3)', {
        isError: true,
        toolUseResult: 'Error: Exit code 1\n Tests  1 failed | 2 passed (3)',
      }),
      bash('toolu_rejected', 'npm test'),
      toolResult('toolu_rejected', "The user doesn't want to proceed with this tool use.", {
        isError: true,
        toolUseResult: 'User rejected tool use',
        extra: { toolDenialKind: 'user-rejected' },
      }),
      bash('toolu_blocked', 'npm run lint'),
      toolResult('toolu_blocked', 'Permission for this command was denied by a built-in Claude Code safety check.', {
        isError: true,
      }),
      assistant('msg_edit', 'tool_use', toolUse('toolu_edit', 'Edit', { file_path: `${CWD}/src/a.ts` })),
      toolResult('toolu_edit', 'Permission for this action was denied.', {
        isError: true,
        extra: { toolDenialKind: 'automode-blocked' },
      }),
    ]);
    const runs = ofKind(session.events, 'run');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ command: 'npx vitest run', isError: true, exitCode: 1 });
    expect(ofKind(session.events, 'denied')).toEqual([
      { kind: 'denied', seq: 4, timestamp: '2026-12-12T09:00:02.000Z', toolName: 'Bash', command: 'npm test' },
      { kind: 'denied', seq: 6, timestamp: '2026-12-12T09:00:02.000Z', toolName: 'Bash', command: 'npm run lint' },
      { kind: 'denied', seq: 8, timestamp: '2026-12-12T09:00:02.000Z', toolName: 'Edit', command: null },
    ]);
    expect(ofKind(session.events, 'edit')).toEqual([]);
  });

  it.each([
    ['an object', { stdout: 'ok', returnCodeInterpretation: 'No matches found', hiddenRunFailure: 'tests' }, true, 'tests'],
    ['a string', 'Error: something', false, null],
    ['a list', [{ type: 'text', text: 'mcp' }], false, null],
    ['absent', undefined, false, null],
  ])('accepts toolUseResult as %s', async (_label, toolUseResult, benignNonZero, harnessFailureFlag) => {
    const session = await read([human('go'), bash('toolu_a', 'npm test'), toolResult('toolu_a', 'ok', { isError: false, toolUseResult })]);
    expect(ofKind(session.events, 'run')[0]).toMatchObject({ output: 'ok', benignNonZero, harnessFailureFlag });
  });

  it('flattens list content, and flags background and persisted output', async () => {
    const session = await read([
      human('go'),
      bash('toolu_list', 'npm test'),
      toolResult('toolu_list', [text('line one'), { type: 'image', source: {} }, text('line two')], { isError: false }),
      bash('toolu_bg', 'npm test', { run_in_background: true }),
      toolResult('toolu_bg', 'Command running in background with ID: abc123def.', { isError: false }),
      bash('toolu_moved', 'npm run build'),
      toolResult('toolu_moved', 'moved', { isError: false, toolUseResult: { backgroundTaskId: 'abc123def' } }),
      bash('toolu_big', 'npm run lint'),
      toolResult('toolu_big', '<persisted-output>\nOutput too large (48KB).', { isError: false }),
      bash('toolu_big2', 'npm run typecheck'),
      toolResult('toolu_big2', 'preview', { isError: false, toolUseResult: { persistedOutputPath: '/tmp/out.txt' } }),
    ]);
    const runs = ofKind(session.events, 'run');
    expect(runs.map((run) => [run.background, run.persisted])).toEqual([
      [false, false],
      [true, false],
      [true, false],
      [false, true],
      [false, true],
    ]);
    expect(runs[0]?.output).toBe('line one\nline two');
  });

  it('drops the output of commands the caller does not keep', async () => {
    const lines = [
      human('go'),
      bash('toolu_keep', 'npm test'),
      toolResult('toolu_keep', 'Tests  3 passed (3)', { isError: false }),
      bash('toolu_drop', 'cat big.log'),
      toolResult('toolu_drop', 'Exit code 2\ncat: big.log: No such file', { isError: true }),
    ];
    const session = await read(lines, (command) => command.startsWith('npm'));
    expect(ofKind(session.events, 'run').map((run) => [run.output, run.exitCode])).toEqual([
      ['Tests  3 passed (3)', null],
      ['', 2],
    ]);
  });

  it('ignores a result whose tool_use was never seen', async () => {
    const session = await read([human('go'), toolResult('toolu_orphan', 'ok', { isError: false })]);
    expect(session.events.map((event) => event.kind)).toEqual(['prompt']);
  });
});

describe('edits', () => {
  const edits = (events: SessionEvent[]) => ofKind(events, 'edit').map((event: EditEvent) => [event.seq, event.source, event.path]);

  it('records Edit, Write, MultiEdit and NotebookEdit when they succeed, and nothing when they fail', async () => {
    const call = (id: string, name: string, input: Record<string, unknown>) => assistant(`msg_${id}`, 'tool_use', toolUse(id, name, input));
    const session = await read([
      human('go'),
      call('toolu_edit', 'Edit', { file_path: `${CWD}/src/a.ts` }),
      toolResult('toolu_edit', 'The file has been updated successfully.'),
      call('toolu_write', 'Write', { file_path: `${CWD}/src/b.ts` }),
      toolResult('toolu_write', 'File created successfully.'),
      call('toolu_multi', 'MultiEdit', { file_path: 'src/c.ts' }),
      toolResult('toolu_multi', 'ok'),
      call('toolu_nb', 'NotebookEdit', { notebook_path: `${CWD}/notes.ipynb` }),
      toolResult('toolu_nb', 'ok'),
      call('toolu_failed', 'Edit', { file_path: `${CWD}/src/d.ts` }),
      toolResult('toolu_failed', 'String to replace not found in file.', { isError: true, toolUseResult: 'Error: String to replace not found in file.' }),
      call('toolu_read', 'Read', { file_path: `${CWD}/src/e.ts` }),
      toolResult('toolu_read', '1\tconst e = 1;'),
    ]);
    expect(edits(session.events)).toEqual([
      [2, 'tool', `${CWD}/src/a.ts`],
      [4, 'tool', `${CWD}/src/b.ts`],
      [6, 'tool', `${CWD}/src/c.ts`],
      [8, 'tool', `${CWD}/notes.ipynb`],
    ]);
  });

  it('records files changed by a Bash call from bashEditDiff, after the run and at its seq', async () => {
    const session = await read([
      human('go'),
      assistant('msg_sed', 'tool_use', toolUse('toolu_sed', 'Bash', { command: "sed -i 's/a/b/' src/tax.py src/vat.py" })),
      toolResult('toolu_sed', '(Bash completed with no output)', {
        isError: false,
        toolUseResult: {
          stdout: '',
          bashEditDiff: {
            files: [{ filePath: `${CWD}/src/tax.py`, hunks: [] }],
            changedFiles: [`${CWD}/src/tax.py`, 'src/vat.py'],
          },
        },
      }),
    ]);
    expect(session.events.map((event) => `${event.seq}:${event.kind}`)).toEqual(['0:prompt', '2:run', '2:edit', '2:edit']);
    expect(edits(session.events)).toEqual([
      [2, 'shell', `${CWD}/src/tax.py`],
      [2, 'shell', `${CWD}/src/vat.py`],
    ]);
  });

  it('falls back to the stale-read note when there is no bashEditDiff', async () => {
    const note = "[This command modified 2 files you've previously read: src/tax.py, /home/dev/acme-api/src/cart.py. Call Read before editing.]";
    const session = await read([
      human('go'),
      assistant('msg_fmt', 'tool_use', toolUse('toolu_fmt', 'Bash', { command: 'ruff format .' })),
      toolResult('toolu_fmt', `2 files reformatted\n${note}`, { isError: false }),
      assistant('msg_ls', 'tool_use', toolUse('toolu_ls', 'Bash', { command: 'ls' })),
      toolResult('toolu_ls', 'src', { isError: false }),
    ]);
    expect(edits(session.events)).toEqual([
      [2, 'shell', `${CWD}/src/tax.py`],
      [2, 'shell', `${CWD}/src/cart.py`],
    ]);
  });

  it('records edited_text_file attachments as external edits', async () => {
    const session = await read([
      human('go'),
      attachment({ type: 'edited_text_file', filename: `${CWD}/src/price.ts`, snippet: '1\texport {}' }),
      attachment({ type: 'edited_text_file' }),
      attachment({ type: 'hook_success', exitCode: 0, command: 'npm test' }),
    ]);
    expect(edits(session.events)).toEqual([[1, 'external', `${CWD}/src/price.ts`]]);
  });
});

describe('inline subagent records', () => {
  it('keeps a subagent report out of the closing messages but keeps its runs', async () => {
    const session = await read([
      human('fix it'),
      assistant('msg_side', 'tool_use', toolUse('toolu_side', 'Bash', { command: 'npx vitest run' }), '09:00:01', {
        isSidechain: true,
      }),
      toolResult('toolu_side', ' Tests  3 passed (3)', { extra: { isSidechain: true } }),
      assistant('msg_report', 'end_turn', text('Subagent report: all tests pass.'), '09:00:04', { isSidechain: true }),
      assistant('msg_final', 'end_turn', text('Done.'), '09:00:05'),
    ]);
    expect(ofKind(session.events, 'message').map((message) => message.text)).toEqual(['Done.']);
    expect(ofKind(session.events, 'run').map((run) => run.command)).toEqual(['npx vitest run']);
  });
});
