import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Prisma } from '@prisma/client';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import type { IncomingMessage } from 'http';
import { PrismaService } from '../prisma/prisma.service';
import { SyncService } from '../sync/sync.service';
import { AuditLog, AuditAction } from '../audit/audit-log.decorator';
import { PluggyService } from './pluggy.service';
import { CreateConnectTokenDto } from './dto/create-connect-token.dto';

interface AuthenticatedRequest extends Request {
  user: { userId: string };
}

@Controller('open-finance')
export class OpenFinanceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly syncService: SyncService,
    private readonly pluggyService: PluggyService,
  ) {}

  @Get('connections')
  @UseGuards(AuthGuard('jwt'))
  async listConnections(@Req() req: AuthenticatedRequest) {
    return this.prisma.bankConnection.findMany({
      where: { userId: req.user.userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        provider: true,
        providerAccountId: true,
        status: true,
        consentId: true,
        expiresAt: true,
        createdAt: true,
        updatedAt: true,
        account: { select: { id: true, name: true } },
      },
    });
  }

  @Post('connections')
  @UseGuards(AuthGuard('jwt'))
  @AuditLog(AuditAction.ACCOUNT_CONNECT)
  async connect(
    @Req() req: AuthenticatedRequest,
    @Body()
    dto: { provider: string; providerAccountId: string; accountId: string }
  ) {
    // A conta vinculada precisa pertencer ao usuário autenticado: sem esta
    // checagem, um usuário poderia apontar a conexão para a conta de outro.
    const account = await this.prisma.financialAccount.findFirst({
      where: { id: dto.accountId, userId: req.user.userId },
      select: { id: true },
    });
    if (!account) {
      throw new NotFoundException('Conta não encontrada');
    }

    return this.prisma.bankConnection.create({
      data: {
        userId: req.user.userId,
        provider: dto.provider,
        providerAccountId: dto.providerAccountId,
        accountId: account.id,
        status: 'active',
      },
    });
  }

  /**
   * Cria um Connect Token da Pluggy para o usuário autenticado.
   *
   * O token (válido por 30 min) é o único dado devolvido ao frontend: as
   * credenciais da Pluggy (`PLUGGY_CLIENT_ID` / `PLUGGY_CLIENT_SECRET`)
   * ficam só no servidor. Sem `clientUserId`, o token é vinculado ao
   * usuário autenticado.
   */
  @Post('connect-token')
  @UseGuards(AuthGuard('jwt'))
  async createConnectToken(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateConnectTokenDto,
  ) {
    return this.pluggyService.createConnectToken({
      userId: req.user.userId,
      clientUserId: dto.clientUserId,
      itemId: dto.itemId,
    });
  }

  @Patch('connections/:id/revoke')
  @UseGuards(AuthGuard('jwt'))
  @AuditLog(AuditAction.ACCOUNT_REVOKE)
  async revoke(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.prisma.bankConnection.update({
      where: { id, userId: req.user.userId },
      data: { status: 'disconnected' },
    });
  }

  @Get('consents')
  @UseGuards(AuthGuard('jwt'))
  async listConsents(@Req() req: AuthenticatedRequest) {
    return this.prisma.consent.findMany({
      where: { userId: req.user.userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Post('sync')
  @UseGuards(AuthGuard('jwt'))
  async syncNow(@Req() req: AuthenticatedRequest) {
    return this.syncService.reconcileUser(req.user.userId, {
      trigger: 'manual',
    });
  }

  @Post('reconcile')
  @UseGuards(AuthGuard('jwt'))
  async reconcile(@Req() req: AuthenticatedRequest) {
    return this.syncService.reconcileUser(req.user.userId, {
      trigger: 'manual',
    });
  }

  /**
   * Recebe eventos do provedor Open Finance.
   *
   * Sem autenticação: a origem é o provedor, não o usuário. A integridade é
   * garantida por assinatura HMAC-SHA256 do corpo bruto, comparada em tempo
   * constante. `OPEN_FINANCE_WEBHOOK_SECRET` é obrigatória em produção.
   */
  @Post('webhooks/:provider')
  async webhook(
    @Param('provider') provider: string,
    @Body() payload: unknown,
    @Req() req: IncomingMessage & { rawBody?: Buffer }
  ) {
    this.verifyWebhookSignature(req, payload);

    const eventId =
      typeof payload === 'object' &&
      payload !== null &&
      'event_id' in (payload as Record<string, unknown>)
        ? String((payload as Record<string, unknown>)['event_id'])
        : randomUUID();
    // Idempotência: evento duplicado é ignorado silenciosamente.
    await this.prisma.webhookEvent
      .create({
        data: {
          provider,
          eventId,
          payload: payload as Prisma.JsonObject,
          processed: false,
        },
      })
      .catch(() => undefined);
    return { received: true };
  }

  /** Confere a assinatura HMAC do webhook; falha fechado quando não há segredo. */
  private verifyWebhookSignature(
    req: IncomingMessage & { rawBody?: Buffer },
    payload: unknown
  ): void {
    const secret = process.env.OPEN_FINANCE_WEBHOOK_SECRET?.trim();

    if (!secret) {
      if (process.env.NODE_ENV === 'production') {
        throw new UnauthorizedException('Webhook desabilitado: segredo não configurado');
      }
      return; // desenvolvimento: sandbox local sem assinatura
    }

    const header = req.headers['x-webhook-signature'];
    const provided = Array.isArray(header) ? header[0] : header;
    if (!provided) {
      throw new UnauthorizedException('Assinatura do webhook ausente');
    }

    const body = req.rawBody?.toString('utf8') ?? JSON.stringify(payload ?? {});
    const expected = createHmac('sha256', secret).update(body).digest('hex');
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expected, 'utf8');

    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException('Assinatura do webhook inválida');
    }
  }
}
