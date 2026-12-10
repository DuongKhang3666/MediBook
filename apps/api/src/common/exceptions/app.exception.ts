import { HttpException, HttpStatus } from '@nestjs/common';
import { type ErrorCode } from '@medibook/shared';

/** Business error carrying a shared ErrorCode. Rendered by AllExceptionsFilter. */
export class AppException extends HttpException {
  constructor(
    public readonly code: ErrorCode,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    message: string = code,
    public readonly details?: unknown,
  ) {
    super(message, status);
  }
}
