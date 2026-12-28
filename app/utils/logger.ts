/**
 * Tiny scoped logger for debugging UI flows (forms, validation, API calls).
 *
 *   const log = createLogger('CreateTournament');
 *   log.info('submit started');
 *   log.error('request failed', error);
 *
 * - On by default in development; silent in production unless you run
 *   `localStorage.setItem('debug', '1')` in the browser console (and reload).
 *   Turn off again with `localStorage.removeItem('debug')`.
 * - Sensitive values (passwords, tokens, OTPs, emails, phone numbers) are
 *   redacted from anything passed as data, so logs are safe to copy/share.
 */

type Level = 'debug' | 'info' | 'warn' | 'error';

const SENSITIVE_KEY = /pass(word)?|token|secret|otp|email|phone|mobile|authorization|cookie/i;

const isEnabled = (): boolean => {
  if (process.env.NODE_ENV !== 'production') return true;
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem('debug') === '1';
  } catch {
    return false;
  }
};

export const redact = (value: unknown, depth = 0): unknown => {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[…]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        SENSITIVE_KEY.test(k) ? '[redacted]' : redact(v, depth + 1),
      ])
    );
  }
  return value;
};

const emit = (level: Level, scope: string, message: string, data?: unknown) => {
  if (!isEnabled()) return;
  const time = new Date().toISOString().slice(11, 23);
  const prefix = `[${time}] [${scope}] ${message}`;
  // Handled errors print as warnings: console.error raises the red "Issue" badge of the Next.js dev overlay.
  const fn = level === 'debug' ? console.debug : level === 'info' ? console.info : level === 'warn' ? console.warn : console.warn;
  if (data === undefined) fn(prefix);
  else fn(prefix, redact(data));
};

export const createLogger = (scope: string) => ({
  debug: (message: string, data?: unknown) => emit('debug', scope, message, data),
  info: (message: string, data?: unknown) => emit('info', scope, message, data),
  warn: (message: string, data?: unknown) => emit('warn', scope, message, data),
  error: (message: string, data?: unknown) => emit('error', scope, message, data),
});

export type Logger = ReturnType<typeof createLogger>;
