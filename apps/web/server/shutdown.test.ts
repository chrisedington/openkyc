import { setImmediate } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';

const close = vi.fn();
const stopReader = vi.fn();
const dispose = vi.fn();
const serve = vi.fn((_options: { fetch: () => Promise<Response> }) => ({ [Symbol.asyncDispose]: dispose }));
const handle = vi.fn<() => Promise<Response>>();
vi.mock('@hono/node-server', () => ({ serve }));
vi.mock('@openkyc/adapters', () => ({ sharedIpLocator: () => ({ open: () => 'test' }) }));
vi.mock('@openkyc/vision', () => ({ stopMrzReader: stopReader }));
vi.mock('./app.ts', () => ({
  createServer: () => ({ config: { port: 0 }, app: { fetch: handle }, runtime: { close } }),
}));

it('keeps the database and reader open for a handler whose connection closed', async () => {
  const before = process.listeners('SIGTERM');
  await import('./index.ts');
  const shutdown = process.listeners('SIGTERM').find((listener) => !before.includes(listener))!;
  const [{ fetch }] = serve.mock.calls[0]!;
  let release!: (response: Response) => void;
  handle.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
  const disconnected = fetch();
  handle.mockResolvedValueOnce(new Response());
  const connected = fetch();

  shutdown('SIGTERM');
  await connected;
  await setImmediate();
  expect(dispose).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  expect(stopReader).not.toHaveBeenCalled();

  release(new Response());
  await disconnected;
  await setImmediate();
  expect(stopReader).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(process.listeners('SIGTERM')).toEqual(before);
});
