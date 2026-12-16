import type { PdfNotReadReason } from '@openkyc/core';

/** A run of text on a page and where it starts, in PDF units from the page's bottom left. */
export interface PlacedRun {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type { PdfNotReadReason };

/** A PDF's text as lines, top to bottom, page by page; or why it was not read. */
export type PdfText = { status: 'read'; pages: string[][] } | { status: 'not_read'; why: PdfNotReadReason };

// A hostile file can hold a great deal of text; a bill needs far less than this.
const MAX_LINES_PER_PAGE = 400;
const MAX_LINE_CHARS = 300;

function joinRuns(runs: readonly PlacedRun[]): string {
  let line = '';
  let end = Number.NEGATIVE_INFINITY;
  for (const run of runs) {
    // Runs that touch are one word; a gap wider than a thin space is a space.
    if (line && run.x - end > Math.max(1, run.height * 0.15)) line += ' ';
    line += run.text;
    end = run.x + run.width;
  }
  return line.replace(/\s+/g, ' ').trim().slice(0, MAX_LINE_CHARS);
}

/** Groups a page's runs into lines: by height on the page first, then left to right. */
export function linesOf(runs: readonly PlacedRun[]): string[] {
  const sorted = runs.filter((run) => run.text.trim() !== '').toSorted((a, b) => b.y - a.y || a.x - b.x);
  const lines: PlacedRun[][] = [];
  for (const run of sorted) {
    const line = lines.at(-1);
    const first = line?.[0];
    if (line && first && Math.abs(first.y - run.y) <= Math.max(2, run.height * 0.5)) line.push(run);
    else lines.push([run]);
  }
  return lines
    .slice(0, MAX_LINES_PER_PAGE)
    .map((line) => joinRuns(line.toSorted((a, b) => a.x - b.x)))
    .filter((line) => line !== '');
}

const REASONS: readonly PdfNotReadReason[] = [
  'too_large',
  'not_pdf',
  'encrypted',
  'unreadable',
  'no_text',
  'timeout',
];

/** What the reading process sent back, checked: anything else counts as unreadable. */
export function asPdfText(message: unknown): PdfText {
  if (typeof message === 'object' && message !== null && 'status' in message) {
    if (
      message.status === 'read' &&
      'pages' in message &&
      Array.isArray(message.pages) &&
      message.pages.every((page) => Array.isArray(page) && page.every((line) => typeof line === 'string'))
    ) {
      return { status: 'read', pages: message.pages as string[][] };
    }
    if (message.status === 'not_read' && 'why' in message && REASONS.some((why) => why === message.why)) {
      return { status: 'not_read', why: message.why as PdfNotReadReason };
    }
  }
  return { status: 'not_read', why: 'unreadable' };
}
