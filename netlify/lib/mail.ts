import nodemailer from 'nodemailer';
import { env } from './config.ts';

export async function sendMagicLink(to: string, magicUrl: string): Promise<boolean> {
  if (env('MAIL_DEBUG') === '1') {
    console.warn(`MAIL_DEBUG: magic link for ${to} -> ${magicUrl}`);
    return true;
  }

  const host = env('MAIL_SERVER') ?? 'localhost';
  const port = Number(env('MAIL_PORT') ?? '587');
  const user = env('MAIL_USERNAME');
  // Strip all whitespace, including non-breaking spaces: Gmail shows app passwords as
  // "xxxx xxxx xxxx xxxx" and copying them from a browser can include \u00a0.
  const pass = env('MAIL_PASSWORD')?.replace(/\s/g, '');
  const from = env('MAIL_FROM') ?? user ?? 'noreply@localhost';
  const useTls = (env('MAIL_USE_TLS') ?? '1') === '1';

  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: useTls && port !== 465,
    auth: user ? { user, pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });

  const text =
    'Klik op de volgende link om in te loggen bij de Canon Primores beheeromgeving:\n\n' +
    `${magicUrl}\n\n` +
    'Deze link is 15 minuten geldig en kan slechts eenmalig gebruikt worden.\n' +
    'Heb je deze link niet aangevraagd? Doe dan niets.';

  const html = `
<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:2rem">
  <h2 style="color:#7A1010;margin-bottom:.5rem">Canon Primores</h2>
  <p style="color:#444">Klik op de onderstaande knop om in te loggen bij de beheeromgeving.</p>
  <p style="margin:2rem 0">
    <a href="${magicUrl}"
       style="background:#7A1010;color:#fff;padding:.75rem 1.75rem;text-decoration:none;
              border-radius:6px;font-weight:600;display:inline-block">Inloggen</a>
  </p>
  <p style="color:#888;font-size:.85rem">Of kopieer deze link in je browser:<br>
    <span style="color:#555;word-break:break-all">${magicUrl}</span></p>
  <hr style="border:none;border-top:1px solid #eee;margin:1.5rem 0">
  <p style="color:#aaa;font-size:.8rem">Deze link is 15 minuten geldig en eenmalig te gebruiken.<br>
    Heb je deze link niet aangevraagd? Dan hoef je niets te doen.</p>
</div>`;

  try {
    const info = await transport.sendMail({ from, to, subject: 'Inloglink Canon Primores', text, html });
    console.log(`Magic link mail to ${to}: accepted=${JSON.stringify(info.accepted)} rejected=${JSON.stringify(info.rejected)} response=${info.response}`);
    return true;
  } catch (err) {
    console.error(`Failed to send magic link to ${to}:`, err);
    return false;
  }
}
