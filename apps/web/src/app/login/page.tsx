import Link from "next/link";
import { loginAction } from "@/app/auth/actions";
import { safeNext } from "@/lib/auth/action";
import { AuthCard, Field, Flash, btn, one, type SP } from "@/lib/auth/ui";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams; const next = safeNext(one(sp.next));
  return (
    <AuthCard title="Sign in to BotBricks">
      <Flash error={one(sp.error)} ok={one(sp.ok)} />
      <form action={loginAction} className="space-y-3">
        <input type="hidden" name="next" value={next} />
        <Field label="Email" name="email" type="email" required autoComplete="email" />
        <Field label="Password" name="password" type="password" required autoComplete="current-password" />
        <button className={`${btn} w-full`}>Sign in</button>
      </form>
      <div className="mt-4 flex justify-between text-sm">
        <Link href="/forgot-password" className="text-brand underline">Forgot password?</Link>
        <Link href={`/signup?next=${encodeURIComponent(next)}`} className="text-brand underline">Create an account</Link>
      </div>
    </AuthCard>
  );
}
