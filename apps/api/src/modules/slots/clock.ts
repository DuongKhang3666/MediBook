import { Injectable } from '@nestjs/common';

/** Injectable wall clock so tests can pin "now" (slot statuses depend on it). */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}
