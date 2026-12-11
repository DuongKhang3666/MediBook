import { createHmac } from 'node:crypto';
import { type Payment } from '@prisma/client';
import Stripe from 'stripe';
import { type AppConfigService } from '../../../../config/app-config.service';
import { type PrismaService } from '../../../../infra/prisma/prisma.service';
import { type AppointmentLifecycleService } from '../../../booking/appointment-lifecycle.service';
import { type Clock } from '../../../slots/clock';
import { PaymentReconcileService } from '../../payment-reconcile.service';
import { PaymentProvidersRegistry } from '../../payment-providers.registry';
import { type PaymentSettlementService } from '../../payment-settlement.service';
import { type PaymentJobsProducer } from '../../payment-jobs.producer';
import { type HttpFetch } from '../../http-fetch';
import { type DemoGateway } from '../demo/demo-gateway';
import { DemoAdapter } from '../demo/demo.adapter';
import { MomoAdapter } from '../momo/momo.adapter';
import { VnpayAdapter } from '../vnpay/vnpay.adapter';
import { mapIntentStatus, mapStripeEvent, stripeWebhookReply } from './stripe-mapping';
import { StripeAdapter } from './stripe.adapter';
import { STRIPE_API_VERSION } from './stripe.config';

const CONFIG = { secretKey: 'sk_test_unit', webhookSecret: 'whsec_unit_test_secret' };
// Real SDK instance: webhooks.* are local crypto, no network.
const sdk = new Stripe(CONFIG.secretKey, { apiVersion: STRIPE_API_VERSION });

function fakeClient() {
  const api = {
    paymentIntents: { create: jest.fn(), retrieve: jest.fn(), cancel: jest.fn() },
    refunds: { create: jest.fn(), list: jest.fn().mockResolvedValue({ data: [] }) },
    webhooks: sdk.webhooks,
  };
  return { api, client: api as unknown as Stripe };
}

const payment = {
  id: 'pay_1',
  appointmentId: 'appt_1',
  provider: 'STRIPE',
  status: 'PENDING',
  amount: 300000,
  currency: 'VND',
  txnRef: 'MBTXN1',
  providerTxnId: 'pi_123',
  payUrl: null,
  expiresAt: new Date('2026-12-11T03:00:00Z'),
  paidAt: null,
  refundedAmount: 0,
  failureReason: null,
  createdAt: new Date('2026-12-11T02:50:00Z'),
  updatedAt: new Date('2026-12-11T02:50:00Z'),
} as Payment;

const intent = (over: Partial<Stripe.PaymentIntent> = {}): Stripe.PaymentIntent =>
  ({
    id: 'pi_123',
    object: 'payment_intent',
    amount: 300000,
    amount_received: 300000,
    currency: 'vnd',
    status: 'succeeded',
    client_secret: 'pi_123_secret_abc',
    metadata: { paymentId: 'pay_1', txnRef: 'MBTXN1', appointmentId: 'appt_1' },
    last_payment_error: null,
    latest_charge: null,
    ...over,
  }) as Stripe.PaymentIntent;

function event(type: string, object: object, id = 'evt_1'): Stripe.Event {
  return {
    id,
    object: 'event',
    type,
    created: 1_765_000_000,
    data: { object },
  } as unknown as Stripe.Event;
}

function signed(payload: string, secret = CONFIG.webhookSecret) {
  return {
    body: Buffer.from(payload),
    headers: { 'stripe-signature': sdk.webhooks.generateTestHeaderString({ payload, secret }) },
  };
}

describe('Stripe webhook signature', () => {
  it('matches the documented scheme: v1 = HMAC-SHA256(secret, "{t}.{payload}") (fixed vector)', () => {
    const payload = '{"id":"evt_fixed","object":"event"}';
    const header = sdk.webhooks.generateTestHeaderString({
      payload,
      secret: 'whsec_fixed',
      timestamp: 1_700_000_000,
    });
    const v1 = createHmac('sha256', 'whsec_fixed')
      .update(`1700000000.${payload}`, 'utf8')
      .digest('hex');
    expect(header).toBe(`t=1700000000,v1=${v1}`);
  });

  it('accepts a correctly signed raw body and maps the event', () => {
    const adapter = new StripeAdapter(CONFIG, fakeClient().client);
    const raw = JSON.stringify(event('payment_intent.succeeded', intent()));
    const result = adapter.verifyCallback(signed(raw));
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.callback).toMatchObject({
        eventKey: 'evt_1',
        paymentId: 'pay_1',
        txnRef: 'MBTXN1',
        providerTxnId: 'pi_123',
        amount: 300000,
        outcome: 'SUCCEEDED',
      });
    }
  });

  it('rejects a wrong secret, a tampered body, a missing header and a parsed (non-raw) body', () => {
    const adapter = new StripeAdapter(CONFIG, fakeClient().client);
    const raw = JSON.stringify(event('payment_intent.succeeded', intent()));
    expect(adapter.verifyCallback(signed(raw, 'whsec_other')).valid).toBe(false);
    const tampered = signed(raw);
    tampered.body = Buffer.from(raw.replace('300000', '1'));
    expect(adapter.verifyCallback(tampered)).toEqual({
      valid: false,
      reason: 'BAD_SIGNATURE',
      payload: {},
    });
    expect(adapter.verifyCallback({ body: Buffer.from(raw), headers: {} }).valid).toBe(false);
    expect(
      adapter.verifyCallback({ body: JSON.parse(raw), headers: signed(raw).headers }).valid,
    ).toBe(false);
  });

  it('rejects a stale timestamp (replay outside the 5-minute tolerance)', () => {
    const adapter = new StripeAdapter(CONFIG, fakeClient().client);
    const payload = JSON.stringify(event('payment_intent.succeeded', intent()));
    const header = sdk.webhooks.generateTestHeaderString({
      payload,
      secret: CONFIG.webhookSecret,
      timestamp: Math.floor(Date.now() / 1000) - 3600,
    });
    expect(
      adapter.verifyCallback({
        body: Buffer.from(payload),
        headers: { 'stripe-signature': header },
      }).valid,
    ).toBe(false);
  });
});

describe('mapStripeEvent', () => {
  it('uses amount_received for success (VND zero-decimal: no x100)', () => {
    const cb = mapStripeEvent(
      event('payment_intent.succeeded', intent({ amount_received: 299999 })),
    );
    expect(cb.amount).toBe(299999);
    expect(cb.paidAt).toEqual(new Date(1_765_000_000 * 1000));
  });

  it('treats a non-VND currency as a malformed amount', () => {
    expect(
      mapStripeEvent(event('payment_intent.succeeded', intent({ currency: 'usd' }))).amount,
    ).toBeNull();
  });

  it('maps payment_failed with the decline code', () => {
    const cb = mapStripeEvent(
      event(
        'payment_intent.payment_failed',
        intent({
          status: 'requires_payment_method',
          amount_received: 0,
          last_payment_error: {
            type: 'card_error',
            code: 'card_declined',
            decline_code: 'insufficient_funds',
          } as Stripe.PaymentIntent.LastPaymentError,
        }),
      ),
    );
    expect(cb).toMatchObject({
      outcome: 'FAILED',
      amount: 300000,
      resultCode: 'insufficient_funds',
    });
  });

  it('maps charge.refunded by PaymentIntent id with the refunded total', () => {
    const cb = mapStripeEvent(
      event('charge.refunded', {
        id: 'ch_1',
        object: 'charge',
        payment_intent: 'pi_123',
        amount_refunded: 300000,
        currency: 'vnd',
      }),
    );
    expect(cb).toMatchObject({
      outcome: 'REFUNDED',
      paymentId: null,
      txnRef: null,
      providerTxnId: 'pi_123',
      amount: 300000,
    });
  });

  it('ignores other event types and intents that are not ours', () => {
    expect(mapStripeEvent(event('customer.created', { id: 'cus_1' })).outcome).toBe('IGNORED');
    expect(
      mapStripeEvent(event('payment_intent.succeeded', intent({ metadata: {} }))).outcome,
    ).toBe('IGNORED');
  });

  it('never stores payment-method details in the payload', () => {
    const cb = mapStripeEvent(event('payment_intent.succeeded', intent()));
    expect(Object.keys(cb.payload).sort()).toEqual(
      [
        'amount',
        'amountReceived',
        'currency',
        'id',
        'paymentId',
        'paymentIntent',
        'status',
        'type',
      ].sort(),
    );
  });
});

describe('mapIntentStatus', () => {
  it.each([
    ['requires_payment_method', 'PENDING', true],
    ['requires_confirmation', 'PENDING', true],
    ['requires_action', 'PENDING', true],
    ['requires_capture', 'PENDING', true],
    ['processing', 'PENDING', false],
    ['canceled', 'FAILED', undefined],
  ] as const)('%s -> %s (cancellable %s)', (status, state, cancellable) => {
    const s = mapIntentStatus(intent({ status, amount_received: 0 }));
    expect(s.state).toBe(state);
    expect(s.cancellable).toBe(cancellable);
  });

  it('succeeded -> SUCCEEDED, never cancellable; only succeeded refunds count as REFUNDED', () => {
    const pi = intent({
      latest_charge: { amount_refunded: 0, created: 1_765_000_100 } as Stripe.Charge,
    });
    const paid = mapIntentStatus(pi);
    expect(paid).toMatchObject({ state: 'SUCCEEDED', amount: 300000 });
    expect(paid.cancellable).toBeFalsy();
    const refund = (status: string, amount = 300000) => ({ status, amount }) as Stripe.Refund;
    expect(mapIntentStatus(pi, [refund('succeeded')]).state).toBe('REFUNDED');
    expect(mapIntentStatus(pi, [refund('pending')]).state).toBe('REFUND_PENDING');
    expect(mapIntentStatus(pi, [refund('requires_action')]).state).toBe('REFUND_PENDING');
    expect(mapIntentStatus(pi, [refund('failed')]).state).toBe('SUCCEEDED');
    expect(mapIntentStatus(pi, [refund('succeeded', 100000)]).state).toBe('SUCCEEDED');
  });

  it('maps refund.failed / charge.refund.updated(failed) to REFUND_FAILED; other updates ignored', () => {
    const refundObj = (status: string) => ({
      id: 're_1',
      object: 'refund',
      payment_intent: 'pi_123',
      amount: 300000,
      currency: 'vnd',
      status,
      failure_reason: status === 'failed' ? 'expired_or_canceled_card' : null,
    });
    expect(mapStripeEvent(event('refund.failed', refundObj('failed')))).toMatchObject({
      outcome: 'REFUND_FAILED',
      providerTxnId: 'pi_123',
      resultCode: 'expired_or_canceled_card',
    });
    expect(mapStripeEvent(event('charge.refund.updated', refundObj('failed'))).outcome).toBe(
      'REFUND_FAILED',
    );
    expect(mapStripeEvent(event('charge.refund.updated', refundObj('succeeded'))).outcome).toBe(
      'IGNORED',
    );
  });
});

describe('StripeAdapter API calls', () => {
  it('creates a VND PaymentIntent without redirects, idempotent on txnRef', async () => {
    const { api, client } = fakeClient();
    api.paymentIntents.create.mockResolvedValue(intent({ status: 'requires_payment_method' }));
    const adapter = new StripeAdapter(CONFIG, client);
    const result = await adapter.createPayment({
      payment,
      appointment: { id: 'appt_1', code: 'MB-ABC' },
      clientIp: '127.0.0.1',
      expiresAt: payment.expiresAt,
    });
    expect(result).toEqual({
      payUrl: null,
      clientSecret: 'pi_123_secret_abc',
      providerTxnId: 'pi_123',
    });
    expect(api.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 300000,
        currency: 'vnd',
        automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
        metadata: { paymentId: 'pay_1', txnRef: 'MBTXN1', appointmentId: 'appt_1' },
      }),
      { idempotencyKey: 'MBTXN1' },
    );
  });

  it('rejects an intent whose amount differs from the Payment', async () => {
    const { api, client } = fakeClient();
    api.paymentIntents.create.mockResolvedValue(intent({ amount: 3000 }));
    await expect(
      new StripeAdapter(CONFIG, client).createPayment({
        payment,
        appointment: { id: 'appt_1', code: 'MB-ABC' },
        clientIp: '127.0.0.1',
        expiresAt: payment.expiresAt,
      }),
    ).rejects.toThrow('unexpected intent');
  });

  it('refunds with idempotency key refund-{paymentId}; pending counts as accepted', async () => {
    const { api, client } = fakeClient();
    api.refunds.create.mockResolvedValue({ id: 're_1', status: 'pending' });
    const result = await new StripeAdapter(CONFIG, client).refund(payment, 300000, 'SLOT_CONFLICT');
    expect(result).toEqual({
      ok: true,
      pending: true,
      retryable: false,
      providerRefundId: 're_1',
      resultCode: 'pending',
    });
    expect(api.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: 'pi_123', amount: 300000 }),
      { idempotencyKey: 'refund-pay_1' },
    );
  });

  it('maps SDK errors: connection/5xx retryable, invalid request not', async () => {
    const { api, client } = fakeClient();
    const adapter = new StripeAdapter(CONFIG, client);
    api.refunds.create.mockRejectedValueOnce({ type: 'StripeConnectionError' });
    await expect(adapter.refund(payment, 1, 'x')).rejects.toMatchObject({ retryable: true });
    api.refunds.create.mockRejectedValueOnce({
      type: 'StripeInvalidRequestError',
      code: 'charge_already_refunded',
      statusCode: 400,
    });
    await expect(adapter.refund(payment, 1, 'x')).rejects.toMatchObject({ retryable: false });
  });

  it('queryTransaction: no intent id or resource_missing -> NOT_FOUND; foreign intent throws', async () => {
    const { api, client } = fakeClient();
    const adapter = new StripeAdapter(CONFIG, client);
    expect((await adapter.queryTransaction({ ...payment, providerTxnId: null })).state).toBe(
      'NOT_FOUND',
    );
    api.paymentIntents.retrieve.mockRejectedValueOnce({
      type: 'StripeInvalidRequestError',
      code: 'resource_missing',
      statusCode: 404,
    });
    expect((await adapter.queryTransaction(payment)).state).toBe('NOT_FOUND');
    api.paymentIntents.retrieve.mockResolvedValueOnce(
      intent({ metadata: { paymentId: 'someone_else' } }),
    );
    await expect(adapter.queryTransaction(payment)).rejects.toThrow('another payment');
  });

  it('is unavailable without config', () => {
    expect(new StripeAdapter(null, null).isConfigured()).toBe(false);
    expect(new StripeAdapter(CONFIG, fakeClient().client).isConfigured()).toBe(true);
  });

  it('maps acks to webhook replies', () => {
    expect(stripeWebhookReply('OK')).toEqual({ status: 200 });
    expect(stripeWebhookReply('ALREADY_PROCESSED')).toEqual({ status: 200 });
    expect(stripeWebhookReply('NOT_FOUND')).toEqual({ status: 200 });
    expect(stripeWebhookReply('INVALID_SIGNATURE')).toMatchObject({ status: 400 });
    expect(stripeWebhookReply('INVALID_AMOUNT')).toMatchObject({ status: 400 });
    expect(stripeWebhookReply('RATE_LIMITED')).toMatchObject({ status: 429 });
    expect(stripeWebhookReply('ERROR')).toMatchObject({ status: 500 });
  });
});

describe('reconcile cancel rules (cancelIfAbandoned)', () => {
  function setup(status: Stripe.PaymentIntent.Status) {
    const { api, client } = fakeClient();
    api.paymentIntents.retrieve.mockResolvedValue(intent({ status }));
    api.paymentIntents.cancel.mockResolvedValue(intent({ status: 'canceled' }));
    const fetchStub = jest.fn() as unknown as HttpFetch;
    const registry = new PaymentProvidersRegistry(
      new VnpayAdapter(null, fetchStub),
      new MomoAdapter(null, fetchStub),
      new StripeAdapter(CONFIG, client),
      new DemoAdapter(null, {} as DemoGateway),
    );
    const settlement = { settle: jest.fn().mockResolvedValue({ kind: 'APPLIED' }) };
    const prisma = { payment: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
    const service = new PaymentReconcileService(
      prisma as unknown as PrismaService,
      {} as AppConfigService,
      { now: () => new Date('2026-12-11T03:20:00Z') } as Clock,
      registry,
      settlement as unknown as PaymentSettlementService,
      {} as AppointmentLifecycleService,
      {} as PaymentJobsProducer,
    );
    return { api, service, settlement, prisma };
  }
  const expired = { ...payment, status: 'EXPIRED' } as Payment;

  it.each(['requires_payment_method', 'requires_action', 'requires_confirmation'] as const)(
    'cancels an abandoned intent in %s',
    async (status) => {
      const { api, service, prisma } = setup(status);
      await expect(service.cancelIfAbandoned(expired)).resolves.toBe('CANCELLED');
      expect(api.paymentIntents.cancel).toHaveBeenCalledWith('pi_123', {
        cancellation_reason: 'abandoned',
      });
      // Marked (conditionally) so it is never queried again.
      expect(prisma.payment.updateMany).toHaveBeenCalledWith({
        where: { id: 'pay_1', status: { in: ['EXPIRED', 'FAILED'] } },
        data: { failureReason: 'STRIPE_CANCELED' },
      });
    },
  );

  it('never cancels a succeeded intent: settles it like a webhook instead', async () => {
    const { api, service, settlement, prisma } = setup('succeeded');
    await expect(service.cancelIfAbandoned(expired)).resolves.toBe('SETTLED');
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(api.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(settlement.settle).toHaveBeenCalledWith(
      'pay_1',
      expect.objectContaining({ outcome: 'SUCCEEDED', amount: 300000 }),
    );
  });

  it('leaves a processing intent for the next run (not marked)', async () => {
    const { api, service, prisma } = setup('processing');
    await expect(service.cancelIfAbandoned(expired)).resolves.toBe('SKIPPED');
    expect(api.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
  });

  it('an already canceled intent is marked VOID without calling cancel', async () => {
    const { api, service, prisma } = setup('canceled');
    await expect(service.cancelIfAbandoned(expired)).resolves.toBe('VOID');
    expect(api.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(prisma.payment.updateMany).toHaveBeenCalledTimes(1);
  });
});
