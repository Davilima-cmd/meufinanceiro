import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  HttpCode,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { SkipCsrf } from '../common/skip-csrf.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RecurrencesService } from '../recurrences/recurrences.service';
import { SyncService } from '../sync/sync.service';
import { WebhookConsumerService } from '../open-finance/webhook-consumer.service';

/**
 * Tarefas periódicas em ambiente serverless.
 *
 * O `SyncModule` já agenda as rotinas internas com `setInterval` de 1 hora —
 * isso funciona em container (Docker/Azure), mas **não na Vercel**: cada
 * requisição é uma invocação curta e o processo morre depois dela, então o
 * timer nunca dispara mais de uma vez. Na prática, recorrências e
 * reconciliação diária simplesmente não rodavam em produção.
 *
 * Aqui a mesma rotina fica exposta numa rota que um cron externo chama. A
 * autenticação é por segredo compartilhado (`CRON_SECRET`), não por JWT de
 * usuário: cron não tem sessão. Sem `CRON_SECRET` configurado a rota responde
 * 404 (não existe), em vez de ficar aberta.
 */

/** Comparação em tempo constante — o segredo não pode vazar byte a byte. */
function secretMatches(expected: string, provided: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

@Injectable()
export class CronSecretGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.CRON_SECRET?.trim();
    // Sem segredo configurado a rota não deve existir: 404 em vez de 401,
    // porque nem confirmamos que o endpoint está montado.
    if (!expected) {
      throw new NotFoundException('Not found');
    }

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
    }>();
    const raw =
      request.headers['x-cron-secret'] ??
      // A Vercel manda `Authorization: Bearer $CRON_SECRET` nos crons dela.
      (typeof request.headers.authorization === 'string'
        ? request.headers.authorization.replace(/^Bearer\s+/i, '')
        : undefined);
    const provided = Array.isArray(raw) ? raw[0] : raw;

    if (!provided || !secretMatches(expected, provided)) {
      throw new UnauthorizedException('Credencial de cron inválida.');
    }
    return true;
  }
}

@Controller('cron')
@SkipCsrf()
export class CronController {
  constructor(
    private readonly recurrences: RecurrencesService,
    private readonly sync: SyncService,
    private readonly webhooks: WebhookConsumerService,
    private readonly prisma: PrismaService
  ) {}

  /**
   * Apaga linhas efêmeras já vencidas.
   *
   * `sessions`, `password_resets` e `webhook_events` só saíam em cascade com o
   * usuário: uma conta ativa acumulava anos de sessões revogadas, tokens
   * expirados e eventos de webhook processados. Além do espaço, cada linha
   * antiga é dado sensível guardado sem motivo — e a política de retenção em
   * `docs/security.md` promete o contrário.
   *
   * Os limites são folgados de propósito (o histórico útil continua):
   * - sessões: 30 dias depois de expirarem;
   * - tokens de redefinição: 7 dias depois de expirarem ou serem usados;
   * - eventos de webhook: 30 dias depois de processados.
   *
   * `Session` não tem `revokedAt`: logout já apaga a linha, então o que sobra
   * na tabela é sessão vencida por tempo — e essa não serve para mais nada.
   */
  async pruneEphemeral() {
    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 24 * 60 * 60 * 1000);

    const [sessions, resets, webhooks] = await Promise.all([
      this.prisma.session.deleteMany({ where: { expiresAt: { lt: daysAgo(30) } } }),
      this.prisma.passwordReset.deleteMany({
        where: {
          createdAt: { lt: daysAgo(7) },
          OR: [{ expiresAt: { lt: new Date(now) } }, { usedAt: { not: null } }],
        },
      }),
      this.prisma.webhookEvent.deleteMany({
        where: { processed: true, createdAt: { lt: daysAgo(30) } },
      }),
    ]);

    return {
      sessionsDeleted: sessions.count,
      passwordResetsDeleted: resets.count,
      webhookEventsDeleted: webhooks.count,
    };
  }

  /**
   * Roda as tarefas periódicas: gera lançamentos de recorrência vencidos de
   * **todos** os usuários e reconcilia os bancos conectados há mais de 24h.
   *
   * É idempotente (o cursor `nextRunAt` avança na mesma transação da criação),
   * então chamar duas vezes no mesmo dia não duplica lançamento.
   */
  @Post('daily')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CronSecretGuard)
  async daily() {
    const recurrences = await this.recurrences.run();
    /**
     * Eventos de webhook primeiro: eles dizem **quais** usuários precisam
     * sincronizar agora e quais conexões foram revogadas. Sem isso a tabela
     * `webhook_events` só acumulava linhas com `processed: false` e o aviso do
     * provedor chegava ao app apenas na conciliação diária.
     */
    const webhooks = await this.webhooks.processPending();
    await this.sync.runDailyReconciliation();
    // Poda por último: se ela falhar, as tarefas que importam para o usuário
    // já rodaram.
    const pruned = await this.pruneEphemeral();
    return {
      ok: true,
      pruned,
      recurrencesCreated: recurrences.created,
      webhooksInspected: webhooks.inspected,
      webhooksProcessed: webhooks.processed,
      usersSyncedByWebhook: webhooks.usersSynced,
    };
  }

  /** Mesma rotina por GET, para crons que só fazem requisição simples. */
  @Get('daily')
  @UseGuards(CronSecretGuard)
  async dailyGet() {
    return this.daily();
  }

  /** Diagnóstico: confirma que a rota existe e o segredo está configurado. */
  @Get('status')
  @UseGuards(CronSecretGuard)
  status() {
    return { ok: true, secretConfigured: Boolean(process.env.CRON_SECRET?.trim()) };
  }
}
