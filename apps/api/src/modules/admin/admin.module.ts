import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DoctorsModule } from '../doctors/doctors.module';
import { PaymentsCoreModule } from '../payments/payments-core.module';
import { RecordsModule } from '../records/records.module';
import { SpecialtiesModule } from '../specialties/specialties.module';
import { AdminAuditService } from './admin-audit.service';
import { AdminCatalogService } from './admin-catalog.service';
import { AdminController } from './admin.controller';
import { AdminPaymentsService } from './admin-payments.service';
import { AdminStatsService } from './admin-stats.service';
import { AdminUsersService } from './admin-users.service';

/** `/admin/*` (SYSTEM_DESIGN 12.2). Admin appointments live in the appointments module. */
@Module({
  imports: [AuthModule, DoctorsModule, SpecialtiesModule, PaymentsCoreModule, RecordsModule],
  controllers: [AdminController],
  providers: [
    AdminCatalogService,
    AdminUsersService,
    AdminPaymentsService,
    AdminStatsService,
    AdminAuditService,
  ],
})
export class AdminModule {}
