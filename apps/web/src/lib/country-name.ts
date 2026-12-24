const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });

/** "Iran" for IR; nothing for a code the browser has no name for, such as UTO. */
export function countryName(code: string): string | undefined {
  if (code.length !== 2) return undefined;
  try {
    const name = regionNames.of(code);
    return name && name !== code ? name : undefined;
  } catch {
    return undefined;
  }
}
