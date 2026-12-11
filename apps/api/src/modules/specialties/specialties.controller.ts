import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { specialtySchema } from '@medibook/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Public } from '../../common/decorators/public.decorator';
import { SpecialtiesService } from './specialties.service';

class SpecialtyListEnvelopeDto extends createZodDto(z.object({ data: z.array(specialtySchema) })) {}

@ApiTags('catalog')
@Controller('specialties')
export class SpecialtiesController {
  constructor(private readonly specialties: SpecialtiesService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Danh sách chuyên khoa đang hoạt động (cache 1 giờ)' })
  @ApiOkResponse({ type: SpecialtyListEnvelopeDto })
  async list(): Promise<SpecialtyListEnvelopeDto> {
    return { data: await this.specialties.listActive() };
  }
}
