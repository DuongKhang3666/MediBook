import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  type CreateRecordInput,
  type DownloadUrlResponse,
  ErrorCode,
  type MedicalRecord,
  RECORD_MAX_BYTES,
  RECORD_MIME_TYPES,
  type RecordUploadUrlRequest,
  type RecordUploadUrlResponse,
} from '@medibook/shared';
import { AppointmentStatus, type MedicalRecord as RecordRow, Prisma } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { ObjectStorage } from '../../infra/storage/object-storage';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

const UPLOAD_TTL_SECONDS = 10 * 60;
/** SYSTEM_DESIGN 11: presigned GET lives 5 minutes. */
const DOWNLOAD_TTL_SECONDS = 5 * 60;
/** A doctor may see a patient's records only while they share one of these appointments. */
const CARE_STATUSES = [
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.CHECKED_IN,
  AppointmentStatus.COMPLETED,
];
/** A doctor attaches files only to a visit that took place. */
const ATTACH_STATUSES = [AppointmentStatus.CHECKED_IN, AppointmentStatus.COMPLETED];

const EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

type Uploader = 'p' | 'd';
const keyPrefix = (patientId: string, by: Uploader) => `records/${patientId}/${by}-`;

interface RequestMeta {
  ip?: string | null;
}

/**
 * Medical records in a private bucket (SYSTEM_DESIGN 10.4, 11). Files go straight from the browser
 * to storage with a presigned PUT; the API only signs URLs and stores metadata after checking the
 * object really exists with an allowed type and size. Every view is audited.
 */
@Injectable()
export class RecordsService {
  private readonly logger = new Logger(RecordsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
    private readonly audit: AuditService,
  ) {}

  // ---------- patient ----------

  async patientUploadUrl(
    userId: string,
    input: RecordUploadUrlRequest,
  ): Promise<RecordUploadUrlResponse> {
    const patientId = await this.patientIdOf(userId);
    return this.uploadUrl(patientId, 'p', input);
  }

  async patientCreate(userId: string, input: CreateRecordInput): Promise<MedicalRecord> {
    const patientId = await this.patientIdOf(userId);
    if (input.appointmentId) {
      const owns = await this.prisma.appointment.count({
        where: { id: input.appointmentId, patientId },
      });
      if (!owns) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    }
    return this.saveMetadata({
      patientId,
      by: 'p',
      uploadedById: userId,
      fileKey: input.fileKey,
      title: input.title,
      appointmentId: input.appointmentId ?? null,
      patientUserId: userId,
    });
  }

  async patientList(userId: string): Promise<MedicalRecord[]> {
    const patientId = await this.patientIdOf(userId);
    return this.listFor(patientId, userId);
  }

  async patientDownloadUrl(
    userId: string,
    recordId: string,
    meta: RequestMeta,
  ): Promise<DownloadUrlResponse> {
    const record = await this.prisma.medicalRecord.findFirst({
      where: { id: recordId, patient: { userId } },
    });
    if (!record) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    return this.download(record, userId, meta);
  }

  /** Patients delete only files they uploaded themselves; a doctor's attachment stays. */
  async patientDelete(userId: string, recordId: string, meta: RequestMeta): Promise<void> {
    const record = await this.prisma.medicalRecord.findFirst({
      where: { id: recordId, patient: { userId } },
    });
    if (!record) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    if (record.uploadedById !== userId) {
      throw new AppException(ErrorCode.FORBIDDEN_RESOURCE, HttpStatus.FORBIDDEN);
    }
    const { count } = await this.prisma.medicalRecord.deleteMany({ where: { id: record.id } });
    if (!count) return;
    await this.audit.record({
      actorId: userId,
      action: 'record.delete',
      entity: 'MedicalRecord',
      entityId: record.id,
      ip: meta.ip,
    });
    // Metadata is gone, so the file is unreachable; a leftover object is only storage cost.
    await this.storage.delete(record.fileKey).catch((err: unknown) => {
      this.logger.warn(`Could not delete object of record ${record.id}: ${String(err)}`);
    });
  }

  // ---------- doctor ----------

  async doctorListForPatient(
    doctorUserId: string,
    patientId: string,
    meta: RequestMeta,
  ): Promise<MedicalRecord[]> {
    await this.assertDoctorCares(doctorUserId, patientId);
    await this.audit.record({
      actorId: doctorUserId,
      action: 'record.list',
      entity: 'PatientProfile',
      entityId: patientId,
      ip: meta.ip,
    });
    const patient = await this.prisma.patientProfile.findUnique({
      where: { id: patientId },
      select: { userId: true },
    });
    return this.listFor(patientId, patient?.userId ?? '');
  }

  async doctorDownloadUrl(
    doctorUserId: string,
    recordId: string,
    meta: RequestMeta,
  ): Promise<DownloadUrlResponse> {
    const record = await this.prisma.medicalRecord.findUnique({ where: { id: recordId } });
    if (!record) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    await this.assertDoctorCares(doctorUserId, record.patientId);
    return this.download(record, doctorUserId, meta);
  }

  async doctorUploadUrl(
    doctorUserId: string,
    appointmentId: string,
    input: RecordUploadUrlRequest,
  ): Promise<RecordUploadUrlResponse> {
    const appt = await this.doctorAppointment(doctorUserId, appointmentId);
    return this.uploadUrl(appt.patientId, 'd', input);
  }

  async doctorCreate(
    doctorUserId: string,
    appointmentId: string,
    input: CreateRecordInput,
  ): Promise<MedicalRecord> {
    const appt = await this.doctorAppointment(doctorUserId, appointmentId);
    return this.saveMetadata({
      patientId: appt.patientId,
      by: 'd',
      uploadedById: doctorUserId,
      fileKey: input.fileKey,
      title: input.title,
      appointmentId: appt.id,
      patientUserId: appt.patient.userId,
    });
  }

  // ---------- admin ----------

  async adminDownloadUrl(
    adminId: string,
    recordId: string,
    meta: RequestMeta,
  ): Promise<DownloadUrlResponse> {
    const record = await this.prisma.medicalRecord.findUnique({ where: { id: recordId } });
    if (!record) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    return this.download(record, adminId, meta);
  }

  // ---------- internals ----------

  private assertConfigured(): void {
    if (!this.storage.configured) {
      throw new AppException(ErrorCode.STORAGE_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }

  private async uploadUrl(
    patientId: string,
    by: Uploader,
    input: RecordUploadUrlRequest,
  ): Promise<RecordUploadUrlResponse> {
    this.assertConfigured();
    const fileKey = `${keyPrefix(patientId, by)}${randomUUID()}.${EXT[input.mimeType]}`;
    const signed = await this.storage.presignPut(
      fileKey,
      input.mimeType,
      input.sizeBytes,
      UPLOAD_TTL_SECONDS,
    );
    return { uploadUrl: signed.url, fileKey, expiresAt: signed.expiresAt.toISOString() };
  }

  private async saveMetadata(args: {
    patientId: string;
    by: Uploader;
    uploadedById: string;
    fileKey: string;
    title: string;
    appointmentId: string | null;
    patientUserId: string;
  }): Promise<MedicalRecord> {
    this.assertConfigured();
    // Only keys this API issued for this patient and uploader kind (no path tricks, no reuse).
    const prefix = keyPrefix(args.patientId, args.by);
    if (!args.fileKey.startsWith(prefix) || !/^[\w.-]+$/.test(args.fileKey.slice(prefix.length))) {
      throw new AppException(ErrorCode.RECORD_FILE_MISSING, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    const existing = await this.prisma.medicalRecord.findFirst({
      where: { fileKey: args.fileKey },
    });
    if (existing) return this.toDto(existing, args.patientUserId);

    const object = await this.storage.head(args.fileKey);
    if (!object)
      throw new AppException(ErrorCode.RECORD_FILE_MISSING, HttpStatus.UNPROCESSABLE_ENTITY);
    const mimeType = object.mimeType ?? '';
    if (!(RECORD_MIME_TYPES as readonly string[]).includes(mimeType)) {
      await this.storage.delete(args.fileKey).catch(() => undefined);
      throw new AppException(ErrorCode.UNSUPPORTED_FILE_TYPE, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    if (object.sizeBytes > RECORD_MAX_BYTES) {
      await this.storage.delete(args.fileKey).catch(() => undefined);
      throw new AppException(ErrorCode.FILE_TOO_LARGE, HttpStatus.PAYLOAD_TOO_LARGE);
    }
    let row: RecordRow;
    try {
      row = await this.prisma.medicalRecord.create({
        data: {
          patientId: args.patientId,
          appointmentId: args.appointmentId,
          uploadedById: args.uploadedById,
          title: args.title,
          fileKey: args.fileKey,
          mimeType,
          sizeBytes: object.sizeBytes,
        },
      });
    } catch (err) {
      // Double submit: the other request stored it first (fileKey is unique).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const stored = await this.prisma.medicalRecord.findUnique({
          where: { fileKey: args.fileKey },
        });
        if (stored && stored.patientId === args.patientId)
          return this.toDto(stored, args.patientUserId);
      }
      throw err;
    }
    return this.toDto(row, args.patientUserId);
  }

  private async download(
    record: RecordRow,
    actorId: string,
    meta: RequestMeta,
  ): Promise<DownloadUrlResponse> {
    this.assertConfigured();
    // Audited before the URL leaves the server (SYSTEM_DESIGN 11).
    await this.audit.record({
      actorId,
      action: 'record.view',
      entity: 'MedicalRecord',
      entityId: record.id,
      ip: meta.ip,
    });
    const signed = await this.storage.presignGet(
      record.fileKey,
      DOWNLOAD_TTL_SECONDS,
      `${record.title}.${EXT[record.mimeType] ?? 'bin'}`,
    );
    return { url: signed.url, expiresAt: signed.expiresAt.toISOString() };
  }

  private async listFor(patientId: string, patientUserId: string): Promise<MedicalRecord[]> {
    const rows = await this.prisma.medicalRecord.findMany({
      where: { patientId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return rows.map((r) => this.toDto(r, patientUserId));
  }

  private toDto(r: RecordRow, patientUserId: string): MedicalRecord {
    return {
      id: r.id,
      title: r.title,
      mimeType: r.mimeType,
      sizeBytes: r.sizeBytes,
      appointmentId: r.appointmentId,
      uploadedBy: r.uploadedById === patientUserId ? 'PATIENT' : 'DOCTOR',
      createdAt: r.createdAt.toISOString(),
    };
  }

  private async patientIdOf(userId: string): Promise<string> {
    const p = await this.prisma.patientProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!p) throw new AppException(ErrorCode.FORBIDDEN_RESOURCE, HttpStatus.FORBIDDEN);
    return p.id;
  }

  /** 404 (not 403) so a doctor cannot probe which patients exist. */
  private async assertDoctorCares(doctorUserId: string, patientId: string): Promise<void> {
    const shared = await this.prisma.appointment.count({
      where: { patientId, doctor: { userId: doctorUserId }, status: { in: CARE_STATUSES } },
    });
    if (!shared) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
  }

  private async doctorAppointment(doctorUserId: string, appointmentId: string) {
    const appt = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, doctor: { userId: doctorUserId } },
      select: { id: true, status: true, patientId: true, patient: { select: { userId: true } } },
    });
    if (!appt) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    if (!ATTACH_STATUSES.includes(appt.status as (typeof ATTACH_STATUSES)[number])) {
      throw new AppException(ErrorCode.APPOINTMENT_INVALID_TRANSITION, HttpStatus.CONFLICT);
    }
    return appt;
  }
}
