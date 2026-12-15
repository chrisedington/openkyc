import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { SmtpMailAdapter } from '../src/mail.ts';

/** A relay that never offers STARTTLS, and records every command it is sent. */
function plainRelay(): Promise<{ server: Server; port: number; commands: string[] }> {
  const commands: string[] = [];
  const server = createServer((socket: Socket) => {
    socket.write('220 relay.example.com ESMTP\r\n');
    socket.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        commands.push(line);
        const verb = line.split(' ')[0]?.toUpperCase();
        if (verb === 'EHLO') socket.write('250-relay.example.com\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (verb === 'STARTTLS') socket.write('502 not implemented\r\n');
        else if (verb === 'QUIT') socket.end('221 bye\r\n');
        else if (verb === 'DATA') socket.write('354 go on\r\n');
        else if (line === '.') socket.write('250 queued\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: (server.address() as AddressInfo).port, commands }),
    ),
  );
}

const message = { to: 'maya@example.com', subject: 'Your code', text: '123456' };

describe('SMTP mail adapter', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  it('refuses to send a password to a relay that offers no STARTTLS', async () => {
    const relay = await plainRelay();
    server = relay.server;
    const mail = new SmtpMailAdapter({
      host: '127.0.0.1',
      port: relay.port,
      user: 'smtp-user',
      pass: 'smtp-password',
      from: 'OpenKYC <no-reply@example.com>',
    });
    await expect(mail.send(message)).rejects.toThrow();
    expect(relay.commands.some((c) => c.toUpperCase().startsWith('AUTH'))).toBe(false);
  });

  it('still sends without encryption when there is no password to protect', async () => {
    const relay = await plainRelay();
    server = relay.server;
    const mail = new SmtpMailAdapter({
      host: '127.0.0.1',
      port: relay.port,
      from: 'OpenKYC <no-reply@example.com>',
    });
    await expect(mail.send(message)).resolves.toEqual({ delivered: true, transport: 'smtp' });
  });
});
