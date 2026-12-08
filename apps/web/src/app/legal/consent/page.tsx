import { LegalPage } from "../Legal";

export const metadata = { title: "Consent and call recording" };

export default function Consent() {
  return (
    <LegalPage title="Consent, recording and AI disclosure" updated="4 December 2026">
      <p>Plain-language guidance for businesses using calling agents.</p>
      <h2>What the person hears</h2>
      <p>Every recorded call says near the start that it may be recorded; the platform adds this if it is missing. The agent never claims to be human, and whenever a person asks, it says honestly that it is an AI assistant. Whether the opening line also says it is AI is the business's choice.</p>
      <h2>Your consent duty</h2>
      <ul>
        <li>Upload only numbers of people who have a relationship with you (for example parents of enrolled students or people who made an enquiry) and who would expect a call about that.</li>
        <li>Keep a record of how consent or the relationship was obtained. We keep your uploads and audit log, but we cannot know how you collected them.</li>
        <li>Do not use purchased or scraped lists.</li>
      </ul>
      <h2>Opt-out</h2>
      <p>If a person says do not call, stop calling or similar, the agent confirms politely, ends the call and the number is added to your do-not-call list. Numbers on the list are skipped in every campaign. Upload your existing do-not-call numbers under Contacts.</p>
      <h2>Calling hours</h2>
      <p>Outbound calls happen only between 9 am and 9 pm India time. You can narrow this window for a campaign but not widen it.</p>
      <h2>Recordings</h2>
      <p>Recordings and transcripts are visible to your team in Results. They are deleted after your retention period (set under Data and privacy). Do not share recordings outside your organisation without a reason a reasonable person would accept.</p>
    </LegalPage>
  );
}
