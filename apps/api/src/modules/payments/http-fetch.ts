import { type Provider } from '@nestjs/common';

/** Outbound HTTP for gateway APIs; tests replace it so no request leaves the machine. */
export const HTTP_FETCH = Symbol('HTTP_FETCH');
export type HttpFetch = typeof fetch;

export const httpFetchProvider: Provider = {
  provide: HTTP_FETCH,
  useValue: ((input, init) => fetch(input, init)) satisfies HttpFetch,
};

/** Gateway API calls give up after this long (the job / reconcile run retries later). */
export const GATEWAY_TIMEOUT_MS = 10_000;
