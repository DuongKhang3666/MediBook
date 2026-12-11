import {
  availabilityQuerySchema,
  availabilityResponseSchema,
  doctorSlotsQuerySchema,
  doctorSlotsResponseSchema,
} from '@medibook/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class DoctorSlotsQueryDto extends createZodDto(doctorSlotsQuerySchema) {}
export class DoctorSlotsEnvelopeDto extends createZodDto(
  z.object({ data: doctorSlotsResponseSchema }),
) {}
export class AvailabilityQueryDto extends createZodDto(availabilityQuerySchema) {}
export class AvailabilityEnvelopeDto extends createZodDto(
  z.object({ data: availabilityResponseSchema }),
) {}
