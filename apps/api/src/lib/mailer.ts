import nodemailer, { type Transporter } from 'nodemailer';
import type { Env } from '../env.js';

export interface MailMessage {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
}

export interface Mailer {
  send(msg: MailMessage): Promise<void>;
  close(): Promise<void>;
}

interface LoggerLike {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
}

export function createMailer(env: Env, log: LoggerLike): Mailer {
  if (env.MAIL_TRANSPORT === 'smtp') {
    if (!env.SMTP_HOST || !env.SMTP_PORT) {
      throw new Error('MAIL_TRANSPORT=smtp requires SMTP_HOST and SMTP_PORT.');
    }
    const transporter: Transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      ...(env.SMTP_USER && env.SMTP_PASS
        ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } }
        : {}),
    });
    return {
      async send(msg) {
        await transporter.sendMail({
          from: env.MAIL_FROM,
          to: Array.isArray(msg.to) ? msg.to.join(', ') : msg.to,
          subject: msg.subject,
          text: msg.text,
          ...(msg.html ? { html: msg.html } : {}),
        });
      },
      async close() {
        transporter.close();
      },
    };
  }

  return {
    async send(msg) {
      log.info(
        { mail: { to: msg.to, subject: msg.subject } },
        '[mailer:console]\n' + msg.text,
      );
    },
    async close() {
      // nothing to close
    },
  };
}
