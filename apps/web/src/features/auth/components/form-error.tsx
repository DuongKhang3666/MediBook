import { ApiError } from '@/lib/api-client';
import { getErrorMessage, NETWORK_ERROR_MESSAGE } from '@/lib/error-messages';

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.code === 'NETWORK_ERROR' ? NETWORK_ERROR_MESSAGE : getErrorMessage(error.code);
  }
  return getErrorMessage(undefined);
}

export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
    >
      {describeError(error)}
    </div>
  );
}
