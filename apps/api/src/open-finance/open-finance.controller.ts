import {
  BadRequestException,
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
import { createHmac, timingSafeEqual } from 'crypto';
import type { IncomingMessage } from 'http';
import { PrismaService } from '../prisma/prisma.service';
import { SyncService } from '../sync/sync.service';
import { AuditLog, AuditAction } from '../audit/audit-log.decorator';
import { ConnectConnectionDto } from './dto/connect-connection.dto';

interface AuthenticatedRequest extends Request {
  user: { userId: string };
}

@Controller('open-finance')
export class OpenFinanceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly syncService: SyncService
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
    @Body() dto: ConnectConnectionDto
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

    // event_id é obrigatório: sem ele não há idempotência — antes o código
    // gerava um UUID aleatório e eventos duplicados viravam registros novos.
    const rawEventId =
      typeof payload === 'object' && payload !== null
        ? (payload as Record<string, unknown>)['event_id']
        : undefined;
    if (typeof rawEventId !== 'string' || rawEventId.trim() === '') {
      throw new BadRequestException('event_id é obrigatório no webhook');
    }
    const eventId = rawEventId.trim();

    try {
      await this.prisma.webhookEvent.create({
        data: {
          provider,
          eventId,
          payload: payload as Prisma.JsonObject,
          processed: false,
        },
      });
    } catch (error) {
      // Duplicata (unique provider+eventId) -> idempotente, retorna 200.
      // Qualquer outro erro de banco deve falhar — nunca engolir com
      // .catch(() => undefined), ou falhas somem em silêncio.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return { received: true, duplicate: true };
      }
      throw error;
    }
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
