import { z } from 'zod';

export const paymentProviderSchema = z.enum(['VNPAY', 'MOMO', 'STRIPE']);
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
  /** VNPay / MoMo: redirect the browser here. */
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
