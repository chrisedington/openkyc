import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORKSPACE_CHANGED, WORKSPACE_HEADER } from '@openkyc/core/browser';

type Api = typeof import('./api.ts');

const refused = () =>
  new Response(JSON.stringify({ error: WORKSPACE_CHANGED, message: 'Moved.' }), { status: 409 });
const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200 });

/** A fetch that answers from `answers` in turn and keeps each request's workspace header. */
function fakeFetch(answers: Array<() => Response | Promise<Response>>) {
  const sent: Array<string | null> = [];
  const fetch = vi.fn(async (_path: string, init?: RequestInit) => {
    sent.push(new Headers(init?.headers).get(WORKSPACE_HEADER));
    const next = answers.shift();
    if (!next) throw new Error('No answer left for this request.');
    return next();
  });
  return { fetch, sent };
}

describe('reads refused because another tab moved the session', () => {
  let api: Api;

  beforeEach(async () => {
    vi.resetModules();
    api = await import('./api.ts');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('are held until the person continues here, then sent again', async () => {
    const { fetch, sent } = fakeFetch([refused, ok]);
    vi.stubGlobal('fetch', fetch);
    api.showWorkspace('ws_labs');
    const read = api.apiFetch<{ ok: boolean }>('/api/v1/workflows');
    await vi.waitFor(() => expect(api.choosingWorkspace()).toBe(true));
    expect(fetch).toHaveBeenCalledTimes(1);

    api.workspaceRestored();
    await expect(read).resolves.toEqual({ ok: true });
    expect(sent).toEqual(['ws_labs', 'ws_labs']);
    expect(api.choosingWorkspace()).toBe(false);
  });

  it('do not include writes or reads the person asked for by an action', async () => {
    const { fetch } = fakeFetch([refused, refused]);
    vi.stubGlobal('fetch', fetch);
    api.showWorkspace('ws_labs');
    // Neither is held, but each refusal has the console wait for the person's choice all the same.
    await expect(api.apiFetch('/api/v1/workflows', { method: 'POST', body: '{}' })).rejects.toMatchObject({
      code: WORKSPACE_CHANGED,
    });
    expect(api.choosingWorkspace()).toBe(true);
    api.workspaceRestored();
    expect(api.choosingWorkspace()).toBe(false);
    await expect(api.apiFetch('/api/v1/cases/c_1/export', { action: true })).rejects.toMatchObject({
      code: WORKSPACE_CHANGED,
    });
    expect(api.choosingWorkspace()).toBe(true);
    api.workspaceRestored();
    expect(api.choosingWorkspace()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('are dropped when their console closes, and never reach the next one', async () => {
    const { fetch } = fakeFetch([refused, ok]);
    vi.stubGlobal('fetch', fetch);
    api.showWorkspace('ws_labs');
    const read = api.apiFetch('/api/v1/workflows');
    await vi.waitFor(() => expect(api.choosingWorkspace()).toBe(true));

    api.showWorkspace(null);
    await expect(read).rejects.toMatchObject({ code: WORKSPACE_CHANGED });
    expect(api.choosingWorkspace()).toBe(false);

    api.showWorkspace('ws_payments');
    await expect(api.apiFetch('/api/security/me')).resolves.toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('stop only the console that sent them', async () => {
    let answer: (res: Response) => void = () => {};
    const late = new Promise<Response>((resolve) => (answer = resolve));
    const { fetch } = fakeFetch([() => late, refused, ok]);
    vi.stubGlobal('fetch', fetch);
    const notices = vi.fn();
    api.onWorkspaceChanged(notices);
    api.showWorkspace('ws_labs');
    const old = api.apiFetch('/api/v1/cases/c_1');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    // Another console opens before the old one's refusal arrives: the refusal is not this one's.
    api.showWorkspace(null);
    api.showWorkspace('ws_payments');
    answer(refused());
    await expect(old).rejects.toMatchObject({ code: WORKSPACE_CHANGED });
    expect(notices).not.toHaveBeenCalled();

    // A refusal of its own stops it.
    const own = api.apiFetch('/api/v1/workflows');
    await vi.waitFor(() => expect(notices).toHaveBeenCalledTimes(1));
    api.workspaceRestored();
    await expect(own).resolves.toEqual({ ok: true });
  });

  it('are not held when the refusal arrives after their console closed', async () => {
    let answer: (res: Response) => void = () => {};
    const late = new Promise<Response>((resolve) => (answer = resolve));
    const { fetch } = fakeFetch([() => late]);
    vi.stubGlobal('fetch', fetch);
    api.showWorkspace('ws_labs');
    const read = api.apiFetch('/api/v1/workflows');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    api.showWorkspace(null);
    answer(refused());
    await expect(read).rejects.toMatchObject({ code: WORKSPACE_CHANGED });
    expect(api.choosingWorkspace()).toBe(false);
  });

  it('are dropped when the view that asked has closed', async () => {
    const { fetch } = fakeFetch([refused]);
    vi.stubGlobal('fetch', fetch);
    api.showWorkspace('ws_labs');
    const opened = new AbortController();
    const read = api.apiFetch('/api/v1/cases/c_1/evidence/e_1', { signal: opened.signal });
    await vi.waitFor(() => expect(api.choosingWorkspace()).toBe(true));

    opened.abort();
    api.workspaceRestored();
    await expect(read).rejects.toMatchObject({ code: WORKSPACE_CHANGED });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
