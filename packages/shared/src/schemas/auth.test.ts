import { describe, expect, it } from 'vitest';
import { loginSchema, registerSchema, updateMeSchema } from './auth';

describe('registerSchema', () => {
  it('normalises email and accepts a valid payload', () => {
    const parsed = registerSchema.parse({
      email: '  Patient@Example.COM ',
      password: 'Secret@123',
      fullName: ' Nguyễn Văn A ',
      phone: '0912345678',
    });
    expect(parsed.email).toBe('patient@example.com');
    expect(parsed.fullName).toBe('Nguyễn Văn A');
  });

  it('rejects short passwords and bad emails', () => {
    const res = registerSchema.safeParse({ email: 'nope', password: 'short', fullName: 'AB' });
    expect(res.success).toBe(false);
    const paths = res.error?.issues.map((i) => i.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['email', 'password']));
  });

  it('rejects invalid phone numbers', () => {
    expect(
      registerSchema.safeParse({
        email: 'a@b.vn',
        password: 'Secret@123',
        fullName: 'Nguyễn A',
        phone: '123',
      }).success,
    ).toBe(false);
  });
});

describe('loginSchema', () => {
  it('only requires a non-empty password', () => {
    expect(loginSchema.safeParse({ email: 'a@b.vn', password: 'x' }).success).toBe(true);
    expect(loginSchema.safeParse({ email: 'a@b.vn', password: '' }).success).toBe(false);
  });
});

describe('updateMeSchema', () => {
  it('allows clearing the phone number', () => {
    expect(updateMeSchema.parse({ phone: null })).toEqual({ phone: null });
  });
});
