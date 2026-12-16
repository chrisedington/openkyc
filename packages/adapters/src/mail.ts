import { createTransport, type Transporter } from 'nodemailer';
import type { AdapterDescriptor, MailAdapter, MailMessage } from './contracts.ts';

export class SmtpMailAdapter implements MailAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'smtp-mail',
    family: 'mail',
    name: 'SMTP Mail Relay',
    description: 'Delivers sign-in codes, invitations, and review notifications via SMTP.',
    costTier: 'free',
    requiresCredentials: true,
  };

  private readonly transporter: Transporter;
  private readonly fromAddress: string;

  constructor(options: {
    host: string;
    port: number;
    secure?: boolean;
    user?: string;
    pass?: string;
    from: string;
  }) {
    this.fromAddress = options.from;
    const secure = options.secure ?? options.port === 465;
    const auth = options.user && options.pass ? { user: options.user, pass: options.pass } : undefined;
    this.transporter = createTransport({
      host: options.host,
      port: options.port,
      secure,
      // A password never crosses an unencrypted connection: a relay that does not offer STARTTLS is refused.
      requireTLS: !secure && auth !== undefined,
      auth,
    });
  }

  async send(message: MailMessage): Promise<{ delivered: boolean; transport: string }> {
    await this.transporter.sendMail({
      from: this.fromAddress,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    return { delivered: true, transport: 'smtp' };
  }
}

export class LogMailAdapter implements MailAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'log-mail',
    family: 'mail',
    name: 'Console Log Mail (Development / Self-Host Fallback)',
    description: 'Logs email delivery metadata to stdout when SMTP is not configured.',
    costTier: 'free',
    requiresCredentials: false,
  };

  readonly sent: MailMessage[] = [];
  /**
   * Whether the log shows each message's subject and opening, sign-in codes included. Never in
   * production: a subject can hold a code or the name of the person sending an invitation.
   */
  readonly showsMessages: boolean;

  constructor(options: { showMessages?: boolean } = {}) {
    this.showsMessages = options.showMessages ?? false;
  }

  async send(message: MailMessage): Promise<{ delivered: boolean; transport: string }> {
    this.sent.push(message);
    console.info(
      JSON.stringify({
        event: 'mail.log_transport',
        ...(this.showsMessages
          ? { subject: message.subject, preview: message.text.slice(0, 240) }
          : { note: 'Not sent: no mail server is configured.' }),
      }),
    );
    return { delivered: false, transport: 'log' };
  }
}
