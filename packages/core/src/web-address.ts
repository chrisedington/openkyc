/**
 * Whether an APP_URL is acceptable in production: https, or plain http on this machine only
 * (localhost or 127.0.0.1), for trying out a local install.
 */
export function isProductionAppUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return (
      protocol === 'https:' ||
      (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1'))
    );
  } catch {
    return false;
  }
}
