import { redirect } from "next/navigation";

/** The campaign dashboard shows every person, call and answer. This address only sends old links there. */
export default async function CampaignResultsMoved({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/campaigns/${encodeURIComponent(id)}/dashboard`);
}
