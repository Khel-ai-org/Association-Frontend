// Turns a failed API call into a message a non-technical admin can act on.
// Prefers the server's own message when it is readable; otherwise falls back by status code.
// "firstName" -> "First name", so raw API field names never reach the screen.
const humanizeField = (f: string) => {
  const words = f.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const friendlyServerText = (msg: string) =>
  msg.replace(/Field '(\w+)'/g, (_m, f: string) => humanizeField(f)).replace(/^\s*(\w)/, (c) => c.toUpperCase());

export async function apiErrorMessage(res: Response | null, fallback: string): Promise<string> {
  if (!res) return 'Could not reach the server. Please check your internet connection and try again.';
  const data: any = await res.json().catch(() => null);
  const raw = data?.message ?? data?.error;
  const serverMsg = Array.isArray(raw) ? raw.join('. ') : typeof raw === 'string' ? raw : '';
  if (serverMsg && serverMsg.length < 200 && !/^[A-Z_]+$/.test(serverMsg)) return friendlyServerText(serverMsg);
  if (res.status === 401 || res.status === 403) return 'Your session has expired or you do not have permission. Please log in again.';
  if (res.status === 404) return 'We could not find what you were looking for. Please refresh the page and try again.';
  if (res.status === 409) return 'This action has already been done.';
  if (res.status >= 500) return 'Something went wrong on our side. Please try again in a moment.';
  return fallback;
}
