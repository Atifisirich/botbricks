import type { AuthUser } from "./identity";

/**
 * Where the signed-in user comes from. In the app it is Supabase (JWT verified with supabase.auth.getUser(), a network
 * call to Supabase, NOT just decoding the cookie). Tests inject a resolver and never touch Supabase.
 */
export type UserResolver = () => Promise<AuthUser | null>;
const g = globalThis as unknown as { __bbUserResolver?: UserResolver | null };
export const setUserResolver = (r: UserResolver | null) => { g.__bbUserResolver = r; };

export const supabaseConfigured = () => !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

/** Map a Supabase auth user to ours. */
export function toAuthUser(u: { id: string; email?: string | null; email_confirmed_at?: string | null; confirmed_at?: string | null; user_metadata?: Record<string, unknown> | null }): AuthUser {
  const md = (u.user_metadata ?? {}) as Record<string, unknown>;
  return {
    id: u.id, email: (u.email ?? "").toLowerCase(), emailConfirmed: !!(u.email_confirmed_at ?? u.confirmed_at),
    fullName: typeof md.full_name === "string" ? md.full_name : null, metadata: md,
  };
}

export async function currentUser(): Promise<AuthUser | null> {
  if (g.__bbUserResolver) return g.__bbUserResolver();
  if (!supabaseConfigured()) return null;
  const { supabaseServer } = await import("./supabase");
  const sb = await supabaseServer();
  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) return null;
  return toAuthUser(data.user);
}
