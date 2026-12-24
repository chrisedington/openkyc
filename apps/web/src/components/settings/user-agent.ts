/** What a session or a passkey runs on, for its icon. */
export type DeviceKind = 'phone' | 'tablet' | 'computer';

export interface Device {
  browser: string | null;
  system: string | null;
  kind: DeviceKind;
}

// Order matters: Edge, Opera and Samsung Internet also say "Chrome", and every one of them says "Safari".
const BROWSERS: ReadonlyArray<[RegExp, string]> = [
  [/\bEdg(?:e|A|iOS)?\//, 'Edge'],
  [/\b(?:OPR|Opera)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(?:Firefox|FxiOS)\//, 'Firefox'],
  [/(?:Chrome|CriOS|Chromium)\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
];

// Order matters here too: an iPhone says "like Mac OS X", and Android says "Linux".
const SYSTEMS: ReadonlyArray<[RegExp, string, DeviceKind]> = [
  [/\b(?:iPhone|iPod)\b/, 'iOS', 'phone'],
  [/\biPad\b/, 'iPadOS', 'tablet'],
  [/\bAndroid\b.*\bMobile\b/, 'Android', 'phone'],
  [/\bAndroid\b/, 'Android', 'tablet'],
  [/\bWindows\b/, 'Windows', 'computer'],
  [/\bCrOS\b/, 'ChromeOS', 'computer'],
  [/\bMac(?:intosh| OS X)\b/, 'macOS', 'computer'],
  [/\b(?:Linux|X11)\b/, 'Linux', 'computer'],
];

/** The browser and system a user-agent string names, as far as it can be told. */
export function readUserAgent(userAgent: string | null | undefined): Device {
  const text = userAgent ?? '';
  const browser = BROWSERS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
  const system = SYSTEMS.find(([pattern]) => pattern.test(text));
  return { browser, system: system?.[1] ?? null, kind: system?.[2] ?? 'computer' };
}

/** "Chrome on macOS": a device in words, or "Browser" when its user agent says nothing we know. */
export function deviceName(userAgent: string | null | undefined): string {
  const { browser, system } = readUserAgent(userAgent);
  if (browser && system) return `${browser} on ${system}`;
  if (system) return `Browser on ${system}`;
  return browser ?? 'Browser';
}
