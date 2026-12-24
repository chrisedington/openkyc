import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_CHANGED, ACCOUNT_HEADER, WORKSPACE_CHANGED, WORKSPACE_HEADER } from '@openkyc/core/browser';

type Api = typeof import('./api.ts');
type Live = typeof import('./use-live-refresh.ts');

const refused = () =>
  new Response(JSON.stringify({ error: WORKSPACE_CHANGED, message: 'Moved.' }), { status: 409 });
const someoneElse = () =>
  new Response(JSON.stringify({ error: ACCOUNT_CHANGED, message: 'Someone else.' }), { status: 409 });
const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200 });

/** A fetch that answers from `answers` in turn and keeps the console each request names. */
function fakeFetch(answers: Array<() => Response | Promise<Response>>) {
  const sent: Array<string | null> = [];
  const accounts: Array<string | null> = [];
  const fetch = vi.fn(async (_path: string, init?: RequestInit) => {
    sent.push(new Headers(init?.headers).get(WORKSPACE_HEADER));
    accounts.push(new Headers(init?.headers).get(ACCOUNT_HEADER));
    const next = answers.shift();
    if (!next) throw new Error('No answer left for this request.');
    return next();
  });
  return { fetch, sent, accounts };
}

describe('reads refused because another tab moved the session', () => {
  let api: Api;
  let live: Live;

  beforeEach(async () => {
    vi.resetModules();
    api = await import('./api.ts');
    live = await import('./use-live-refresh.ts');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('are held until the person continues here, then sent again', async () => {
    const { fetch, sent, accounts } = fakeFetch([refused, ok]);
    vi.stubGlobal('fetch', fetch);
    api.showConsole({ workspace: 'ws_labs', account: 'u_amara' });
    const read = api.apiFetch<{ ok: boolean }>('/api/v1/workflows');
    await vi.waitFor(() => expect(api.choosingWorkspace()).toBe(true));
    expect(fetch).toHaveBeenCalledTimes(1);

    api.workspaceRestored(api.currentHold());
    await expect(read).resolves.toEqual({ ok: true });
    expect(sent).toEqual(['ws_labs', 'ws_labs']);
    expect(accounts).toEqual(['u_amara', 'u_amara']);
    expect(api.choosingWorkspace()).toBe(false);
  });

  it('do not include writes or reads the person asked for by an action', async () => {
    const { fetch } = fakeFetch([refused, refused]);
    vi.stubGlobal('fetch', fetch);
    api.showConsole({ workspace: 'ws_labs', account: 'u_amara' });
    // Neither is held, but each refusal has the console wait for the person's choice all the same.
    await expect(api.apiFetch('/api/v1/workflows', { method: 'POST', body: '{}' })).rejects.toMatchObject({
      code: WORKSPACE_CHANGED,
    });
    expect(api.choosingWorkspace()).toBe(true);
    api.workspaceRestored(api.currentHold());
    expect(api.choosingWorkspace()).toBe(false);
    await expect(api.apiFetch('/api/v1/cases/c_1/export', { action: true })).rejects.toMatchObject({
      code: WORKSPACE_CHANGED,
    });
    expect(api.choosingWorkspace()).toBe(true);
    api.workspaceRestored(api.currentHold());
    expect(api.choosingWorkspace()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('are dropped when their console closes, and never reach the next one', async () => {
    const { fetch } = fakeFetch([refused, ok]);
    vi.stubGlobal('fetch', fetch);
    api.showConsole({ workspace: 'ws_labs', account: 'u_amara' });
    const read = api.apiFetch('/api/v1/workflows');
    await vi.waitFor(() => expect(api.choosingWorkspace()).toBe(true));

    api.showConsole(null);
    await expect(read).rejects.toMatchObject({ code: WORKSPACE_CHANGED });
    expect(api.choosingWorkspace()).toBe(false);

    api.showConsole({ workspace: 'ws_payments', account: 'u_amara' });
    await expect(api.apiFetch('/api/security/me')).resolves.toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('stop only the console that sent them', async () => {
    let answer: (res: Response) => void = () => {};
    const late = new Promise<Response>((resolve) => (answer = resolve));
    const { fetch } = fakeFetch([() => late, refused, ok]);
    vi.stubGlobal('fetch', fetch);
    const notices = vi.fn();
    api.onSessionChanged(notices);
    api.showConsole({ workspace: 'ws_labs', account: 'u_amara' });
    const old = api.apiFetch('/api/v1/cases/c_1');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    // Another console opens before the old one's refusal arrives: the refusal is not this one's.
    api.showConsole(null);
    api.showConsole({ workspace: 'ws_payments', account: 'u_amara' });
    answer(refused());
    await expect(old).rejects.toMatchObject({ code: WORKSPACE_CHANGED });
    expect(notices).not.toHaveBeenCalled();

    // A refusal of its own stops it.
    const own = api.apiFetch('/api/v1/workflows');
    await vi.waitFor(() => expect(notices).toHaveBeenCalledTimes(1));
    expect(notices).toHaveBeenCalledWith('workspace');
    api.workspaceRestored(api.currentHold());
    await expect(own).resolves.toEqual({ ok: true });
  });

  it('are not held when the refusal arrives after their console closed', async () => {
    let answer: (res: Response) => void = () => {};
    const late = new Promise<Response>((resolve) => (answer = resolve));
    const { fetch } = fakeFetch([() => late]);
    vi.stubGlobal('fetch', fetch);
    api.showConsole({ workspace: 'ws_labs', account: 'u_amara' });
    const read = api.apiFetch('/api/v1/workflows');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    api.showConsole(null);
    answer(refused());
    await expect(read).rejects.toMatchObject({ code: WORKSPACE_CHANGED });
    expect(api.choosingWorkspace()).toBe(false);
  });

  it('are not released by a late answer to Continue from a console that has closed', async () => {
    const { fetch } = fakeFetch([refused, refused, ok]);
    vi.stubGlobal('fetch', fetch);
    api.showConsole({ workspace: 'ws_labs', account: 'u_amara' });
    const first = api.apiFetch('/api/v1/workflows');
    await vi.waitFor(() => expect(api.choosingWorkspace()).toBe(true));
    // The person presses Continue: the answer is for the reads held now.
    const chosen = api.currentHold();

    // Before it lands, that console closes, and the next one is refused in turn.
    api.showConsole(null);
    await expect(first).rejects.toMatchObject({ code: WORKSPACE_CHANGED });
    api.showConsole({ workspace: 'ws_payments', account: 'u_amara' });
    const second = api.apiFetch('/api/v1/cases');
    await vi.waitFor(() => expect(api.choosingWorkspace()).toBe(true));

    api.workspaceRestored(chosen);
    await Promise.resolve();
    expect(api.choosingWorkspace()).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);

    api.workspaceRestored(api.currentHold());
    await expect(second).resolves.toEqual({ ok: true });
  });

  it('are not queued by background polls while the person chooses', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', fakeFetch([refused]).fetch);
      api.showConsole({ workspace: 'ws_labs', account: 'u_amara' });
      await expect(api.apiFetch('/api/v1/workflows', { method: 'POST', body: '{}' })).rejects.toMatchObject({
        code: WORKSPACE_CHANGED,
      });
      const poll = vi.fn();
      const stop = live.startPolling(poll, 1_000);
      vi.advanceTimersByTime(5_000);
      expect(poll).not.toHaveBeenCalled();

      api.workspaceRestored(api.currentHold());
      vi.advanceTimersByTime(1_000);
      expect(poll).toHaveBeenCalledTimes(1);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('are dropped when the view that asked has closed', async () => {
    const { fetch } = fakeFetch([refused]);
    vi.stubGlobal('fetch', fetch);
    api.showConsole({ workspace: 'ws_labs', account: 'u_amara' });
    const opened = new AbortController();
    const read = api.apiFetch('/api/v1/cases/c_1/evidence/e_1', { signal: opened.signal });
    await vi.waitFor(() => expect(api.choosingWorkspace()).toBe(true));

    opened.abort();
    api.workspaceRestored(api.currentHold());
    await expect(read).rejects.toMatchObject({ code: WORKSPACE_CHANGED });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('requests refused because someone else signed in on the browser', () => {
  let api: Api;

  beforeEach(async () => {
    vi.resetModules();
    api = await import('./api.ts');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stop the console for good and say it was the account that changed', async () => {
    const { fetch } = fakeFetch([someoneElse]);
    vi.stubGlobal('fetch', fetch);
    const notices = vi.fn();
    api.onSessionChanged(notices);
    api.showConsole({ workspace: 'ws_labs', account: 'u_amara' });
    await expect(api.apiFetch('/api/v1/workflows', { method: 'POST', body: '{}' })).rejects.toMatchObject({
      code: ACCOUNT_CHANGED,
    });
    expect(notices).toHaveBeenCalledWith('account');
    // Reads wait from now on, and none is sent while the page belongs to the person who left.
    expect(api.choosingWorkspace()).toBe(true);
    void api.apiFetch('/api/v1/cases');
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('hold nothing on a page outside the console, which handles the refusal itself', async () => {
    // As on the form that names a new workspace, whose own check finds the account has changed.
    const { fetch } = fakeFetch([someoneElse, ok]);
    vi.stubGlobal('fetch', fetch);
    const notices = vi.fn();
    api.onSessionChanged(notices);
    await expect(api.apiFetch('/api/signup/workspace', { method: 'POST', body: '{}' })).rejects.toMatchObject(
      { code: ACCOUNT_CHANGED },
    );
    expect(notices).not.toHaveBeenCalled();
    expect(api.choosingWorkspace()).toBe(false);
    // The page reads the account now signed in, and the read goes at once.
    await expect(api.apiFetch('/api/signup/context')).resolves.toEqual({ ok: true });
  });
});

describe('requests refused because the session has ended', () => {
  let api: Api;

  beforeEach(async () => {
    vi.resetModules();
    api = await import('./api.ts');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const signedOut = () =>
    new Response(JSON.stringify({ error: 'unauthorized', message: 'Sign in to continue.' }), { status: 401 });
  const wrongPassword = () =>
    new Response(JSON.stringify({ error: 'invalid_credentials', message: 'That password is not correct.' }), {
      status: 401,
    });

  it('tell the console, which says so in one place', async () => {
    const { fetch } = fakeFetch([signedOut]);
    vi.stubGlobal('fetch', fetch);
    const told = vi.fn();
    api.onSignedOut(told);
    api.showConsole({ workspace: 'ws_labs', account: 'u_amara' });
    await expect(api.apiFetch('/api/v1/queues')).rejects.toMatchObject({ status: 401 });
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('are not confused with a wrong password at a confirmation', async () => {
    const { fetch } = fakeFetch([wrongPassword]);
    vi.stubGlobal('fetch', fetch);
    const told = vi.fn();
    api.onSignedOut(told);
    api.showConsole({ workspace: 'ws_labs', account: 'u_amara' });
    await expect(api.confirmIdentity('not-it')).rejects.toMatchObject({ code: 'invalid_credentials' });
    expect(told).not.toHaveBeenCalled();
  });

  it('say nothing on a page outside the console, such as the one that finds out who is signed in', async () => {
    const { fetch } = fakeFetch([signedOut]);
    vi.stubGlobal('fetch', fetch);
    const told = vi.fn();
    api.onSignedOut(told);
    await expect(api.apiFetch('/api/security/me')).rejects.toMatchObject({ status: 401 });
    expect(told).not.toHaveBeenCalled();
  });
});
