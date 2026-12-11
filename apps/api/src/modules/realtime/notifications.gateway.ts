import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { type OnGatewayConnection, type OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import { ErrorCode, Role, SocketNamespace } from '@medibook/shared';
import { type Namespace, type Socket } from 'socket.io';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { resolveAccessToken } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { doctorRoom, userRoom } from './rooms';
import { SocketConnectionLimiter } from './socket-rate-limit';

interface NotificationSocketData {
  user?: AuthPrincipal;
  /** DoctorProfile.id when the user is a doctor. */
  doctorId?: string;
}

/**
 * `/notifications` (SYSTEM_DESIGN 7.1, 7.2): the access token is checked once, at the handshake
 * (`auth.token`), with the same rules as JwtAuthGuard (HS256, active user, tokenVersion).
 * After a token refresh the client reconnects with the new token.
 * A rejected handshake surfaces client-side as `connect_error` with message "UNAUTHORIZED".
 * The per-IP connection limit runs first (message "TOO_MANY_REQUESTS", see socket-rate-limit.ts),
 * so a handshake flood never reaches the JWT check or the database.
 */
@WebSocketGateway({ namespace: SocketNamespace.NOTIFICATIONS, transports: ['websocket'] })
export class NotificationsGateway implements OnGatewayInit<Namespace>, OnGatewayConnection {
  private readonly logger = new Logger(NotificationsGateway.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly connectionLimiter: SocketConnectionLimiter,
  ) {}

  afterInit(nsp: Namespace): void {
    nsp.use(this.connectionLimiter.middleware(nsp.name));
    nsp.use((socket, next) => {
      this.authenticate(socket).then(
        (ok) => next(ok ? undefined : new Error(ErrorCode.UNAUTHORIZED)),
        (err: unknown) => {
          this.logger.warn(`Socket handshake failed: ${(err as Error).message}`);
          next(new Error(ErrorCode.UNAUTHORIZED));
        },
      );
    });
  }

  async handleConnection(socket: Socket): Promise<void> {
    const data = socket.data as NotificationSocketData;
    if (!data.user) {
      socket.disconnect(true);
      return;
    }
    const rooms = [userRoom(data.user.id)];
    if (data.doctorId) rooms.push(doctorRoom(data.doctorId));
    await socket.join(rooms);
  }

  private async authenticate(socket: Socket): Promise<boolean> {
    const auth = socket.handshake.auth as { token?: unknown } | undefined;
    const token = typeof auth?.token === 'string' ? auth.token : undefined;
    if (!token) return false;
    const user = await resolveAccessToken(this.jwt, this.prisma, token);
    if (!user) return false;
    const data = socket.data as NotificationSocketData;
    data.user = user;
    if (user.role === Role.DOCTOR) {
      const profile = await this.prisma.doctorProfile.findUnique({
        where: { userId: user.id },
        select: { id: true },
      });
      data.doctorId = profile?.id;
    }
    return true;
  }
}
