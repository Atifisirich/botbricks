import { resetPasswordAction } from "@/app/auth/actions";
import { AuthCard, Field, Flash, btn, one, type SP } from "@/lib/auth/ui";

export const dynamic = "force-dynamic";

/** Reached from the emailed link via /auth/callback, which signs the user in with a recovery session first. */
export default async function ResetPasswordPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  return (
    <AuthCard title="Choose a new password">
      <Flash error={one(sp.error)} ok={one(sp.ok)} />
      <form action={resetPasswordAction} className="space-y-3">
        <Field label="New password" name="password" type="password" required minLength={8} autoComplete="new-password" />
        <Field label="Confirm new password" name="confirm" type="password" required minLength={8} autoComplete="new-password" />
        <button className={`${btn} w-full`}>Update password</button>
      </form>
    </AuthCard>
  );
}
