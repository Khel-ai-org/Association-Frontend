/*
   Coaches and players use the Takneek dashboard instead of /admin.
   Takneek calls the association backend's /user/me with the same session
   cookie (credentials: "include"), so no token is needed: just redirect.
 */
export const TAKNEEK_ROLES = ["coach", "player"];

export const isTakneekRole = (role: string | null | undefined) => !!role && TAKNEEK_ROLES.includes(role);

export async function goToTakneek(): Promise<void> {
  const base = process.env.NEXT_PUBLIC_TAKNEEK_URL || "http://localhost:5173";
  window.location.href = `${base}/auth/callback`;
}
