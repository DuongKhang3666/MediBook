/**
 * Socket.IO contracts (SYSTEM_DESIGN 7.1). Payload types are filled in during Phase 3.
 */
export const SocketNamespace = {
  BOOKING: '/booking',
  NOTIFICATIONS: '/notifications',
} as const;
export type SocketNamespace = (typeof SocketNamespace)[keyof typeof SocketNamespace];
