import { describe, expect, it } from 'vitest';
import { linesOf, PDF_LIMITS, readPdfLines } from '../src/index.ts';
import { deflateBombPdf, textPdf } from '../src/testing.ts';

const reader = (name: string) => new URL(`./readers/${name}.ts`, import.meta.url);

const BILL = [
  'Utopia Water Company',
  'Statement date: 2 December 2026',
  'Anna Maria Eriksson',
  '12 Harbour Lane',
  'Port Utopia',
  'UT1 2AB',
];

describe('reading a PDF’s text', () => {
  it('gives the lines of each page from the top', async () => {
    const read = await readPdfLines(textPdf([BILL, ['Page two', 'Amount due: 42.10']]));
    expect(read).toEqual({ status: 'read', pages: [BILL, ['Page two', 'Amount due: 42.10']] });
  });

  it('reads a Buffer, as decrypted from storage, and leaves it as it was', async () => {
    const pdf = textPdf([BILL]);
    const pooled = Buffer.concat([Buffer.from(pdf)]);
    const read = await readPdfLines(pooled);
    expect(read).toEqual({ status: 'read', pages: [BILL] });
    expect(pooled.byteLength).toBe(pdf.byteLength);
    expect(pooled.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('puts text at one height on one line, left to right', async () => {
    const read = await readPdfLines(
      textPdf([
        [
          { x: 400, y: 700, text: '42.10' },
          { x: 56, y: 700, text: 'Amount due:' },
          { x: 56, y: 680, text: 'Next line' },
        ],
      ]),
    );
    expect(read).toEqual({ status: 'read', pages: [['Amount due: 42.10', 'Next line']] });
  });

  it('reads no further than the page limit', async () => {
    const pages = Array.from({ length: 6 }, (_, i) => [`Page ${i + 1} of the statement`]);
    const read = await readPdfLines(textPdf(pages), { maxPages: 2 });
    expect(read.status === 'read' && read.pages).toEqual([
      ['Page 1 of the statement'],
      ['Page 2 of the statement'],
    ]);
  });

  it('says why it read nothing, and never what the file said', async () => {
    const pdf = textPdf([BILL]);
    expect(await readPdfLines(pdf, { maxBytes: 100 })).toEqual({ status: 'not_read', why: 'too_large' });
    expect(await readPdfLines(new Uint8Array(5 * 1024 * 1024 + 1))).toEqual({
      status: 'not_read',
      why: 'too_large',
    });
    expect(await readPdfLines(new TextEncoder().encode('GIF89a not a PDF'))).toEqual({
      status: 'not_read',
      why: 'not_pdf',
    });
    expect(await readPdfLines(new TextEncoder().encode('%PDF-1.4\nnothing else'))).toEqual({
      status: 'not_read',
      why: 'unreadable',
    });
    const scanned = textPdf([[]], { content: { bytes: Buffer.from('0 0 1 rg 56 56 200 200 re f') } });
    expect(await readPdfLines(scanned)).toEqual({ status: 'not_read', why: 'no_text' });
    const locked = textPdf([BILL], {
      trailerExtra: `/Encrypt << /Filter /Standard /V 1 /R 2 /O <${'00'.repeat(32)}> /U <${'11'.repeat(32)}> /P -4 >> /ID [<${'22'.repeat(16)}> <${'22'.repeat(16)}>] `,
    });
    expect(await readPdfLines(locked)).toEqual({ status: 'not_read', why: 'encrypted' });
  });

  it('stops a file that never finishes', async () => {
    const started = Date.now();
    const read = await readPdfLines(textPdf([BILL]), { timeoutMs: 300, reader: reader('hang') });
    expect(read).toEqual({ status: 'not_read', why: 'timeout' });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('reads one file at a time', async () => {
    const started = Date.now();
    const both = await Promise.all(
      [1, 2].map(() => readPdfLines(textPdf([BILL]), { timeoutMs: 300, reader: reader('hang') })),
    );
    expect(both.map((read) => read.status === 'not_read' && read.why)).toEqual(['timeout', 'timeout']);
    expect(Date.now() - started).toBeGreaterThanOrEqual(600);
  });

  it('gives the reader none of the server’s settings', async () => {
    process.env['OPENKYC_READER_TEST_SECRET'] = 'not for the reader';
    try {
      const read = await readPdfLines(textPdf([BILL]), { reader: reader('environment') });
      expect(read.status === 'read' && read.pages[0]).not.toContain('OPENKYC_READER_TEST_SECRET');
    } finally {
      delete process.env['OPENKYC_READER_TEST_SECRET'];
    }
  });

  it('takes no more output than four pages of text could make', async () => {
    expect(await readPdfLines(textPdf([BILL]), { reader: reader('flood') })).toEqual({
      status: 'not_read',
      why: 'unreadable',
    });
  });

  // Linux enforces the memory cap; macOS does not, and there the file would run to the time limit.
  it.runIf(process.platform === 'linux')(
    'stops a small file that inflates past the memory cap',
    async () => {
      // A stream that inflates to a few MB is read, far from the cap: what stops the large one is its size.
      expect(await readPdfLines(await deflateBombPdf(8))).toEqual({ status: 'not_read', why: 'no_text' });
      const bomb = await deflateBombPdf(2048);
      expect(bomb.byteLength).toBeLessThan(PDF_LIMITS.maxBytes);
      const started = Date.now();
      // The clock is set far out, so only the memory cap can end the read early.
      expect(await readPdfLines(bomb, { timeoutMs: 60_000 })).toEqual({
        status: 'not_read',
        why: 'unreadable',
      });
      expect(Date.now() - started).toBeLessThan(60_000);
    },
    120_000,
  );
});

describe('grouping runs into lines', () => {
  it('joins runs that touch into one word, and spaces runs apart', () => {
    const run = (text: string, x: number, width: number) => ({ text, x, y: 500, width, height: 11 });
    expect(linesOf([run('Harb', 56, 24), run('our', 80, 18), run('Lane', 104, 22)])).toEqual([
      'Harbour Lane',
    ]);
  });
});
