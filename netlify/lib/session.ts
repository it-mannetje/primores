import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from './config.ts';

const SESSION_COOKIE = 'pr_session';
const FLASH_COOKIE = 'pr_flash';
const SESSION_DAYS = 14;

export type Flash = [category: string, message: string];

function secret(): string {
  const s = env('SESSION_SECRET');
  if (!s) throw new Error('SESSION_SECRET is not set');
  return s;
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const unb64 = (s: string) => Buffer.from(s, 'base64url').toString('utf8');
const sign = (payload: string) => createHmac('sha256', secret()).update(payload).digest('base64url');

function pack(obj: unknown): string {
  const payload = b64(JSON.stringify(obj));
  return `${payload}.${sign(payload)}`;
}

function unpack<T>(value: string | undefined): T | null {
  if (!value) return null;
  const [payload, sig] = value.split('.');
  if (!payload || !sig) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    return JSON.parse(unb64(payload)) as T;
  } catch {
    return null;
  }
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function cookie(name: string, value: string, secure: boolean, maxAgeSec: number): string {
  return [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
    secure ? 'Secure' : '',
  ]
    .filter(Boolean)
    .join('; ');
}

/** Per-request session + flash-message state. */
export class RequestState {
  userId: number | null = null;
  private flashIn: Flash[] = [];
  private flashOut: Flash[] = [];
  private setCookies: string[] = [];
  private hadFlashCookie = false;

  private secure: boolean;

  constructor(req: Request, secure: boolean) {
    this.secure = secure;
    const cookies = parseCookies(req.headers.get('cookie'));
    const sess = unpack<{ uid: number; exp: number }>(cookies[SESSION_COOKIE]);
    if (sess && sess.exp > Date.now() / 1000) this.userId = sess.uid;
    const flash = unpack<Flash[]>(cookies[FLASH_COOKIE]);
    if (flash) this.flashIn = flash;
    this.hadFlashCookie = FLASH_COOKIE in cookies;
  }

  flash(message: string, category: 'success' | 'error' = 'success') {
    this.flashOut.push([category, message]);
  }

  /** Returns and consumes all pending flash messages (like Flask's get_flashed_messages). */
  takeFlashes(): Flash[] {
    const all = [...this.flashIn, ...this.flashOut];
    this.flashIn = [];
    this.flashOut = [];
    return all;
  }

  login(userId: number) {
    this.userId = userId;
    const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
    this.setCookies.push(cookie(SESSION_COOKIE, pack({ uid: userId, exp }), this.secure, SESSION_DAYS * 86400));
  }

  logout() {
    this.userId = null;
    this.setCookies.push(cookie(SESSION_COOKIE, '', this.secure, 0));
  }

  /** Adds Set-Cookie headers (session changes, pending/consumed flashes) to the response. */
  apply(res: Response): Response {
    const cookies = [...this.setCookies];
    if (this.flashOut.length) {
      cookies.push(cookie(FLASH_COOKIE, pack(this.flashOut), this.secure, 300));
    } else if (this.hadFlashCookie) {
      cookies.push(cookie(FLASH_COOKIE, '', this.secure, 0));
    }
    for (const c of cookies) res.headers.append('Set-Cookie', c);
    return res;
  }
}
