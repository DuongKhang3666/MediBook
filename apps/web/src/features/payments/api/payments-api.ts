import type {
  CreatePaymentInput,
  CreatePaymentResponse,
  Payment,
  PaymentProvidersResponse,
} from '@medibook/shared';
import { apiFetch } from '@/lib/api-client';

export const paymentsApi = {
  providers: async () =>
    (await apiFetch<PaymentProvidersResponse>('/payments/providers')).providers,
  create: (input: CreatePaymentInput) =>
    apiFetch<CreatePaymentResponse>('/payments', { method: 'POST', body: input }),
  get: (id: string) => apiFetch<Payment>(`/payments/${encodeURIComponent(id)}`),
  /** Signature check of the gateway's return query; the status comes from the DB (display only). */
  verifyVnpayReturn: (rawQuery: string) =>
    apiFetch<Payment>(`/payments/vnpay/verify-return?${rawQuery}`),
  verifyMomoReturn: (rawQuery: string) =>
    apiFetch<Payment>(`/payments/momo/verify-return?${rawQuery}`),
};

export const paymentKeys = {
  providers: ['payments', 'providers'] as const,
  detail: (id: string) => ['payments', id] as const,
};
