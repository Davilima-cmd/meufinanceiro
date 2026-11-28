import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { CronController, CronSecretGuard } from '../src/cron/cron.controller';
import type { RecurrencesService } from '../src/recurrences/recurrences.service';
import type { SyncService } from '../src/sync/sync.service';
import type { WebhookConsumerService } from '../src/open-finance/webhook-consumer.service';
import type { PrismaService } from '../src/prisma/prisma.service';

/**
 * Rotas de cron.
 *
 * O agendamento em processo não sobrevive na Vercel (a invocação morre e o
 * `setInterval` junto), então recorrências e reconciliação diária precisam de
 * uma rota que um cron externo chame. O que estes testes protegem: a rota não
 * pode ficar aberta — sem segredo configurado ela nem existe, e com segredo
 * só aceita quem o apresenta.
 */

const recurrencesMock = { run: vi.fn() };
const syncMock = { runDailyReconciliation: vi.fn() };
const webhooksMock = { processPending: vi.fn() };
const prismaMock = {
  session: { deleteMany: vi.fn() },
  passwordReset: { deleteMany: vi.fn() },
  webhookEvent: { deleteMany: vi.fn() },
};

function controller() {
  return new CronController(
    recurrencesMock as unknown as RecurrencesService,
    syncMock as unknown as SyncService,
    webhooksMock as unknown as WebhookConsumerService,
    prismaMock as unknown as PrismaService
  );
}

function contextWith(headers: Record<string, string | string[] | undefined>) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  } as never;
}

describe('CronSecretGuard', () => {
  const original = process.env.CRON_SECRET;

  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  it('responde 404 quando o segredo não está configurado (rota inexistente)', () => {
    delete process.env.CRON_SECRET;
    expect(() => new CronSecretGuard().canActivate(contextWith({}))).toThrow(NotFoundException);
  });

  it('recusa sem credencial', () => {
    process.env.CRON_SECRET = 'segredo-de-cron';
    expect(() => new CronSecretGuard().canActivate(contextWith({}))).toThrow(UnauthorizedException);
  });

  it('recusa credencial errada', () => {
    process.env.CRON_SECRET = 'segredo-de-cron';
    expect(() =>
      new CronSecretGuard().canActivate(contextWith({ 'x-cron-secret': 'outro' }))
    ).toThrow(UnauthorizedException);
  });

  it('aceita o header x-cron-secret', () => {
    process.env.CRON_SECRET = 'segredo-de-cron';
    expect(
      new CronSecretGuard().canActivate(contextWith({ 'x-cron-secret': 'segredo-de-cron' }))
    ).toBe(true);
  });

  it('aceita Authorization: Bearer (formato que a Vercel Cron envia)', () => {
    process.env.CRON_SECRET = 'segredo-de-cron';
    expect(
      new CronSecretGuard().canActivate(contextWith({ authorization: 'Bearer segredo-de-cron' }))
    ).toBe(true);
  });
});

describe('CronController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    recurrencesMock.run.mockResolvedValue({ created: 3 });
    syncMock.runDailyReconciliation.mockResolvedValue(undefined);
    webhooksMock.processPending.mockResolvedValue({
      inspected: 0,
      processed: 0,
      ignored: 0,
      usersSynced: 0,
    });
    prismaMock.session.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.passwordReset.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.webhookEvent.deleteMany.mockResolvedValue({ count: 0 });
  });

  it('processa os webhooks pendentes antes da conciliação', async () => {
    webhooksMock.processPending.mockResolvedValue({
      inspected: 4,
      processed: 3,
      ignored: 1,
      usersSynced: 2,
    });

    const result = await controller().daily();

    expect(webhooksMock.processPending).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ webhooksInspected: 4, webhooksProcessed: 3 });
    // Ordem importa: o evento diz quais usuários precisam sincronizar.
    expect(webhooksMock.processPending.mock.invocationCallOrder[0]).toBeLessThan(
      syncMock.runDailyReconciliation.mock.invocationCallOrder[0]
    );
  });

  it('roda recorrências de todos os usuários e a reconciliação diária', async () => {
    const result = await controller().daily();

    expect(result).toMatchObject({ ok: true, recurrencesCreated: 3 });
    // Sem `userId`: cron não é de um usuário só.
    expect(recurrencesMock.run).toHaveBeenCalledWith();
    expect(syncMock.runDailyReconciliation).toHaveBeenCalledTimes(1);
  });

  it('propaga falha em vez de devolver ok falso', async () => {
    recurrencesMock.run.mockRejectedValue(new Error('banco fora do ar'));

    await expect(controller().daily()).rejects.toThrow('banco fora do ar');
    expect(syncMock.runDailyReconciliation).not.toHaveBeenCalled();
  });

  it('poda sessões, tokens e webhooks vencidos no fim da rotina diária', async () => {
    // Sem esta poda, sessão expirada e token usado ficavam para sempre: a
    // tabela só encolhia em cascade quando o usuário era excluído.
    prismaMock.session.deleteMany.mockResolvedValue({ count: 7 });
    prismaMock.passwordReset.deleteMany.mockResolvedValue({ count: 3 });
    prismaMock.webhookEvent.deleteMany.mockResolvedValue({ count: 11 });

    const result = await controller().daily();

    expect(result.pruned).toEqual({
      sessionsDeleted: 7,
      passwordResetsDeleted: 3,
      webhookEventsDeleted: 11,
    });
    // O corte é por data de expiração — nunca apaga sessão ainda válida.
    const where = prismaMock.session.deleteMany.mock.calls[0][0].where as {
      expiresAt: { lt: Date };
    };
    expect(where.expiresAt.lt.getTime()).toBeLessThan(Date.now());
    // Eventos de webhook: só os já processados (pendente não pode ser perdido).
    expect(prismaMock.webhookEvent.deleteMany.mock.calls[0][0].where.processed).toBe(true);
    // E a poda roda depois do que importa para o usuário.
    expect(prismaMock.session.deleteMany.mock.invocationCallOrder[0]).toBeGreaterThan(
      syncMock.runDailyReconciliation.mock.invocationCallOrder[0]
    );
  });
});
