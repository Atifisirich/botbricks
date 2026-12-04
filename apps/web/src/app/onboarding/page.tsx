import { redirect } from "next/navigation";
import { onboardingAction, logoutAction } from "@/app/auth/actions";
import BusinessFields from "@/lib/auth/BusinessFields";
import { AuthCard, Flash, btn, btnGhost, one, type SP } from "@/lib/auth/ui";
import { getOptionalUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** For signed-in users with no business yet (including people who already use another app on the same login), or adding another business. */
export default async function OnboardingPage({ searchParams }: { searchParams: SP }) {
  const user = await getOptionalUser();
  if (!user) redirect("/login?next=/onboarding");
  const sp = await searchParams;
  return (
    <AuthCard wide title="Set up your business" subtitle={`Signed in as ${user.email}. Tell us about your business to get started.`}>
      <Flash error={one(sp.error)} ok={one(sp.ok)} />
      <form action={onboardingAction} className="space-y-3">
        <BusinessFields />
        <button className={`${btn} w-full`}>Create business</button>
      </form>
      <form action={logoutAction} className="mt-3"><button className={`${btnGhost} w-full`}>Sign out</button></form>
    </AuthCard>
  );
}
