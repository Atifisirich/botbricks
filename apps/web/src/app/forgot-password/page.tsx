import Link from "next/link";
import { forgotPasswordAction } from "@/app/auth/actions";
import { AuthCard, Field, Flash, btn, one, type SP } from "@/lib/auth/ui";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  return (
    <AuthCard title="Reset your password" subtitle="We will email you a link to choose a new one.">
      <Flash error={one(sp.error)} ok={one(sp.ok)} />
      <form action={forgotPasswordAction} className="space-y-3">
        <Field label="Email" name="email" type="email" required autoComplete="email" />
        <button className={`${btn} w-full`}>Send reset link</button>
      </form>
      <p className="mt-4 text-sm"><Link href="/login" className="text-brand underline">Back to sign in</Link></p>
    </AuthCard>
  );
}
