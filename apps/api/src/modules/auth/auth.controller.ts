import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ErrorCode } from '@medibook/shared';
import { type CookieOptions, type Request, type Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { AuthResponseEnvelopeDto, GoogleLoginDto, LoginDto, RegisterDto } from './auth.dto';
import { type AuthResult, AuthService } from './auth.service';
import { type ClientMeta } from './token.service';

export const REFRESH_COOKIE = 'mb_rt';
/** Cookie is only sent to auth endpoints (SYSTEM_DESIGN 10.1). */
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: AppConfigService,
  ) {}

  @Public()
  @Post('register')
  @ApiOperation({ summary: 'Đăng ký tài khoản bệnh nhân; trả access token và set refresh cookie' })
  @ApiCreatedResponse({ type: AuthResponseEnvelopeDto })
  async register(
    @Body() body: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseEnvelopeDto> {
    return this.respond(res, await this.auth.register(body, clientMeta(req)));
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đăng nhập email + mật khẩu' })
  @ApiOkResponse({ type: AuthResponseEnvelopeDto })
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseEnvelopeDto> {
    return this.respond(res, await this.auth.login(body, clientMeta(req)));
  }

  @Public()
  @Post('google')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đăng nhập bằng Google ID token' })
  @ApiOkResponse({ type: AuthResponseEnvelopeDto })
  async google(
    @Body() body: GoogleLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseEnvelopeDto> {
    return this.respond(res, await this.auth.loginWithGoogle(body.idToken, clientMeta(req)));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(REFRESH_COOKIE)
  @ApiOperation({ summary: 'Đổi refresh cookie lấy access token mới (rotation)' })
  @ApiOkResponse({ type: AuthResponseEnvelopeDto })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseEnvelopeDto> {
    this.assertTrustedOrigin(req);
    const token = readRefreshCookie(req);
    if (!token) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        HttpStatus.UNAUTHORIZED,
        'Missing refresh token',
      );
    }
    try {
      return this.respond(res, await this.auth.refresh(token, clientMeta(req)));
    } catch (err) {
      // Only drop the cookie when the token itself was rejected, not on transient 5xx.
      if (err instanceof AppException && err.getStatus() < 500) this.clearCookie(res);
      throw err;
    }
  }

  /**
   * Public on purpose: authenticated by the refresh cookie itself, so logging out still
   * works after the access token expired. Always clears the cookie.
   */
  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth(REFRESH_COOKIE)
  @ApiOperation({ summary: 'Đăng xuất: revoke chuỗi refresh token của thiết bị này' })
  @ApiNoContentResponse()
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    this.assertTrustedOrigin(req);
    this.clearCookie(res);
    await this.auth.logout(readRefreshCookie(req));
  }

  private respond(res: Response, result: AuthResult): AuthResponseEnvelopeDto {
    res.cookie(REFRESH_COOKIE, result.refresh.token, {
      ...this.cookieOptions(),
      expires: result.refresh.expiresAt,
    });
    res.setHeader('Cache-Control', 'no-store');
    return { data: result.body };
  }

  private clearCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions());
  }

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.get('NODE_ENV') === 'production',
      sameSite: 'lax',
      path: REFRESH_COOKIE_PATH,
    };
  }

  /**
   * CSRF defence in depth for cookie-authenticated endpoints (SYSTEM_DESIGN 14).
   * Browsers always send Origin on cross-site POSTs; requests without it are non-browser clients.
   */
  private assertTrustedOrigin(req: Request): void {
    const origin = req.headers.origin;
    if (origin && origin !== new URL(this.config.get('APP_URL')).origin) {
      throw new AppException(ErrorCode.FORBIDDEN, HttpStatus.FORBIDDEN, 'Untrusted origin');
    }
  }
}

function readRefreshCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function clientMeta(req: Request): ClientMeta {
  return { ip: req.ip, userAgent: req.headers['user-agent'] };
}
