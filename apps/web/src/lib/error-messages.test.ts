import { ErrorCode } from '@medibook/shared';
import { describe, expect, it } from 'vitest';

import { errorMessages, getErrorMessage, NETWORK_ERROR_MESSAGE } from './error-messages';

describe('errorMessages', () => {
  it.each(Object.values(ErrorCode))('has a non-empty message for %s', (code) => {
    expect(errorMessages[code].trim().length).toBeGreaterThan(0);
  });

  it('returns the message for a known code', () => {
    expect(getErrorMessage(ErrorCode.INVALID_CREDENTIALS)).toBe('Email hoặc mật khẩu không đúng.');
  });
});

describe('getErrorMessage', () => {
  it('returns the fallback for an unknown code', () => {
    expect(getErrorMessage('SOMETHING_NEW', 'Lỗi tùy chỉnh')).toBe('Lỗi tùy chỉnh');
  });

  it('returns the INTERNAL_ERROR message for an unknown code without fallback', () => {
    expect(getErrorMessage('SOMETHING_NEW')).toBe(errorMessages.INTERNAL_ERROR);
  });

  it('does not treat prototype keys as known codes', () => {
    expect(getErrorMessage('toString')).toBe(errorMessages.INTERNAL_ERROR);
  });

  it('returns the INTERNAL_ERROR message for undefined or null', () => {
    expect(getErrorMessage(undefined)).toBe(errorMessages.INTERNAL_ERROR);
    expect(getErrorMessage(null)).toBe(errorMessages.INTERNAL_ERROR);
  });

  it('prefers the known message over the fallback', () => {
    expect(getErrorMessage(ErrorCode.NOT_FOUND, 'x')).toBe(errorMessages.NOT_FOUND);
  });
});

describe('NETWORK_ERROR_MESSAGE', () => {
  it('is a non-empty Vietnamese message', () => {
    expect(NETWORK_ERROR_MESSAGE.length).toBeGreaterThan(0);
  });
});
