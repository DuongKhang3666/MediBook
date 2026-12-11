import { Body, Controller, Param, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createReviewSchema, myReviewSchema, Role } from '@medibook/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ReviewsService } from './reviews.service';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';

class CreateReviewDto extends createZodDto(createReviewSchema) {}
class ReviewEnvelopeDto extends createZodDto(z.object({ data: myReviewSchema })) {}

@ApiTags('appointments')
@Controller('appointments')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @RateLimit({ name: 'review', limit: 5, windowSeconds: 60 })
  @Post(':id/review')
  @Roles(Role.PATIENT)
  @ApiOperation({ summary: 'Đánh giá bác sĩ sau buổi khám đã hoàn tất' })
  @ApiCreatedResponse({ type: ReviewEnvelopeDto })
  async create(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: CreateReviewDto,
  ): Promise<ReviewEnvelopeDto> {
    return { data: await this.reviews.create(user.id, id, body) };
  }
}
