import type {
  CreatePaymentInput,
  CreatePaymentResponse,
  DemoSimulateInput,
  DemoSimulateResponse,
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
  /** DEMO gateway page: the user's choice; the API settles it through a signed callback. */
  simulateDemo: (input: DemoSimulateInput) =>
    apiFetch<DemoSimulateResponse>('/payments/demo/simulate', { method: 'POST', body: input }),
};

export const paymentKeys = {
  providers: ['payments', 'providers'] as const,
  detail: (id: string) => ['payments', id] as const,
};
