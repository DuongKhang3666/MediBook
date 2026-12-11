import type { ErrorCode } from '@medibook/shared';

/** Vietnamese user-facing messages for every business and generic error code. */
export const errorMessages: Record<ErrorCode, string> = {
  // Booking
  SLOT_ALREADY_HELD: 'Khung giờ này vừa được người khác giữ chỗ. Vui lòng chọn khung giờ khác.',
  SLOT_NOT_AVAILABLE: 'Khung giờ này không còn trống. Vui lòng chọn khung giờ khác.',
  SLOT_TOO_SOON: 'Khung giờ này đã quá gần hoặc đã qua. Vui lòng chọn thời gian khác.',
  HOLD_EXPIRED: 'Thời gian giữ chỗ đã hết. Vui lòng chọn lại khung giờ.',
  HOLD_NOT_OWNED: 'Bạn không còn giữ chỗ cho khung giờ này. Vui lòng chọn lại.',
  APPOINTMENT_OVERLAP: 'Bạn đã có lịch hẹn khác trùng thời gian này.',
  APPOINTMENT_NOT_CANCELLABLE:
    'Lịch hẹn này không thể hủy vào lúc này. Vui lòng liên hệ phòng khám.',

  // Payment
  PAYMENT_ALREADY_SUCCEEDED: 'Lịch hẹn này đã được thanh toán thành công.',
  APPOINTMENT_NOT_PAYABLE:
    'Lịch hẹn này không còn chờ thanh toán. Có thể thời gian giữ chỗ đã hết.',
  PAYMENT_PROVIDER_UNAVAILABLE:
    'Cổng thanh toán này tạm thời chưa sẵn sàng. Vui lòng chọn cổng khác.',
  PAYMENT_AMOUNT_MISMATCH:
    'Số tiền thanh toán không khớp với hóa đơn. Vui lòng liên hệ phòng khám.',

  // Security and webhooks
  INVALID_SIGNATURE: 'Chữ ký xác thực không hợp lệ. Vui lòng thử lại sau.',

  // Auth
  EMAIL_NOT_VERIFIED: 'Email của bạn chưa được xác thực. Vui lòng kiểm tra hộp thư để xác thực.',
  INVALID_CREDENTIALS: 'Email hoặc mật khẩu không đúng.',
  REFRESH_TOKEN_REUSED: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.',
  EMAIL_ALREADY_EXISTS: 'Email này đã được đăng ký. Vui lòng đăng nhập hoặc dùng email khác.',
  ACCOUNT_DISABLED: 'Tài khoản đã bị khoá. Vui lòng liên hệ phòng khám để được hỗ trợ.',
  INVALID_GOOGLE_TOKEN: 'Không xác thực được tài khoản Google. Vui lòng thử lại.',
  TOKEN_INVALID_OR_EXPIRED: 'Liên kết không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu liên kết mới.',
  EMAIL_ALREADY_VERIFIED: 'Email của bạn đã được xác thực.',

  // Records and uploads
  FORBIDDEN_RESOURCE: 'Bạn không có quyền truy cập nội dung này.',
  APPOINTMENT_INVALID_TRANSITION:
    'Không thể thực hiện thao tác này với trạng thái hiện tại của lịch hẹn.',
  CANCELLATION_REFUND_CHANGED:
    'Số tiền được hoàn đã thay đổi do đã gần đến giờ khám. Vui lòng xem lại trước khi huỷ.',
  SCHEDULE_CONFLICTS_APPOINTMENTS:
    'Thay đổi này làm một số lịch hẹn đã thanh toán nằm ngoài lịch làm việc. Hãy huỷ các lịch đó trước (bệnh nhân được hoàn 100%).',
  REVIEW_NOT_ALLOWED: 'Chỉ có thể đánh giá sau khi buổi khám đã hoàn tất.',
  REVIEW_ALREADY_EXISTS: 'Bạn đã đánh giá lịch hẹn này rồi.',
  RECORD_FILE_MISSING: 'Chưa tải được tệp lên. Vui lòng thử lại.',
  STORAGE_UNAVAILABLE: 'Kho lưu trữ tệp đang tạm thời không khả dụng. Vui lòng thử lại sau.',
  SPECIALTY_IN_USE: 'Chuyên khoa đang có bác sĩ nên không thể xoá. Hãy ẩn chuyên khoa thay vì xoá.',
  PAYMENT_NOT_REFUNDABLE: 'Giao dịch này không thể hoàn tiền.',
  CANNOT_MODIFY_SELF: 'Bạn không thể tự khoá hoặc thay đổi tài khoản của chính mình.',
  FILE_TOO_LARGE: 'Tệp quá lớn. Vui lòng chọn tệp nhỏ hơn.',
  UNSUPPORTED_FILE_TYPE: 'Định dạng tệp không được hỗ trợ. Vui lòng chọn tệp khác.',

  // Generic
  VALIDATION_FAILED: 'Thông tin nhập chưa hợp lệ. Vui lòng kiểm tra và thử lại.',
  UNAUTHORIZED: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  NOT_FOUND: 'Không tìm thấy dữ liệu yêu cầu.',
  CONFLICT: 'Dữ liệu vừa được thay đổi bởi người khác. Vui lòng tải lại và thử lại.',
  TOO_MANY_REQUESTS: 'Thao tác quá nhiều lần. Vui lòng thử lại sau ít phút.',
  INTERNAL_ERROR: 'Đã có lỗi xảy ra ở máy chủ. Vui lòng thử lại sau.',
};

/** Shown when fetch fails at the network level (no response from the server). */
export const NETWORK_ERROR_MESSAGE =
  'Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.';

/**
 * Returns the Vietnamese message for an error code.
 * Unknown or missing codes return `fallback` when given, otherwise the INTERNAL_ERROR message.
 */
export function getErrorMessage(code: string | undefined | null, fallback?: string): string {
  if (code && Object.prototype.hasOwnProperty.call(errorMessages, code)) {
    return errorMessages[code as ErrorCode];
  }
  return fallback ?? errorMessages.INTERNAL_ERROR;
}
