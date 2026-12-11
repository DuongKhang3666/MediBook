'use client';

import { type Payment, type PaymentUpdatedPayload, SocketEvent } from '@medibook/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { getNotificationsSocket } from '@/lib/socket';
import { paymentsApi } from '../api/payments-api';

const POLL_MS = 2000;
const POLL_FOR_MS = 60_000;

export type ReturnSource =
  | { kind: 'vnpay'; rawQuery: string }
  | { kind: 'momo'; rawQuery: string }
  | { kind: 'payment'; paymentId: string }
  | { kind: 'invalid' };

/** Decides how to look the payment up from the URL the gateway sent the user back to. */
export function returnSourceFrom(search: string): ReturnSource {
  const raw = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(raw);
  if (params.has('vnp_TxnRef') && params.has('vnp_SecureHash'))
    return { kind: 'vnpay', rawQuery: raw };
  const isMomo =
    ['partnerCode', 'orderId', 'resultCode', 'signature'].every((k) => params.has(k)) &&
    ![...params.keys()].some((k) => k.startsWith('vnp_'));
  if (isMomo) return { kind: 'momo', rawQuery: raw };
  const paymentId = params.get('paymentId');
  if (paymentId && /^[\w-]{1,40}$/.test(paymentId)) return { kind: 'payment', paymentId };
  return { kind: 'invalid' };
}

/**
 * Result page state (SYSTEM_DESIGN 13.3): the outcome comes from the API (IPN-driven), never from
 * the query string. Listens for `payment:updated` and also polls every 2s for up to 60s, in case the
 * IPN arrives after the redirect.
 */
export function usePaymentResult(source: ReturnSource) {
  const queryClient = useQueryClient();
  const [startedAt] = useState(() => Date.now());
  const key = ['payments', 'result', source] as const;

  const query = useQuery({
    queryKey: key,
    enabled: source.kind !== 'invalid',
    queryFn: (): Promise<Payment> =>
      source.kind === 'vnpay'
        ? paymentsApi.verifyVnpayReturn(source.rawQuery)
        : source.kind === 'momo'
          ? paymentsApi.verifyMomoReturn(source.rawQuery)
          : paymentsApi.get((source as { paymentId: string }).paymentId),
    retry: false,
    refetchInterval: (q) =>
      q.state.data?.status === 'PENDING' && Date.now() - startedAt < POLL_FOR_MS ? POLL_MS : false,
  });

  const paymentId = query.data?.id;
  useEffect(() => {
    if (!paymentId) return;
    const socket = getNotificationsSocket();
    const onUpdate = (p: PaymentUpdatedPayload) => {
      if (p.paymentId === paymentId) void queryClient.invalidateQueries({ queryKey: key });
    };
    socket.on(SocketEvent.PAYMENT_UPDATED, onUpdate);
    return () => {
      socket.off(SocketEvent.PAYMENT_UPDATED, onUpdate);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key is derived from source
  }, [paymentId, queryClient]);

  const timedOut = query.data?.status === 'PENDING' && Date.now() - startedAt >= POLL_FOR_MS;
  return { ...query, timedOut };
}
