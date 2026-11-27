// There is a single backend now, authenticated by the httpOnly session cookie.
// Patch window.fetch once so every call to it (including the many
// `${NEXT_PUBLIC_SCORING_API_URL}/api/v1/...` call sites) sends the cookie and
// skips ngrok's browser-warning page. No bearer token is used.

const BASES = [
  process.env.NEXT_PUBLIC_Backend_URL,
  process.env.NEXT_PUBLIC_SCORING_API_URL,
].filter((b): b is string => !!b);

let installed = false;

export const installBackendFetch = () => {
  if (installed || typeof window === "undefined" || BASES.length === 0) return;
  installed = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!BASES.some((base) => url.startsWith(base))) return originalFetch(input, init);

    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set("ngrok-skip-browser-warning", "true");
    return originalFetch(input, { ...init, credentials: init?.credentials ?? "include", headers });
  };
};
