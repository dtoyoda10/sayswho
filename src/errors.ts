/** An expected failure with a message for the user. The CLI prints `sayswho: <message>` and the hint, then exits 2. */
export class SayswhoError extends Error {
  readonly code: 'usage' | 'input' | 'not-found';
  readonly hint: string | undefined;

  constructor(code: 'usage' | 'input' | 'not-found', message: string, hint?: string) {
    super(message);
    this.name = 'SayswhoError';
    this.code = code;
    this.hint = hint;
  }
}
