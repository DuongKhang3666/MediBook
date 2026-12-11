import { Injectable } from '@nestjs/common';
import {
  type AuditLog,
  type AuditLogQuery,
  type PaginationMeta,
  type Role,
} from '@medibook/shared';
import { type Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';

@Injectable()
export class AdminAuditService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: AuditLogQuery): Promise<{ data: AuditLog[]; meta: PaginationMeta }> {
    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { action: { startsWith: query.action } } : {}),
      ...(query.entity ? { entity: query.entity } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    // AuditLog has no relation to User (actors may be deleted); resolve names in one query.
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter((id): id is string => !!id))];
    const actors = await this.prisma.user.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, fullName: true, role: true },
    });
    const byId = new Map(actors.map((a) => [a.id, a]));
    return {
      data: rows.map((r) => {
        const actor = r.actorId ? byId.get(r.actorId) : undefined;
        return {
          id: r.id,
          actor: actor
            ? { id: actor.id, fullName: actor.fullName, role: actor.role as Role }
            : null,
          action: r.action,
          entity: r.entity,
          entityId: r.entityId,
          metadata: (r.metadata as Record<string, unknown> | null) ?? null,
          ip: r.ip,
          createdAt: r.createdAt.toISOString(),
        };
      }),
      meta: { page: query.page, pageSize: query.pageSize, total },
    };
  }
}
