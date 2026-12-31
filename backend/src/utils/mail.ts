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
  constructor() {}

  async sendMail(_options: MailOptions): Promise<void> {
    throw new Error('SMTP mail transport is not implemented yet');
  }
}

export interface MailServiceConfig {
  nodeEnv?: string;
  smtpHost?: string;
}

export function createMailService(config: MailServiceConfig = {}): IMailService {
  const nodeEnv = config.nodeEnv ?? env.NODE_ENV;
  const smtpHost = (config.smtpHost ?? env.SMTP_HOST)?.trim();

  if (smtpHost) {
    return new SmtpMailService();
  }

  if (nodeEnv === 'production') {
    throw new Error('SMTP_HOST must be configured in production');
  }

  return new DevLoggingMailService();
}

export const mailService = createMailService();
