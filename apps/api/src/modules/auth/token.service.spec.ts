import { JwtService } from '@nestjs/jwt';
import { ErrorCode } from '@medibook/shared';
import { type AppConfigService } from '../../config/app-config.service';
import { type PrismaService } from '../../infra/prisma/prisma.service';
import { TokenService } from './token.service';

describe('TokenService', () => {
  const config = {
    get: (key: string) => ({ JWT_ACCESS_TTL: '15m', REFRESH_TOKEN_TTL_DAYS: 30 })[key],
  } as unknown as AppConfigService;
  const jwt = new JwtService({ secret: 'x'.repeat(32), signOptions: { expiresIn: 900 } });
  let prisma: {
    refreshToken: { findUnique: jest.Mock; create: jest.Mock; updateMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let service: TokenService;

  const activeUser = { id: 'u1', role: 'PATIENT', tokenVersion: 3, isActive: true };
  const stored = (overrides: Record<string, unknown> = {}) => ({
    id: 'rt1',
    userId: 'u1',
    familyId: 'fam',
    tokenVersion: 3,
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    user: activeUser,
    ...overrides,
  });

  beforeEach(() => {
    prisma = {
      refreshToken: {
        findUnique: jest.fn(),
        create: jest.fn().mockResolvedValue({ id: 'rt2' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((fn: (tx: typeof prisma) => unknown) => fn(prisma));
    service = new TokenService(jwt, prisma as unknown as PrismaService, config);
  });

  it('signs access tokens with sub, role and tv', () => {
    const token = service.signAccessToken({ id: 'u1', role: 'DOCTOR', tokenVersion: 3 });
    expect(jwt.verify(token)).toMatchObject({ sub: 'u1', role: 'DOCTOR', tv: 3 });
    expect(service.accessTtlSeconds).toBe(900);
  });

  it('stores only the SHA-256 of a refresh token', async () => {
    const issued = await service.issueRefreshToken({ id: 'u1', tokenVersion: 0 }, { ip: '::1' });
    const data = prisma.refreshToken.create.mock.calls[0][0].data;
    expect(data.tokenHash).toBe(TokenService.hash(issued.token));
    expect(data.tokenHash).not.toBe(issued.token);
    expect(issued.token).toMatch(/^[\w-]{43}$/);
    expect(data.familyId).toMatch(/^[0-9a-f]{32}$/);
  });

  it('rotates within the same family and revokes the old token', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(stored());
    const result = await service.rotate('raw', {});
    expect(prisma.refreshToken.create.mock.calls[0][0].data.familyId).toBe('fam');
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { id: 'rt1', revokedAt: null },
      data: { revokedAt: expect.any(Date), replacedBy: 'rt2' },
    });
    expect(result.user).toBe(activeUser);
  });

  it('rejects tokens issued before a password change and revokes their family', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(stored({ tokenVersion: 2 }));
    await expect(service.rotate('raw', {})).rejects.toMatchObject({ code: ErrorCode.UNAUTHORIZED });
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { familyId: 'fam', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('rejects unknown and expired tokens', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(null);
    await expect(service.rotate('raw', {})).rejects.toMatchObject({ code: ErrorCode.UNAUTHORIZED });
    prisma.refreshToken.findUnique.mockResolvedValue(stored({ expiresAt: new Date(0) }));
    await expect(service.rotate('raw', {})).rejects.toMatchObject({ code: ErrorCode.UNAUTHORIZED });
  });

  it('revokes the whole family when a revoked token is reused', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(stored({ revokedAt: new Date() }));
    await expect(service.rotate('raw', {})).rejects.toMatchObject({
      code: ErrorCode.REFRESH_TOKEN_REUSED,
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { familyId: 'fam', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('treats losing a concurrent rotation as reuse', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(stored());
    prisma.refreshToken.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.rotate('raw', {})).rejects.toMatchObject({
      code: ErrorCode.REFRESH_TOKEN_REUSED,
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenLastCalledWith({
      where: { familyId: 'fam', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('refuses to rotate for a disabled user and kills the family', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(
      stored({ user: { ...activeUser, isActive: false } }),
    );
    await expect(service.rotate('raw', {})).rejects.toMatchObject({
      code: ErrorCode.ACCOUNT_DISABLED,
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalled();
  });
});
