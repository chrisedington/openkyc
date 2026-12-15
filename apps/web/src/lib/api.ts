import { createAuthClient } from 'better-auth/react';
import { emailOTPClient, organizationClient, twoFactorClient } from 'better-auth/client/plugins';
import { passkeyClient } from '@better-auth/passkey/client';
import { WORKSPACE_CHANGED, WORKSPACE_HEADER } from '@openkyc/core/browser';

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

let shownWorkspace: string | null = null;
const workspaceChangedListeners = new Set<() => void>();

/**
 * Names, on every request from now on, the workspace the console shows, or none outside it. The
 * server refuses a request whose session has moved to another workspace since, such as by another
 * tab, so a page never changes one workspace while showing another.
 */
export function showWorkspace(id: string | null): void {
  shownWorkspace = id;
}

/** Calls `listener` whenever the server refuses a request because the workspace changed. */
export function onWorkspaceChanged(listener: () => void): () => void {
  workspaceChangedListeners.add(listener);
  return () => {
    workspaceChangedListeners.delete(listener);
  };
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (shownWorkspace) headers.set(WORKSPACE_HEADER, shownWorkspace);
  // FormData sets its own multipart boundary; only JSON strings need the header.
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });
  return parseResponse<T>(res.status, await res.text());
}

function parseResponse<T>(status: number, text: string): T {
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = {};
  }
  if (status === 409 && data['error'] === WORKSPACE_CHANGED) {
    for (const listener of workspaceChangedListeners) listener();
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
 */
export function uploadForm<T>(
  path: string,
  form: FormData,
  onProgress?: (fraction: number) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.withCredentials = true;
    if (shownWorkspace) xhr.setRequestHeader(WORKSPACE_HEADER, shownWorkspace);
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    });
    xhr.addEventListener('load', () => {
      try {
        resolve(parseResponse<T>(xhr.status, xhr.responseText));
      } catch (error) {
        reject(error);
      }
    });
    xhr.addEventListener('error', () =>
      reject(
        new ApiError(0, 'network_error', 'The upload did not reach us. Check your connection and try again.'),
      ),
    );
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
