import { createAuthClient } from 'better-auth/react';
import { emailOTPClient, organizationClient, twoFactorClient } from 'better-auth/client/plugins';
import { passkeyClient } from '@better-auth/passkey/client';
import { ACCOUNT_CHANGED, ACCOUNT_HEADER, WORKSPACE_CHANGED, WORKSPACE_HEADER } from '@openkyc/core/browser';

export const authClient = createAuthClient({
  basePath: '/api/auth',
  plugins: [emailOTPClient(), twoFactorClient(), passkeyClient(), organizationClient()],
});

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The workspace a console shows and the account it was opened for. */
export interface ConsoleIdentity {
  workspace: string;
  account: string;
}

/** What changed under a console: the workspace its session works in, or whose session it is. */
export type SessionChange = 'workspace' | 'account';

const CHANGES: Record<string, SessionChange> = {
  [WORKSPACE_CHANGED]: 'workspace',
  [ACCOUNT_CHANGED]: 'account',
};

let shownConsole: ConsoleIdentity | null = null;
/** Moves on each time a console opens or closes, so what one console left held never reaches the next. */
let consoleGeneration = 0;
const sessionChangedListeners = new Set<(change: SessionChange) => void>();

/**
 * Reads the server refused because the session moved, waiting for the person to choose: true once
 * the session is back in the workspace on screen, false if the console that held them has closed.
 */
let held: { promise: Promise<boolean>; settle: (resume: boolean) => void } | null = null;

function settleHeld(resume: boolean): void {
  const waiting = held;
  held = null;
  waiting?.settle(resume);
}

/**
 * Names, on every request from now on, the workspace the console shows and the account it was
 * opened for, or neither outside it. The server refuses a request whose session has since moved to
 * another workspace or been replaced by someone else's, such as by another tab, so a page never
 * acts in a workspace it does not show or for a person who did not open it. Reads held for the
 * console before are dropped, never sent under this one.
 */
export function showConsole(identity: ConsoleIdentity | null): void {
  shownConsole = identity;
  consoleGeneration += 1;
  settleHeld(false);
}

/** Whether the console is waiting for the person to choose a workspace, so live views hold off. */
export const choosingWorkspace = (): boolean => held !== null;

/** Reads held for the person's choice, named when they make it. */
export interface HeldReads {
  readonly promise: Promise<boolean>;
}

/** The reads held now, if any. */
export const currentHold = (): HeldReads | null => held;

/**
 * The session is back in the workspace on screen: the reads held under `hold`, named as the person
 * chose, are sent again. An answer that lands after its console closed, or after another hold took
 * its place, releases nothing.
 */
export function workspaceRestored(hold: HeldReads | null): void {
  if (hold !== null && hold === held) settleHeld(true);
}

/** Calls `listener` whenever the server refuses a request because the session changed under it. */
export function onSessionChanged(listener: (change: SessionChange) => void): () => void {
  sessionChangedListeners.add(listener);
  return () => {
    sessionChangedListeners.delete(listener);
  };
}

const signedOutListeners = new Set<() => void>();

/**
 * Calls `listener` when the server answers a console's request with "sign in to continue": the
 * session ran out, or was ended from another tab or device. The page says so and offers the way
 * back, in place of each screen failing in its own words.
 */
export function onSignedOut(listener: () => void): () => void {
  signedOutListeners.add(listener);
  return () => {
    signedOutListeners.delete(listener);
  };
}

/** Sets the headers that name the console a request comes from. */
function nameConsole(set: (name: string, value: string) => void): void {
  if (!shownConsole) return;
  set(WORKSPACE_HEADER, shownConsole.workspace);
  set(ACCOUNT_HEADER, shownConsole.account);
}

export interface ApiInit extends RequestInit {
  /**
   * A read the person asked for by an action, such as an export, that records it: refused like a
   * write when the session has moved, never held and sent again, so it happens only when asked.
   */
  action?: boolean;
}

const notSent = () =>
  new ApiError(
    409,
    WORKSPACE_CHANGED,
    'This browser moved to another workspace in another tab. Nothing was changed.',
  );

/** Waits for the person's choice; false when the read should not be sent at all. */
/** From the first refusal until the person chooses, reads wait and live views hold off. */
function holdReads(): Promise<boolean> {
  if (!held) {
    let settle: (resume: boolean) => void = () => {};
    const promise = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    held = { promise, settle };
  }
  return held.promise;
}

async function heldUntilChosen(signal: AbortSignal | null | undefined): Promise<boolean> {
  return (await holdReads()) && !signal?.aborted;
}

export async function apiFetch<T>(path: string, init: ApiInit = {}): Promise<T> {
  const { action = false, ...request } = init;
  // A read refused because the session moved waits for the person's choice and is then sent again,
  // so after "Continue" the page fills in where it is, drafts and all. A refused write, or a read
  // the person asked for by an action, is not repeated: it changed nothing, and they do it again.
  // A read whose caller has gone (its signal aborted), or whose console has closed, is dropped.
  const read = (request.method ?? 'GET').toUpperCase() === 'GET' && !action;
  if (read && held && !(await heldUntilChosen(request.signal))) throw notSent();
  const sentBy = consoleGeneration;
  try {
    return await send<T>(path, request, sentBy);
  } catch (error) {
    const changed = error instanceof ApiError && error.code === WORKSPACE_CHANGED;
    if (!read || !changed || sentBy !== consoleGeneration) throw error;
    if (!(await heldUntilChosen(request.signal))) throw error;
    return apiFetch<T>(path, init);
  }
}

async function send<T>(path: string, init: RequestInit, sentBy: number): Promise<T> {
  const headers = new Headers(init.headers);
  nameConsole((name, value) => headers.set(name, value));
  // FormData sets its own multipart boundary; only JSON strings need the header.
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });
  return parseResponse<T>(res.status, await res.text(), sentBy);
}

/** `sentBy` is the console that sent the request: only a refusal of its own may stop the one open now. */
function parseResponse<T>(status: number, text: string, sentBy: number): T {
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = {};
  }
  const change = status === 409 && typeof data['error'] === 'string' ? CHANGES[data['error']] : undefined;
  // Only a console holds reads for the person's choice. A page outside one, such as the form that
  // names a new workspace, handles the refusal itself: nothing there would ever release a hold.
  if (change && sentBy === consoleGeneration && shownConsole) {
    // A refused write stops the console as a refused read does.
    void holdReads();
    for (const listener of sessionChangedListeners) listener(change);
  }
  // A wrong password at a confirmation is also a 401; only "unauthorized" means the session is gone.
  if (status === 401 && data['error'] === 'unauthorized' && sentBy === consoleGeneration && shownConsole) {
    for (const listener of signedOutListeners) listener();
  }
  if (status < 200 || status >= 300) {
    throw new ApiError(
      status,
      typeof data['error'] === 'string' ? data['error'] : 'request_failed',
      typeof data['message'] === 'string' ? data['message'] : `Request failed (${status})`,
    );
  }
  return data as T;
}

/**
 * Posts a form and reports upload progress, which `fetch` cannot. Large photos on a phone
 * connection take seconds to send; a moving bar tells the person it is working.
 *
 * `signal` cancels it, rejecting with the code `cancelled`. One that stops moving for `stallMs` is
 * given up on with the code `timeout`: a limit on the whole upload would cut off a slow connection
 * that is still getting there, so the clock starts again each time more of the file goes.
 */
export function uploadForm<T>(
  path: string,
  form: FormData,
  onProgress?: (fraction: number) => void,
  options: { signal?: AbortSignal; stallMs?: number } = {},
): Promise<T> {
  const sentBy = consoleGeneration;
  const { signal, stallMs = 60_000 } = options;
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError(0, 'cancelled', 'The upload was cancelled.'));
      return;
    }
    const xhr = new XMLHttpRequest();
    let stalled = false;
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const moving = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        stalled = true;
        xhr.abort();
      }, stallMs);
    };
    const cancel = () => xhr.abort();
    const settled = () => {
      clearTimeout(stallTimer);
      signal?.removeEventListener('abort', cancel);
    };
    xhr.open('POST', path);
    xhr.withCredentials = true;
    nameConsole((name, value) => xhr.setRequestHeader(name, value));
    xhr.upload.addEventListener('progress', (e) => {
      moving();
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    });
    xhr.addEventListener('load', () => {
      settled();
      try {
        resolve(parseResponse<T>(xhr.status, xhr.responseText, sentBy));
      } catch (error) {
        reject(error);
      }
    });
    xhr.addEventListener('error', () => {
      settled();
      reject(
        new ApiError(0, 'network_error', 'The upload did not reach us. Check your connection and try again.'),
      );
    });
    xhr.addEventListener('abort', () => {
      settled();
      reject(
        stalled
          ? new ApiError(0, 'timeout', 'The upload stopped moving. Check your connection and try again.')
          : new ApiError(0, 'cancelled', 'The upload was cancelled.'),
      );
    });
    signal?.addEventListener('abort', cancel);
    moving();
    xhr.send(form);
  });
}

/**
 * Confirms the signed-in person's identity for five minutes, which admin actions such as erasing a
 * person's data need. Without a password, a sign-in in the last five minutes is the proof.
 */
export function confirmIdentity(password: string | null): Promise<{ expiresAt: string }> {
  return apiFetch('/api/security/confirm', {
    method: 'POST',
    body: JSON.stringify(password === null ? { method: 'recent_sign_in' } : { method: 'password', password }),
  });
}

/**
 * Ends the session. False when the server refused or did not answer, so the person is still signed
 * in and the page should say so: the auth client reports a refusal in its answer, and throws only
 * when nothing answered.
 */
export async function signOut(): Promise<boolean> {
  try {
    const { error } = await authClient.signOut();
    if (error) return false;
  } catch {
    return false;
  }
  // Requests still on their way would be refused; the console they belong to is closing.
  showConsole(null);
  return true;
}
