import nodemailer, { Transporter } from 'nodemailer';
import { env } from '../config/env.js';

export interface MailOptions {
  to: string;
  subject: string;
  text?: string;
  html?: string;
}

export interface IMailService {
  sendMail(options: MailOptions): Promise<void>;
}

export interface SmtpConfig {
  host?: string;
  port?: number;
  user?: string;
  pass?: string;
  from?: string;
}

export class DevLoggingMailService implements IMailService {
  async sendMail(options: MailOptions): Promise<void> {
    if (env.NODE_ENV === 'production') {
      throw new Error('DevLoggingMailService must not be used in production');
    }
    console.log('--- [MailService] Sending Email (Dev/CI Mode) ---');
    console.log(`To: ${options.to}`);
    console.log(`Subject: ${options.subject}`);
    if (options.text) {
      console.log(`Text:\n${options.text}`);
    }
    if (options.html) {
      console.log(`HTML:\n${options.html}`);
    }
    console.log('------------------------------------------------');
  }
}

export class SmtpMailService implements IMailService {
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(config: SmtpConfig = {}) {
    const host = (config.host ?? env.SMTP_HOST)?.trim();
    if (!host) {
      throw new Error('SMTP_HOST is required for SmtpMailService');
    }

    const port = config.port ?? env.SMTP_PORT ?? 587;
    const user = (config.user ?? env.SMTP_USER)?.trim();
    const pass = config.pass ?? env.SMTP_PASS;
    this.from = (config.from ?? env.SMTP_FROM)?.trim() || 'no-reply@spendwise.local';

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      ...(user && pass ? { auth: { user, pass } } : {}),
    });
  }

  async sendMail(options: MailOptions): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: options.to,
      subject: options.subject,
      ...(options.text !== undefined ? { text: options.text } : {}),
      ...(options.html !== undefined ? { html: options.html } : {}),
    });
  }
}

export interface MailServiceConfig extends SmtpConfig {
  nodeEnv?: string;
  smtpHost?: string;
}

export function createMailService(config: MailServiceConfig = {}): IMailService {
  const nodeEnv = config.nodeEnv ?? env.NODE_ENV;
  const host = (config.smtpHost ?? config.host ?? env.SMTP_HOST)?.trim();

  if (host) {
    return new SmtpMailService({
      host,
      port: config.port,
      user: config.user,
      pass: config.pass,
      from: config.from,
    });
  }

  if (nodeEnv === 'production') {
    throw new Error('SMTP_HOST must be configured in production');
  }

  return new DevLoggingMailService();
}

export const mailService = createMailService();
