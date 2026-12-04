/** Payment layer behind an adapter so Razorpay can be swapped (spec 6.4). */
export interface ProviderPayment {
  id: string; orderId: string | null; amountPaise: number; currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
}
export interface PaymentProvider {
  readonly name: string;
  /** True when keys are test-mode (UI shows a banner). */
  readonly isTest: boolean;
  /** Public key id handed to Checkout in the browser. */
  readonly publicKey: string;
  createOrder(i: { amountPaise: number; receipt: string; notes: Record<string, string> }): Promise<{ id: string }>;
  fetchPayment(paymentId: string): Promise<ProviderPayment>;
  /** For an authorized payment the account does not auto-capture. */
  capture(paymentId: string, amountPaise: number): Promise<ProviderPayment>;
  /** Signature Checkout returns to the browser: HMAC(orderId|paymentId). */
  verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean;
  /** rawBody must be exactly the bytes received, before any parsing. */
  verifyWebhookSignature(rawBody: string, signature: string): boolean;
}
