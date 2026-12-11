import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  doctorDetailSchema,
  doctorListQuerySchema,
  doctorReviewSchema,
  doctorSummarySchema,
  paginationQuerySchema,
} from '@medibook/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Public } from '../../common/decorators/public.decorator';
import { DoctorsService } from './doctors.service';

const meta = z.object({ page: z.number(), pageSize: z.number(), total: z.number() });

class DoctorListQueryDto extends createZodDto(doctorListQuerySchema) {}
class PageQueryDto extends createZodDto(paginationQuerySchema) {}
class DoctorListEnvelopeDto extends createZodDto(
  z.object({ data: z.array(doctorSummarySchema), meta }),
) {}
class DoctorEnvelopeDto extends createZodDto(z.object({ data: doctorDetailSchema })) {}
class ReviewListEnvelopeDto extends createZodDto(
  z.object({ data: z.array(doctorReviewSchema), meta }),
) {}

@ApiTags('catalog')
@Controller('doctors')
export class DoctorsController {
  constructor(private readonly doctors: DoctorsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Tìm bác sĩ theo chuyên khoa, tên, ngày còn trống' })
  @ApiOkResponse({ type: DoctorListEnvelopeDto })
  list(@Query() query: DoctorListQueryDto): Promise<DoctorListEnvelopeDto> {
    return this.doctors.list(query);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Hồ sơ công khai của bác sĩ' })
  @ApiOkResponse({ type: DoctorEnvelopeDto })
  async get(@Param('id') id: string): Promise<DoctorEnvelopeDto> {
    return { data: await this.doctors.getById(id) };
  }

  @Public()
  @Get(':id/reviews')
  @ApiOperation({ summary: 'Đánh giá của bệnh nhân về bác sĩ' })
  @ApiOkResponse({ type: ReviewListEnvelopeDto })
  reviews(@Param('id') id: string, @Query() page: PageQueryDto): Promise<ReviewListEnvelopeDto> {
    return this.doctors.listReviews(id, page);
  }
}
