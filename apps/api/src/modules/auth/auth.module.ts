import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { RateLimiterService } from '../../common/rate-limit/rate-limiter.service';
import { AppConfigService } from '../../config/app-config.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { AccountEmailsService } from './account-emails.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { parseDurationSeconds } from './duration';
import { GoogleAuthLibraryVerifier, GoogleIdTokenVerifier } from './google-id-token.verifier';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';
import { UserTokensService } from './user-tokens.service';

@Module({
  imports: [
    NotificationsModule,
    JwtModule.registerAsync({
      // Global so the app-wide JwtAuthGuard can verify tokens.
      global: true,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        secret: config.get('JWT_ACCESS_SECRET'),
        signOptions: {
          algorithm: 'HS256',
          expiresIn: parseDurationSeconds(config.get('JWT_ACCESS_TTL')),
        },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordService,
    TokenService,
    RateLimiterService,
    UserTokensService,
    AccountEmailsService,
    { provide: GoogleIdTokenVerifier, useClass: GoogleAuthLibraryVerifier },
  ],
  exports: [PasswordService, TokenService, RateLimiterService, AccountEmailsService],
})
export class AuthModule {}
