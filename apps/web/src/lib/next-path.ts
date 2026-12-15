/** Where to go after signing in: a page on this site from `?next=`, never another site. */
export function safeNextPath(
  raw: string | null,
  origin: string = window.location.origin,
  fallback = '/cases',
): string {
  if (!raw?.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return fallback;
  try {
    const url = new URL(raw, origin);
    // Check what the browser made of it, not only what was typed: "/.//evil.example" becomes the
    // path "//evil.example", which a router would read as another site.
    const path = url.pathname;
    if (url.origin !== origin || path.startsWith('//') || path.includes('\\')) return fallback;
    return `${path}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
