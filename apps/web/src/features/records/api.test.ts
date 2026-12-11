import { describe, expect, it } from 'vitest';
import { RecordFileError, validateRecordFile } from './api';

const file = (type: string, size: number) =>
  new File([new Uint8Array(Math.min(size, 16))], 'x', { type }) as File & { size: number };

function withSize(f: File, size: number): File {
  Object.defineProperty(f, 'size', { value: size });
  return f;
}

describe('validateRecordFile', () => {
  it('accepts PDF, JPG and PNG up to 10MB', () => {
    expect(validateRecordFile(withSize(file('application/pdf', 1), 1024))).toBe('application/pdf');
    expect(validateRecordFile(withSize(file('image/png', 1), 10 * 1024 * 1024))).toBe('image/png');
  });

  it('rejects other types, empty and oversized files', () => {
    expect(() => validateRecordFile(withSize(file('text/html', 1), 10))).toThrow(RecordFileError);
    expect(() => validateRecordFile(withSize(file('image/jpeg', 1), 0))).toThrow('rỗng');
    expect(() => validateRecordFile(withSize(file('image/jpeg', 1), 10 * 1024 * 1024 + 1))).toThrow(
      '10MB',
    );
  });
});
