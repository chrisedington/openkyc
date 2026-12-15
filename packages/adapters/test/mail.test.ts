import { expect, it, vi } from 'vitest';
import { LogMailAdapter } from '../src/mail.ts';

it('keeps sign-in codes out of production fallback logs', async () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  try {
    await new LogMailAdapter({ showMessages: false }).send({
      to: 'person@example.com',
      subject: 'Your OpenKYC code: 123456',
      text: 'Your code is 123456',
    });
    expect(info).toHaveBeenCalledOnce();
    expect(JSON.parse(info.mock.calls[0]?.[0] ?? '')).toEqual({ event: 'mail.log_transport' });
  } finally {
    info.mockRestore();
  }
});
