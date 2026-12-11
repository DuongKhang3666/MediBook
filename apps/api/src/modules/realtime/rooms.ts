/**
 * Room names (SYSTEM_DESIGN 7.1). `/booking` rooms are `doctor:{doctorId}:{yyyy-MM-dd}`
 * (`bookingRoom` in @medibook/shared); the ones below live in the `/notifications` namespace.
 */
export function userRoom(userId: string): string {
  return `user:${userId}`;
}

/** `doctorId` is DoctorProfile.id. */
export function doctorRoom(doctorId: string): string {
  return `doctor:${doctorId}`;
}
