import { describe, expect, it } from 'vitest';
import { mrzZoneLines, type PageLine } from '../src/mrz-lines.ts';

// Lines as OCR finds them on a page, placed as on a phone photo of a passport's data page. The text
// only has the shape of the specimen's zone: what matters here is which lines are taken.
const line = (text: string, y0: number, confidence = 91, x: [number, number] = [146, 1654]): PageLine => ({
  text,
  confidence,
  bbox: { x0: x[0], y0, x1: x[1], y1: y0 + 34 },
});
// A line read across text running down the page: far taller than wide.
const tall = (text: string, x0: number): PageLine => ({
  text,
  confidence: 80,
  bbox: { x0, y0: 200, x1: x0 + 60, y1: 1700 },
});
const NAMES = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<';
// The optional field holds a personal number, so the second line has a single filler.
const NUMBERS = 'L898902C36UTO7408122F12041591234567890123<16';

describe('finding the machine-readable zone', () => {
  it('takes a second line with a personal number in it, though it has one filler', () => {
    const names = line(NAMES, 1656);
    const numbers = line(NUMBERS, 1739);
    expect(mrzZoneLines([numbers, names])).toEqual([names, numbers]);
  });

  it('leaves out long text elsewhere on the page, and text read with little confidence', () => {
    const above = line('UTOPIAN PASSPORT SPECIMEN ISSUED 1974', 1300);
    const guess = line('A9AAA99999999999999999999', 1700, 12);
    const names = line(NAMES, 1656);
    const numbers = line(NUMBERS, 1739);
    expect(mrzZoneLines([above, names, guess, numbers])).toEqual([names, numbers]);
  });

  it('takes all three lines of an ID card, though only the first and last have fillers', () => {
    const first = line('I<UTOD231458907<<<<<<<<<<<<<<<', 900, 88, [100, 1300]);
    const second = line('7408122F1204159UTO123456789012', 960, 88, [100, 1300]);
    const third = line('ERIKSSON<<ANNA<MARIA<<<<<<<<<<', 1020, 88, [100, 1300]);
    expect(mrzZoneLines([third, second, first])).toEqual([first, second, third]);
  });

  it('finds no zone in text read across lines that run down the page', () => {
    expect(mrzZoneLines([tall(NAMES, 400), tall(NUMBERS, 470)])).toEqual([]);
  });

  it('finds no zone where no line has fillers', () => {
    expect(mrzZoneLines([line(NUMBERS, 1739), line('UTOPIAN PASSPORT SPECIMEN ISSUED 1974', 1300)])).toEqual(
      [],
    );
  });
});
