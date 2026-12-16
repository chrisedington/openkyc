/**
 * Runs as a process of its own: reads one PDF from stdin with pdf.js and writes its lines to
 * stdout as JSON. The parent caps its memory and time and kills it when either runs out. pdf.js 6
 * has no eval path left; it runs here with font loading and XFA forms off, on text only. Its error
 * messages, which can quote the file, never leave this process: only a reason from a fixed list does.
 */
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { linesOf, type PdfText, type PlacedRun } from './pdf-lines.ts';

async function read(data: Uint8Array, maxPages: number): Promise<PdfText> {
  const task = getDocument({
    data,
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    verbosity: 0,
  });
  try {
    const doc = await task.promise;
    const pages: string[][] = [];
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      const runs = content.items.flatMap((item): PlacedRun[] =>
        'str' in item
          ? [
              {
                text: item.str,
                x: Number(item.transform[4]),
                y: Number(item.transform[5]),
                width: item.width,
                height: item.height,
              },
            ]
          : [],
      );
      pages.push(linesOf(runs));
    }
    const hasLetters = pages.some((lines) => lines.some((line) => /\p{L}/u.test(line)));
    return hasLetters ? { status: 'read', pages } : { status: 'not_read', why: 'no_text' };
  } catch (error) {
    const encrypted = error instanceof Error && error.name === 'PasswordException';
    return { status: 'not_read', why: encrypted ? 'encrypted' : 'unreadable' };
  } finally {
    await task.destroy();
  }
}

const chunks: Uint8Array[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Uint8Array);
const result = await read(new Uint8Array(Buffer.concat(chunks)), Number(process.argv[2]) || 1);
process.stdout.write(JSON.stringify(result), () => process.exit(0));
