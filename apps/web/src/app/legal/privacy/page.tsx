import { BRAND, COMPANY } from "@botbricks/config";
import { LegalPage } from "../Legal";

export const metadata = { title: "Privacy policy" };

export default function Privacy() {
  return (
    <LegalPage title="Privacy policy" updated="8 December 2026">
      <p>This explains what personal data {BRAND.name} handles, why, and what you can do about it. It is written to follow India&apos;s Digital Personal Data Protection Act, 2023 (DPDP).</p>
      <h2>Who is responsible</h2>
      <p>For the contacts you upload and the calls your agents make, <strong>you (the business) decide why and how the data is used and {BRAND.name} processes it on your behalf</strong>. For your own account details and billing, {BRAND.name} is responsible.</p>
      <h2>What we handle</h2>
      <ul>
        <li>Account data: your name, email, role, business name, GSTIN and address.</li>
        <li>Contact data you upload: names, phone numbers and fields such as student name or fee due.</li>
        <li>Call data: recordings, transcripts, summaries and the answers your agent collected.</li>
        <li>Billing data: invoices, payments and wallet history. Card details are handled by Razorpay and never stored by us.</li>
        <li>Usage and audit logs: who did what and when.</li>
      </ul>
      <h2>WhatsApp and Meta</h2>
      <p>If you connect a WhatsApp number, Meta gives us your WhatsApp account ID, phone number ID, number, message templates and an access token for that account, and sends us the messages and delivery reports for that number, including the sender&apos;s number and profile name. We use them only to send and answer your messages and show them to your team. We do not sell them, use them for advertising or share them with other businesses. Message text goes to our AI model provider so your agent can reply.</p>
      <p>To stop, press Disconnect under Settings, Integrations (this deletes the stored token), or remove {BRAND.name} in your Meta Business settings. To have your WhatsApp data deleted, ask from the Data and privacy page or write to {COMPANY.email}.</p>
      <h2>Why</h2>
      <p>To run your agents and campaigns, show results, bill you, keep the service secure and meet legal duties. We do not sell personal data or use your contacts for advertising.</p>
      <h2>Who else sees it</h2>
      <p>Service providers that run the product: hosting and database, voice and speech providers (for example Sarvam), telephony, Razorpay for payments and an AI model provider for dashboards and extraction. They may only use data to provide their service.</p>
      <h2>How long we keep it</h2>
      <p>Recordings and transcripts are deleted after the retention period your admin chooses (default 365 days). Invoices and payment records are kept as tax law requires. Audit logs are kept to protect your account.</p>
      <h2>Your rights</h2>
      <ul>
        <li>Download a copy of your business data from Data and privacy (ZIP or JSON).</li>
        <li>Ask for your business data to be deleted from the same page. A platform administrator reviews and carries it out.</li>
        <li>A person who was called can ask the business to correct or delete their data, or to stop calling them. Tell the agent on the call or contact the business.</li>
        <li>You may complain to the Data Protection Board of India if you are not satisfied.</li>
      </ul>
      <h2>Security</h2>
      <p>Data is separated per business and protected by access rules in the database. Connections are encrypted. Staff access is logged.</p>
      <h2>Contact</h2>
      <p>For questions or complaints about your data, write to {COMPANY.email} or call {COMPANY.phone}. {BRAND.name} is a unit of {COMPANY.legalName}, {COMPANY.address}.</p>
    </LegalPage>
  );
}
