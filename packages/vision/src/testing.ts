/* Builds PDFs for tests: invented bills and statements with a text layer. Not used at run time. */
import { once } from 'node:events';
import { createDeflate } from 'node:zlib';

/** Text at a point on an A4 page, in PDF units from the bottom left. */
export interface Placed {
  x: number;
  y: number;
  text: string;
}

export interface PdfOptions {
  /** Entries added to the trailer, such as an encryption dictionary. */
  trailerExtra?: string;
  /** A content stream to use on every page in place of the text, with its filter if it has one. */
  content?: { bytes: Uint8Array; filter?: string };
}

const escape = (text: string) => text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

/** Lines read down the page from the top, or text placed where it is wanted. */
const contentOf = (page: readonly string[] | readonly Placed[]): Buffer => {
  const placed: readonly Placed[] = page.map((item, i) =>
    typeof item === 'string' ? { x: 56, y: 780 - i * 14, text: item } : item,
  );
  const ops = placed.map((p) => `1 0 0 1 ${p.x} ${p.y} Tm (${escape(p.text)}) Tj`);
  return Buffer.from(['BT', '/F1 11 Tf', ...ops, 'ET'].join('\n'), 'latin1');
};

const latin1 = (text: string) => Buffer.from(text, 'latin1');

/** Builds a PDF with a text layer in Helvetica, one page per entry. */
export function textPdf(
  pages: ReadonlyArray<readonly string[] | readonly Placed[]>,
  { trailerExtra = '', content }: PdfOptions = {},
): Uint8Array {
  const pageIds = pages.map((_, i) => 4 + i * 2);
  const objects: Buffer[] = [
    latin1('<< /Type /Catalog /Pages 2 0 R >>'),
    latin1(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`),
    latin1('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'),
    ...pages.flatMap((page, i) => {
      const bytes = content ? Buffer.from(content.bytes) : contentOf(page);
      const filter = content?.filter ? ` /Filter ${content.filter}` : '';
      return [
        latin1(
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i]! + 1} 0 R >>`,
        ),
        Buffer.concat([
          latin1(`<< /Length ${bytes.byteLength}${filter} >>\nstream\n`),
          bytes,
          latin1('\nendstream'),
        ]),
      ];
    }),
  ];
  const parts: Buffer[] = [latin1('%PDF-1.4\n')];
  let length = parts[0]!.byteLength;
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(length);
    const object = Buffer.concat([latin1(`${i + 1} 0 obj\n`), body, latin1('\nendobj\n')]);
    parts.push(object);
    length += object.byteLength;
  });
  const xref = [
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailerExtra}>>\nstartxref\n${length}\n%%EOF\n`,
  ].join('');
  return new Uint8Array(Buffer.concat([...parts, latin1(xref)]));
}

/**
 * A one-page PDF whose content stream is `inflatedMb` MB of spaces, compressed to about a
 * thousandth of that: small to send, and large once a reader inflates it.
 */
export async function deflateBombPdf(inflatedMb: number): Promise<Uint8Array> {
  const deflate = createDeflate({ level: 9 });
  const compressed: Buffer[] = [];
  deflate.on('data', (chunk: Buffer) => compressed.push(chunk));
  const ended = once(deflate, 'end');
  const block = Buffer.alloc(1024 * 1024, 0x20);
  for (let i = 0; i < inflatedMb; i++) {
    if (!deflate.write(block)) await once(deflate, 'drain');
  }
  deflate.end();
  await ended;
  return textPdf([[]], { content: { bytes: Buffer.concat(compressed), filter: '/FlateDecode' } });
}
