import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { Public } from '../../common/decorators/public.decorator';
import { OptionalAuth } from '../../common/decorators/optional-auth.decorator';
import { OptionalUser } from './optional-user.decorator';
import {
  AvailabilityEnvelopeDto,
  AvailabilityQueryDto,
  DoctorSlotsEnvelopeDto,
  DoctorSlotsQueryDto,
} from './slots.dto';
import { SlotsQueryService } from './slots-query.service';

@ApiTags('slots')
@Controller('doctors')
export class SlotsController {
  constructor(private readonly slots: SlotsQueryService) {}

  @Get(':id/slots')
  @Public()
  @OptionalAuth()
  @ApiOperation({ summary: 'Lưới slot của bác sĩ trong một ngày (giờ phòng khám)' })
  @ApiOkResponse({ type: DoctorSlotsEnvelopeDto })
  async daySlots(
    @Param('id') doctorId: string,
    @Query() query: DoctorSlotsQueryDto,
    @OptionalUser() user: AuthPrincipal | undefined,
  ): Promise<DoctorSlotsEnvelopeDto> {
    return { data: await this.slots.getDaySlots(doctorId, query.date, user?.id) };
  }

  @Get(':id/availability')
  @Public()
  @ApiOperation({ summary: 'Các ngày còn slot trống trong tháng (để tô lịch)' })
  @ApiOkResponse({ type: AvailabilityEnvelopeDto })
  async availability(
    @Param('id') doctorId: string,
    @Query() query: AvailabilityQueryDto,
  ): Promise<AvailabilityEnvelopeDto> {
    return { data: await this.slots.getAvailability(doctorId, query.month) };
  }
}
