import { z } from 'zod';

export const paymentProviderSchema = z.enum(['VNPAY', 'MOMO', 'STRIPE', 'DEMO']);
export const paymentStatusSchema = z.enum([
  'PENDING',
  'SUCCEEDED',
  'FAILED',
  'EXPIRED',
  'REFUND_PENDING',
  'REFUNDED',
]);

/** POST /payments (SYSTEM_DESIGN 12.2). Each call creates a new Payment with a fresh txnRef. */
export const createPaymentSchema = z.object({
  appointmentId: z.string().min(1).max(40),
  provider: paymentProviderSchema,
});
export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;

export const createPaymentResponseSchema = z.object({
  paymentId: z.string(),
  provider: paymentProviderSchema,
  /** VNPay / MoMo / DEMO: redirect the browser here. */
  payUrl: z.string().nullable(),
  /** Stripe: confirm with the Payment Element. */
  clientSecret: z.string().nullable(),
  /** ISO; equals the appointment's holdExpiresAt. */
  expiresAt: z.string(),
});
export type CreatePaymentResponse = z.infer<typeof createPaymentResponseSchema>;

/** GET /payments/:id and return-URL verification: state comes from the DB, never the URL. */
export const paymentSchema = z.object({
  id: z.string(),
  appointmentId: z.string(),
  provider: paymentProviderSchema,
  status: paymentStatusSchema,
  /** VND */
  amount: z.number().int(),
  paidAt: z.string().nullable(),
  failureReason: z.string().nullable(),
  createdAt: z.string(),
});
export type Payment = z.infer<typeof paymentSchema>;

/** Which gateways the server has credentials for (GET /payments/providers). */
export const paymentProvidersResponseSchema = z.object({
  providers: z.array(paymentProviderSchema),
});
export type PaymentProvidersResponse = z.infer<typeof paymentProvidersResponseSchema>;

/** Outcome a user picks on the simulated gateway page (DEMO only). */
export const demoPaymentOutcomeSchema = z.enum(['SUCCESS', 'FAILED', 'CANCELLED']);
export type DemoPaymentOutcome = z.infer<typeof demoPaymentOutcomeSchema>;

/**
 * POST /payments/demo/simulate (only when PAYMENT_DEMO_ENABLED). `sig` is the HMAC the
 * server put in the demo payUrl; the server then sends itself a signed callback through
 * the normal settlement path, so the status still changes only via a verified callback.
 */
export const demoSimulateSchema = z.object({
  txnRef: z.string().min(1).max(64),
  outcome: demoPaymentOutcomeSchema,
  sig: z.string().regex(/^[0-9a-f]{64}$/),
});
export type DemoSimulateInput = z.infer<typeof demoSimulateSchema>;

export const demoSimulateResponseSchema = z.object({
  /** Where the browser goes next (/booking/result?...): display only. */
  returnUrl: z.string(),
});
export type DemoSimulateResponse = z.infer<typeof demoSimulateResponseSchema>;
