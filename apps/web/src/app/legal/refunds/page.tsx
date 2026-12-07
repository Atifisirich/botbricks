import { BRAND, COMPANY } from "@botbricks/config";
import { LegalPage } from "../Legal";

export const metadata = { title: "Refunds and cancellation" };

export default function Refunds() {
  return (
    <LegalPage title="Refunds and cancellation" updated="7 December 2026">
      <p>This covers payments made to {BRAND.name} for yearly plans, add-ons and wallet top-ups.</p>
      <h2>How you receive what you pay for</h2>
      <p>Everything is delivered online; nothing is shipped. A plan, add-on or wallet top-up appears in your workspace once your payment is confirmed.</p>
      <h2>Cancelling</h2>
      <p>You can stop using the service or stop your campaigns at any time. Cancelling does not by itself refund money already paid.</p>
      <h2>Refunds</h2>
      <p>Yearly plans, add-ons and wallet money are not refunded, except in these cases:</p>
      <ul>
        <li>You paid twice, or paid too much: the extra amount is refunded.</li>
        <li>You paid and the plan or wallet money was not added to your workspace: the payment is refunded.</li>
        <li>We stop offering the service: your unused wallet balance is refunded.</li>
        <li>The law requires a refund.</li>
      </ul>
      <p>Charges for calls already made are not refunded. If you think a bill is wrong, tell us within 15 days and we will correct any error.</p>
      <h2>How to ask, and how long it takes</h2>
      <p>Write to {COMPANY.email} or call {COMPANY.phone} with your business name, invoice number and payment reference. An approved refund is sent to the account or card you paid from within 7 working days. Your bank may take longer to show it.</p>
    </LegalPage>
  );
}
