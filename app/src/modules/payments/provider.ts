// Payment provider abstraction. The business logic only talks to this interface, so a
// test-mode provider (for example iyzico or Stripe test mode) can be added later.
import { env } from "../../config/env.js";
import type { Payment } from "../../db/schema.js";

export type CheckoutSession = { providerRef: string; checkoutUrl: string };

export interface PaymentProvider {
  readonly name: string;
  createCheckout(payment: Pick<Payment, "id" | "amountKurus" | "currency">): Promise<CheckoutSession>;
  /** Called inside the refund transaction. The mock provider moves no money. */
  refund(payment: Pick<Payment, "id" | "providerRef" | "amountKurus">): Promise<void>;
}

export const mockProvider: PaymentProvider = {
  name: "mock",
  async createCheckout(payment) {
    return {
      providerRef: `mock_${payment.id}`,
      checkoutUrl: `${env.FRONTEND_ORIGIN}/checkout/mock/${payment.id}`,
    };
  },
  async refund() {
    // Nothing to do: a mock refund is only a state change in our database.
  },
};

export function paymentProvider(): PaymentProvider {
  return mockProvider;
}
