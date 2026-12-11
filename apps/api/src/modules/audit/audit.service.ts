import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';

export interface AuditEntry {
  actorId: string | null;
  /** e.g. `record.view`, `appointment.cancel`, `payment.refund`, `user.lock` */
  action: string;
  entity: string;
  entityId: string;
  metadata?: Record<string, unknown>;
  ip?: string | null;
}

/** Append-only audit trail (SYSTEM_DESIGN 10.4, 11). Pass `tx` to write inside a transaction. */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry, tx?: Prisma.TransactionClient): Promise<void> {
    await (tx ?? this.prisma).auditLog.create({
      data: {
        actorId: entry.actorId,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        metadata: (entry.metadata as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
        ip: entry.ip ?? null,
      },
    });
  }
}
