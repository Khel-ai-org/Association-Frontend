// There is a single backend now, authenticated by the httpOnly session cookie.
// Patch window.fetch once so every call to it (including the many
// `${NEXT_PUBLIC_Backend_URL}/...` call sites) sends the cookie. No bearer token is used.
//
// The `ngrok-skip-browser-warning` header is a dev-only workaround for ngrok tunnels
// (it skips ngrok's interstitial page). It is added ONLY when the backend URL is an
// ngrok host, so real deployments never send it.

const BASES = [
  process.env.NEXT_PUBLIC_Backend_URL,
].filter((b): b is string => !!b);

export const isNgrokBackend = BASES.some((b) => /ngrok/i.test(b));

// Window event that opens the "permission needed" popup (app/admin/components/PermissionPopup.tsx)
export const PERMISSION_EVENT = "permission-denied";

let installed = false;

export const installBackendFetch = () => {
  if (installed || typeof window === "undefined" || BASES.length === 0) return;
  installed = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!BASES.some((base) => url.startsWith(base))) return originalFetch(input, init);

    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (isNgrokBackend) headers.set("ngrok-skip-browser-warning", "true");
    return originalFetch(input, { ...init, credentials: init?.credentials ?? "include", headers }).then(async (res) => {
      if (res.status === 403) {
        // clone() so the caller can still read the body
        const body = await res.clone().json().catch(() => null);
        if (body?.code === "FORBIDDEN") window.dispatchEvent(new Event(PERMISSION_EVENT));
      }
      return res;
    });
  };
};
