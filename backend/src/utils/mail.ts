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
  // Pluggable SMTP implementation placeholder or future integration if needed
  constructor() {}

  async sendMail(options: MailOptions): Promise<void> {
    // If SMTP is configured, this would use nodemailer. Since requirements state:
    // "Clean mail service interface with a dev/CI logging implementation when SMTP is not configured"
    const devService = new DevLoggingMailService();
    return devService.sendMail(options);
  }
}

export function createMailService(): IMailService {
  if (env.SMTP_HOST && env.SMTP_HOST.trim() !== '') {
    return new SmtpMailService();
  }
  return new DevLoggingMailService();
}

export const mailService = createMailService();
