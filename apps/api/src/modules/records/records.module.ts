import { Module } from '@nestjs/common';
import { DoctorRecordsController, PatientRecordsController } from './records.controller';
import { RecordsService } from './records.service';

@Module({
  controllers: [PatientRecordsController, DoctorRecordsController],
  providers: [RecordsService],
  exports: [RecordsService],
})
export class RecordsModule {}
