import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { type CreateReviewInput, ErrorCode, type MyReview } from '@medibook/shared';
import { AppointmentStatus, Prisma } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DoctorsService } from '../doctors/doctors.service';

/** Patient reviews (SYSTEM_DESIGN 2.1): one per COMPLETED appointment; keeps the doctor's rating. */
@Injectable()
export class ReviewsService {
  private readonly logger = new Logger(ReviewsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly doctors: DoctorsService,
  ) {}

  async create(userId: string, appointmentId: string, input: CreateReviewInput): Promise<MyReview> {
    const review = await this.prisma.$transaction(async (tx) => {
      const appt = await tx.appointment.findFirst({
        where: { id: appointmentId, patient: { userId } },
        select: { id: true, status: true, patientId: true, doctorId: true },
      });
      // Another patient's appointment is indistinguishable from a missing one.
      if (!appt) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
      if (appt.status !== AppointmentStatus.COMPLETED) {
        throw new AppException(ErrorCode.REVIEW_NOT_ALLOWED, HttpStatus.CONFLICT);
      }

      // Serialise rating updates per doctor so concurrent reviews cannot lose a count.
      await tx.$queryRaw`SELECT id FROM "DoctorProfile" WHERE id = ${appt.doctorId} FOR UPDATE`;
      let row;
      try {
        row = await tx.review.create({
          data: {
            appointmentId: appt.id,
            patientId: appt.patientId,
            doctorId: appt.doctorId,
            rating: input.rating,
            comment: input.comment?.length ? input.comment : null,
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw new AppException(ErrorCode.REVIEW_ALREADY_EXISTS, HttpStatus.CONFLICT);
        }
        throw err;
      }
      const agg = await tx.review.aggregate({
        where: { doctorId: appt.doctorId },
        _avg: { rating: true },
        _count: { _all: true },
      });
      await tx.doctorProfile.update({
        where: { id: appt.doctorId },
        data: {
          ratingAvg: Math.round((agg._avg.rating ?? 0) * 100) / 100,
          ratingCount: agg._count._all,
        },
      });
      return row;
    });

    // The cached doctor list shows ratings; a stale entry only lives 60s, so never fail on it.
    await this.doctors.invalidateList().catch((err: unknown) => {
      this.logger.warn(`Doctor list cache not invalidated: ${String(err)}`);
    });
    return {
      id: review.id,
      appointmentId: review.appointmentId,
      rating: review.rating,
      comment: review.comment,
      createdAt: review.createdAt.toISOString(),
    };
  }
}
