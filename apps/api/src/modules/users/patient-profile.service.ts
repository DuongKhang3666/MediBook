import { Injectable } from '@nestjs/common';
import { type PatientProfile, type UpdatePatientProfile } from '@medibook/shared';
import { type PatientProfile as PatientProfileRow } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

const EMPTY: PatientProfile = {
  dateOfBirth: null,
  gender: null,
  address: null,
  insuranceNumber: null,
  bloodType: null,
  allergies: null,
  emergencyContact: null,
};

/**
 * The patient's own health profile (NEXT_STEPS P1-2). Doctors read parts of it (age, gender,
 * allergies) only through appointments they share; there is no direct staff endpoint.
 */
@Injectable()
export class PatientProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(userId: string): Promise<PatientProfile> {
    const row = await this.prisma.patientProfile.findUnique({ where: { userId } });
    return row ? toDto(row) : EMPTY;
  }

  /** Full replacement; the row normally exists since registration, upsert covers older accounts. */
  async update(
    userId: string,
    input: UpdatePatientProfile,
    meta: { ip?: string | null },
  ): Promise<PatientProfile> {
    const data = {
      ...input,
      // @db.Date: store the calendar date at UTC midnight.
      dateOfBirth: input.dateOfBirth ? new Date(`${input.dateOfBirth}T00:00:00Z`) : null,
    };
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.patientProfile.upsert({
        where: { userId },
        create: { userId, ...data },
        update: data,
      });
      // Health data: record who changed it, never the values.
      await this.audit.record(
        {
          actorId: userId,
          action: 'patient-profile.update',
          entity: 'PatientProfile',
          entityId: saved.id,
          ip: meta.ip,
        },
        tx,
      );
      return saved;
    });
    return toDto(row);
  }
}

function toDto(row: PatientProfileRow): PatientProfile {
  return {
    dateOfBirth: row.dateOfBirth ? row.dateOfBirth.toISOString().slice(0, 10) : null,
    gender: row.gender,
    address: row.address,
    insuranceNumber: row.insuranceNumber,
    bloodType: row.bloodType as PatientProfile['bloodType'],
    allergies: row.allergies,
    emergencyContact: row.emergencyContact,
  };
}
