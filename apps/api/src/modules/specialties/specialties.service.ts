import { Injectable } from '@nestjs/common';
import { type Specialty } from '@medibook/shared';
import { CacheService } from '../../infra/cache/cache.service';
import { PrismaService } from '../../infra/prisma/prisma.service';

/** Admin CRUD (Phase 6) must call `invalidate()` after changes. */
export const SPECIALTIES_CACHE_KEY = 'specialties:active';
const TTL_SECONDS = 3600;

@Injectable()
export class SpecialtiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  listActive(): Promise<Specialty[]> {
    return this.cache.getOrSet(SPECIALTIES_CACHE_KEY, TTL_SECONDS, () =>
      this.prisma.specialty.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, slug: true, description: true, iconUrl: true },
      }),
    );
  }

  invalidate(): Promise<void> {
    return this.cache.invalidatePrefix(SPECIALTIES_CACHE_KEY);
  }
}
