import Link from "next/link";
import { googleAction, signupAction } from "@/app/auth/actions";
import { safeNext } from "@/lib/auth/action";
import BusinessFields from "@/lib/auth/BusinessFields";
import { AuthCard, Field, Flash, GoogleButton, btn, one, type SP } from "@/lib/auth/ui";

export const dynamic = "force-dynamic";

export default async function SignupPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams; const next = safeNext(one(sp.next));
  const joining = next.startsWith("/invite/");
  return (
    <AuthCard wide title={joining ? "Create your account to join" : "Create your BotBricks account"}
      subtitle={joining ? "Use the email address the invitation was sent to." : "Already use another of our apps with this email? Enter the same password and we will just add BotBricks."}>
      <Flash error={one(sp.error)} ok={one(sp.ok)} />
      <GoogleButton action={googleAction} next={next} label="Sign up with Google" />
      <form action={signupAction} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <Field label="Your name" name="fullName" autoComplete="name" />
        <Field label="Email" name="email" type="email" required autoComplete="email" />
        <Field label="Password" name="password" type="password" required minLength={8} autoComplete="new-password" hint="At least 8 characters." />
        {!joining && <BusinessFields />}
        <button className={`${btn} w-full py-3`}>{joining ? "Create account" : "Create account and business"}</button>
      </form>
      <p className="mt-4 text-sm">Already registered? <Link href={`/login?next=${encodeURIComponent(next)}`} className="font-semibold text-brand hover:underline">Sign in</Link></p>
    </AuthCard>
  );
}
