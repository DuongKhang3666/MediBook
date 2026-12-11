import { Module } from '@nestjs/common';
import { ConditionalModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { IpRateLimitGuard, RouteRateLimitGuard } from './common/rate-limit/rate-limit.guards';
import { RateLimitModule } from './common/rate-limit/rate-limit.module';
import { LoggingModule } from './infra/logging/logging.module';
import { ZodValidationPipe } from 'nestjs-zod';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { AppConfigModule } from './config/config.module';
import { PrismaModule } from './infra/prisma/prisma.module';
import { CacheModule } from './infra/cache/cache.service';
import { BookingJobsModule } from './infra/queue/booking-jobs.producer';
import { QueueModule } from './infra/queue/queue.module';
import { RedisModule } from './infra/redis/redis.module';
import { AppointmentsModule } from './modules/appointments/appointments.module';
import { AuthModule } from './modules/auth/auth.module';
import { DoctorsModule } from './modules/doctors/doctors.module';
import { SchedulesModule } from './modules/schedules/schedules.module';
import { SpecialtiesModule } from './modules/specialties/specialties.module';
import { HealthModule } from './modules/health/health.module';
import { NotificationsWorkerModule } from './modules/notifications/notifications-worker.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PaymentsWorkerModule } from './modules/payments/payments-worker.module';
import { RealtimeEmitterModule, RealtimeGatewaysModule } from './modules/realtime/realtime.module';
import { AdminModule } from './modules/admin/admin.module';
import { AuditModule } from './modules/audit/audit.module';
import { RecordsModule } from './modules/records/records.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { StorageModule } from './infra/storage/storage.module';
import { SlotsModule } from './modules/slots/slots.module';
import { SlotsWorkerModule } from './modules/slots/slots-worker.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    AppConfigModule,
    LoggingModule,
    RateLimitModule,
    PrismaModule,
    RedisModule,
    QueueModule,
    BookingJobsModule,
    RealtimeEmitterModule,
    CacheModule,
    StorageModule,
    AuditModule,
    HealthModule,
    AuthModule,
    UsersModule,
    SpecialtiesModule,
    DoctorsModule,
    SchedulesModule,
    // Single-instance demo deployments run the processors inside the API (SYSTEM_DESIGN 9.2).
    ConditionalModule.registerWhen(
      NotificationsWorkerModule,
      (env) => env.RUN_WORKER_IN_API === 'true',
    ),
    SlotsModule,
    AppointmentsModule,
    RealtimeGatewaysModule,
    ConditionalModule.registerWhen(SlotsWorkerModule, (env) => env.RUN_WORKER_IN_API === 'true'),
    PaymentsModule,
    ReviewsModule,
    RecordsModule,
    AdminModule,
    ConditionalModule.registerWhen(PaymentsWorkerModule, (env) => env.RUN_WORKER_IN_API === 'true'),
  ],
  providers: [
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // Order matters: authenticate first, then check roles (SYSTEM_DESIGN 10.4).
    { provide: APP_GUARD, useClass: IpRateLimitGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: RouteRateLimitGuard },
  ],
})
export class AppModule {}
