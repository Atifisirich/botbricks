import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Refreshes the Supabase auth cookies on every request (server components cannot write cookies) and tags the request with
 * its method/path so getSession() can audit mutating requests made while a super admin impersonates a tenant.
 * It does NOT gate pages: getSession() redirects to /login, and public routes (shared dashboards, webhooks, /api) stay open.
 */
export async function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set("x-bb-method", req.method);   // always overwritten: a client cannot spoof it
  headers.set("x-bb-path", req.nextUrl.pathname);
  let res = NextResponse.next({ request: { headers } });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return res;
  if (!req.cookies.getAll().some(c => c.name.startsWith("sb-"))) return res;   // anonymous: nothing to refresh

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: list => {
        for (const { name, value } of list) req.cookies.set(name, value);
        res = NextResponse.next({ request: { headers } });
        for (const { name, value, options } of list) res.cookies.set(name, value, options);
      },
    },
  });
  await supabase.auth.getUser();   // validates the JWT with Supabase and rotates tokens when needed
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"] };
