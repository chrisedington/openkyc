const KEY = 'openkyc.device';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * An id for this browser, made up once and kept in its storage: the same for every verification
 * done from it, and different from every other browser's. It goes with a submission so that one
 * device used for several cases can be noticed. It is random, so it says nothing about the device
 * or the person. Without storage, or where the browser cannot make a random id (a page not served
 * over https), nothing is sent: a value worked out from the browser's make and model would be the
 * same on every such phone, and would mark strangers as one device.
 */
export function deviceId(): string | undefined {
  try {
    const kept = localStorage.getItem(KEY);
    if (kept && UUID.test(kept)) return kept;
    const made = crypto.randomUUID();
    localStorage.setItem(KEY, made);
    // Storage that takes a value and does not keep it (some private modes) would make a new id each time.
    return localStorage.getItem(KEY) === made ? made : undefined;
  } catch {
    return undefined;
  }
}
