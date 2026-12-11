import { Prisma } from '@prisma/client';

/**
 * True for a unique violation (P2002). With `field`, only when the violated constraint involves
 * that column (Prisma reports `meta.target` as a column list or a constraint name).
 */
export function isUniqueViolation(err: unknown, field?: string): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false;
  if (!field) return true;
  const target: unknown = err.meta?.target;
  if (Array.isArray(target)) return target.some((t) => String(t).includes(field));
  if (typeof target === 'string') return target.includes(field);
  return false;
}
