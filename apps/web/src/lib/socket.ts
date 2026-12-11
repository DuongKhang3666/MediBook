import { ErrorCode, SocketNamespace } from '@medibook/shared';
import { io, type Socket } from 'socket.io-client';
import { getAccessToken, refreshSession } from './api-client';

/**
 * Socket.IO clients (SYSTEM_DESIGN 7). One socket per namespace for the whole tab; both share a
 * single WebSocket connection (same Manager). Websocket transport only: the API runs without
 * sticky sessions. Browser-only: call from effects or event handlers, never during render on
 * the server.
 */
const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL ?? 'http://localhost:4000';

/** Minimum gap between token refreshes triggered by rejected handshakes (avoids a loop). */
const REFRESH_RETRY_GAP_MS = 30_000;

let bookingSocket: Socket | null = null;
let notificationsSocket: Socket | null = null;
let lastHandshakeRefresh = 0;
/** Reconnect deferred until the refresh throttle gap ends (at most one pending). */
let deferredReconnect: ReturnType<typeof setTimeout> | null = null;

/** `/booking`: public, connects immediately. Subscribe with `booking:subscribe`. */
export function getBookingSocket(): Socket {
  if (!bookingSocket) {
    const socket = io(`${SOCKET_URL}${SocketNamespace.BOOKING}`, {
      transports: ['websocket'],
    });
    socket.on('connect_error', (err) => retryAfterThrottle(socket, err, () => true));
    bookingSocket = socket;
  }
  return bookingSocket;
}

/**
 * `/notifications`: needs the access token, which the server checks only at the handshake.
 * `auth` is a callback, so every (re)connection presents the current in-memory token. Does not
 * connect by itself: call `connectNotifications()` once signed in.
 */
export function getNotificationsSocket(): Socket {
  if (!notificationsSocket) {
    const socket = io(`${SOCKET_URL}${SocketNamespace.NOTIFICATIONS}`, {
      transports: ['websocket'],
      autoConnect: false,
      auth: (cb) => cb({ token: getAccessToken() }),
    });
    socket.on('connect_error', (err) => {
      // The server rejects expired/revoked tokens; socket.io does not retry those by itself.
      if (err.message === ErrorCode.UNAUTHORIZED) void reconnectWithFreshToken(socket);
      retryAfterThrottle(socket, err, () => getAccessToken() !== null);
    });
    notificationsSocket = socket;
  }
  return notificationsSocket;
}

export function connectNotifications(): void {
  if (!getAccessToken()) return;
  const socket = getNotificationsSocket();
  if (!socket.connected) socket.connect();
}

/** On sign-out, or before reconnecting as another user. */
export function disconnectNotifications(): void {
  clearDeferredReconnect();
  notificationsSocket?.disconnect();
}

/** After sign-in or a token change: re-handshake with the current token. */
export function reconnectNotifications(): void {
  disconnectNotifications();
  connectNotifications();
}

/** Upper bound for the server's Retry-After, so a bad value never parks the socket for long. */
const MAX_THROTTLE_WAIT_MS = 60_000;
const throttleTimers = new WeakMap<Socket, ReturnType<typeof setTimeout>>();

/**
 * The server rejects handshakes over its per-IP connection limit with TOO_MANY_REQUESTS
 * (`data.retryAfterSeconds`); socket.io does not retry a middleware rejection by itself, so try
 * again once the window has passed, with jitter so tabs behind one IP do not retry together.
 */
function retryAfterThrottle(socket: Socket, err: Error, canConnect: () => boolean): void {
  if (err.message !== ErrorCode.TOO_MANY_REQUESTS || throttleTimers.has(socket)) return;
  const data = (err as Error & { data?: { retryAfterSeconds?: unknown } }).data;
  const seconds = typeof data?.retryAfterSeconds === 'number' ? data.retryAfterSeconds : 10;
  const wait = Math.min(Math.max(seconds, 1) * 1000, MAX_THROTTLE_WAIT_MS) + Math.random() * 2000;
  throttleTimers.set(
    socket,
    setTimeout(() => {
      throttleTimers.delete(socket);
      if (canConnect() && !socket.connected) socket.connect();
    }, wait),
  );
}

async function reconnectWithFreshToken(socket: Socket): Promise<void> {
  const now = Date.now();
  const wait = lastHandshakeRefresh + REFRESH_RETRY_GAP_MS - now;
  if (wait > 0) {
    // Throttled: retry once the gap ends. If the handshake is rejected again, the next
    // connect_error falls outside the gap and refreshes the token.
    deferredReconnect ??= setTimeout(() => {
      deferredReconnect = null;
      if (getAccessToken() && !socket.connected) socket.connect();
    }, wait);
    return;
  }
  lastHandshakeRefresh = now;
  try {
    const session = await refreshSession();
    if (session) socket.connect();
  } catch {
    // Offline: the next successful API call refreshes the token; the UI reconnects then.
  }
}

function clearDeferredReconnect(): void {
  if (deferredReconnect) clearTimeout(deferredReconnect);
  deferredReconnect = null;
}

/** Test-only: forget the singletons. */
export function resetSocketsForTests(): void {
  clearDeferredReconnect();
  bookingSocket?.disconnect();
  notificationsSocket?.disconnect();
  bookingSocket = null;
  notificationsSocket = null;
  lastHandshakeRefresh = 0;
}
