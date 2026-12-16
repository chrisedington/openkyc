import { spawn, type SpawnOptionsWithStdioTuple, type StdioNull, type StdioPipe } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { asPdfText, type PdfNotReadReason, type PdfText } from './pdf-lines.ts';

export const PDF_LIMITS = {
  /** A bill or statement with a text layer is far smaller; a scan, which has no text, is larger. */
  maxBytes: 5 * 1024 * 1024,
  /** A bill or statement states its addressee and date on its first pages. */
  maxPages: 4,
  timeoutMs: 8000,
  /**
   * Writable memory for the reading process (`ulimit -d`). It counts what the reader can write to,
   * not the address space Bun and Node reserve and never touch, which differs by processor and
   * version: under an address-space cap, Bun on x86-64 failed on a file of a few MB. Measured on
   * x86-64 and arm64 Linux, Bun and Node alike read a stream that inflates to 64 MB and are stopped
   * before 2 GB.
   */
  memoryMb: 1024,
  /** Four pages of capped lines come to well under this. */
  maxOutputBytes: 1024 * 1024,
} as const;

export interface ReadPdfOptions {
  maxBytes?: number;
  maxPages?: number;
  timeoutMs?: number;
  memoryMb?: number;
  /** The script the reading process runs; the default reads with pdf.js. */
  reader?: URL;
}

const notRead = (why: PdfNotReadReason): PdfText => ({ status: 'not_read', why });

const isPdf = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes.subarray(0, 5)) === '%PDF-';

/**
 * The reading process: this runtime (Bun in the image, Node under the tests) running the reader
 * script, with nothing from the server's environment but PATH, so no database address or key
 * reaches a parser of untrusted files. On Linux, where the image runs, `ulimit -d` caps its memory
 * and an allocation past the cap fails inside it. macOS does not enforce that limit, so there only
 * the time limit applies.
 */
function startReader(script: string, maxPages: number, memoryMb: number) {
  const args = [script, String(maxPages)];
  const options: SpawnOptionsWithStdioTuple<StdioPipe, StdioPipe, StdioNull> = {
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
  };
  return process.platform === 'linux'
    ? spawn(
        '/bin/sh',
        ['-c', `ulimit -d ${memoryMb * 1024} && exec "$0" "$@"`, process.execPath, ...args],
        options,
      )
    : spawn(process.execPath, args, options);
}

async function readInChild(
  bytes: Uint8Array,
  limits: Required<Omit<ReadPdfOptions, 'maxBytes'>>,
): Promise<PdfText> {
  const child = startReader(fileURLToPath(limits.reader), limits.maxPages, limits.memoryMb);
  return new Promise<PdfText>((resolve) => {
    const output: Buffer[] = [];
    let outputBytes = 0;
    const finish = (result: PdfText) => {
      clearTimeout(timer);
      child.kill('SIGKILL');
      resolve(result);
    };
    const timer = setTimeout(() => finish(notRead('timeout')), limits.timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      outputBytes += chunk.byteLength;
      if (outputBytes > PDF_LIMITS.maxOutputBytes) finish(notRead('unreadable'));
      else output.push(chunk);
    });
    // A process that could not start, crashed, ran out of memory or was killed read nothing.
    child.once('error', () => finish(notRead('unreadable')));
    child.once('close', (code) => {
      if (code !== 0) return finish(notRead('unreadable'));
      try {
        finish(asPdfText(JSON.parse(Buffer.concat(output).toString('utf8'))));
      } catch {
        finish(notRead('unreadable'));
      }
    });
    // The reader may stop before it has read everything; that is not this process's error.
    child.stdin.once('error', () => undefined);
    child.stdin.end(bytes);
  });
}

// One read at a time in each process, so a few hostile files sent together cannot add up.
let queue: Promise<unknown> = Promise.resolve();

/**
 * Reads a PDF's text in a process of its own, which is killed when the time is up, ends when its
 * memory runs out, and is gone once the file is read. The lines come back to the caller and go
 * nowhere else.
 */
export function readPdfLines(bytes: Uint8Array, options: ReadPdfOptions = {}): Promise<PdfText> {
  const { maxBytes, maxPages, timeoutMs, memoryMb } = { ...PDF_LIMITS, ...options };
  if (bytes.byteLength > maxBytes) return Promise.resolve(notRead('too_large'));
  if (!isPdf(bytes)) return Promise.resolve(notRead('not_pdf'));
  const reader = options.reader ?? new URL('./pdf-text-child.ts', import.meta.url);
  const run = queue.then(() => readInChild(bytes, { maxPages, timeoutMs, memoryMb, reader }));
  queue = run.catch(() => undefined);
  return run;
}
