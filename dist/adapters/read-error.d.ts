import { SayswhoError } from '../errors.js';
/** `cannot read <file>: <system message>`, with Node's error code and syscall detail stripped from the message. */
export declare function cannotRead(path: string, error: unknown, hint?: string): SayswhoError;
