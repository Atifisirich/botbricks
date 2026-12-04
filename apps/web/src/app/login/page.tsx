import Link from "next/link";
import { googleAction, loginAction } from "@/app/auth/actions";
import { safeNext } from "@/lib/auth/action";
import { AuthCard, Field, Flash, GoogleButton, btn, one, type SP } from "@/lib/auth/ui";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams; const next = safeNext(one(sp.next));
  return (
    <AuthCard title="Welcome back" subtitle="Sign in to your BotBricks workspace.">
      <Flash error={one(sp.error)} ok={one(sp.ok)} />
      <GoogleButton action={googleAction} next={next} label="Continue with Google" />
      <form action={loginAction} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <Field label="Email" name="email" type="email" required autoComplete="email" />
        <Field label="Password" name="password" type="password" required autoComplete="current-password" />
        <button className={`${btn} w-full py-3`}>Sign in</button>
      </form>
      <div className="mt-4 flex justify-between text-sm">
        <Link href="/forgot-password" className="font-semibold text-brand hover:underline">Forgot password?</Link>
        <Link href={`/signup?next=${encodeURIComponent(next)}`} className="font-semibold text-brand hover:underline">Create an account</Link>
      </div>
    </AuthCard>
  );
}
