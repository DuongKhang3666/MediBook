import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DoctorsModule } from '../doctors/doctors.module';
import { AvatarService } from './avatar.service';
import { PatientProfileService } from './patient-profile.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [AuthModule, DoctorsModule],
  controllers: [UsersController],
  providers: [UsersService, PatientProfileService, AvatarService],
})
export class UsersModule {}
