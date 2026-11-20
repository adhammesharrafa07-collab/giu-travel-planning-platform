import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import nodemailer from 'nodemailer';

@Injectable()
export class MailService {
  isConfigured() {
    return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  }

  async send(to: string, subject: string, text: string) {
    if (!this.isConfigured()) throw new ServiceUnavailableException('SMTP is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM.');
    const port = Number(process.env.SMTP_PORT ?? 587);
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
    await transport.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      text,
    });
  }

  sendVerification(email: string, url: string) {
    return this.send(email, 'Verify your GIU Travel account', `Verify your email using this link (expires in 24 hours):\n${url}`);
  }

  sendPasswordReset(email: string, url: string) {
    return this.send(email, 'Reset your GIU Travel password', `Reset your password using this link (expires in 30 minutes):\n${url}`);
  }
}
