import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/** Supabase client bound to the request cookies (server components, server actions, route handlers). Uses the ANON key only. */
export async function supabaseServer() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY).");
  const store = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => store.getAll(),
      // Server components cannot set cookies; middleware refreshes the session there. Actions/route handlers can.
      setAll: list => { try { for (const { name, value, options } of list) store.set(name, value, options); } catch { /* read-only context */ } },
    },
  });
}
