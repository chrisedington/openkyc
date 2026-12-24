import { describe, expect, it } from 'vitest';
import { deviceName, readUserAgent } from './user-agent.ts';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';

describe('deviceName', () => {
  it.each([
    [`${MAC} Chrome/126.0.0.0 Safari/537.36`, 'Chrome on macOS'],
    [`${MAC} Version/17.4 Safari/605.1.15`, 'Safari on macOS'],
    [`${WINDOWS} Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0`, 'Edge on Windows'],
    [`${WINDOWS} Chrome/126.0.0.0 Safari/537.36 OPR/111.0.0.0`, 'Opera on Windows'],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
      'Firefox on Windows',
    ],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0', 'Firefox on Linux'],
    [`${IPHONE} Version/17.4 Mobile/15E148 Safari/604.1`, 'Safari on iOS'],
    [`${IPHONE} CriOS/126.0.0.0 Mobile/15E148 Safari/604.1`, 'Chrome on iOS'],
    [`${IPHONE} FxiOS/127.0 Mobile/15E148 Safari/605.1.15`, 'Firefox on iOS'],
    [
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
      'Chrome on Android',
    ],
    [
      'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
      'Samsung Internet on Android',
    ],
    [
      'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Chrome on ChromeOS',
    ],
    [`${MAC} HeadlessChrome/126.0.0.0 Safari/537.36`, 'Chrome on macOS'],
  ])('reads %s as %s', (userAgent, name) => {
    expect(deviceName(userAgent)).toBe(name);
  });

  it('says "Browser" when the user agent names nothing it knows', () => {
    expect(deviceName('curl/8.6.0')).toBe('Browser');
    expect(deviceName('')).toBe('Browser');
    expect(deviceName(null)).toBe('Browser');
  });

  it('names the system alone when only that is known', () => {
    expect(deviceName('SomeApp/1.0 (Windows NT 10.0)')).toBe('Browser on Windows');
  });
});

describe('readUserAgent', () => {
  it('tells a phone and a tablet from a computer, for the icon', () => {
    expect(readUserAgent(`${IPHONE} Version/17.4 Mobile/15E148 Safari/604.1`).kind).toBe('phone');
    expect(
      readUserAgent(
        'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
      ).kind,
    ).toBe('tablet');
    expect(
      readUserAgent(
        'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      ).kind,
    ).toBe('tablet');
    expect(readUserAgent(`${MAC} Chrome/126.0.0.0 Safari/537.36`).kind).toBe('computer');
    expect(readUserAgent(null).kind).toBe('computer');
  });
});
