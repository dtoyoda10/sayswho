import { SayswhoError } from '../errors.js';

/** `cannot read <file>: <system message>`, with Node's error code and syscall detail stripped from the message. */
export function cannotRead(path: string, error: unknown, hint?: string): SayswhoError {
  const raw = error instanceof Error ? error.message : String(error);
  const reason = raw.replace(/^[A-Z][A-Z0-9_]*: /, '').replace(/, [a-z]+(?: '.*')?$/, '');
  return new SayswhoError('input', `cannot read ${path}: ${reason}`, hint);
}
