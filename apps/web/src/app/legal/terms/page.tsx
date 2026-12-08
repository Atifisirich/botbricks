import Link from "next/link";
import { BRAND, COMPANY } from "@botbricks/config";
import { LegalPage } from "../Legal";

export const metadata = { title: "Terms of service" };

export default function Terms() {
  return (
    <LegalPage title="Terms of service" updated="7 December 2026">
      <p>These terms cover your use of {BRAND.name}. By using it you agree to them on behalf of your business.</p>
      <h2>The service</h2>
      <p>{BRAND.name} lets you build AI agents and run them on channels we have launched (today: calling). Features marked &quot;coming soon&quot; are not part of the service yet.</p>
      <h2>Plans and wallet</h2>
      <ul>
        <li>Plans are yearly and limit active agents, users and simultaneous calls.</li>
        <li>Calls are charged per started minute from your prepaid wallet. When the wallet is empty, calls stop.</li>
        <li>Prices exclude GST (18%), which is added on invoices. Refunds follow our <Link href="/legal/refunds" className="text-brand hover:underline">refunds and cancellation policy</Link>.</li>
      </ul>
      <h2>Your responsibilities</h2>
      <ul>
        <li>Call only people you have a lawful reason to call, and respect the do-not-call list and the 9 am to 9 pm calling window.</li>
        <li>Do not use agents to mislead, harass, collect card or OTP details, or give medical, legal or financial advice.</li>
        <li>Do not remove the recording notice from a call, and do not instruct an agent to claim it is a human.</li>
        <li>Keep your login and API keys safe. You are responsible for what happens under your account.</li>
      </ul>
      <h2>AI limits</h2>
      <p>AI agents can make mistakes. Review results before acting on them, especially for money, admissions or health.</p>
      <h2>Suspension and ending</h2>
      <p>We may suspend an account that breaks these terms or the law. You can export your data and request deletion at any time from Data and privacy.</p>
      <h2>Availability and liability</h2>
      <p>We aim for reliable service but do not promise that it will be uninterrupted. To the extent permitted by Indian law, {BRAND.name} is not liable for the outcome of calls, for decisions you make from their results, or for indirect losses. Nothing in these terms limits liability that cannot be limited by law.</p>
      <h2>Governing law</h2>
      <p>These terms are governed by the laws of India. Courts in India have exclusive jurisdiction, except where mandatory consumer protections apply.</p>
      <h2>Contact</h2>
      <p>{BRAND.name} is a unit of {COMPANY.legalName}. Write to {COMPANY.email} or call {COMPANY.phone}.</p>
    </LegalPage>
  );
}
