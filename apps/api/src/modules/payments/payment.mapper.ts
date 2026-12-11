import { type Payment as PaymentDto } from '@medibook/shared';
import { type Payment } from '@prisma/client';

/** DB row -> `paymentSchema`. Never exposes txnRef, payUrl or provider ids. */
export function toPaymentDto(p: Payment): PaymentDto {
  return {
    id: p.id,
    appointmentId: p.appointmentId,
    provider: p.provider,
    status: p.status,
    amount: p.amount,
    paidAt: p.paidAt ? p.paidAt.toISOString() : null,
    failureReason: p.failureReason,
    createdAt: p.createdAt.toISOString(),
  };
}
