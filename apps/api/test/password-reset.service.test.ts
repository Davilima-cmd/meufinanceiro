import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { PasswordResetService } from '../src/auth/password-reset.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { AuthService } from '../src/auth/auth.service';

/**
 * Regras do item 26.2: nunca revelar se o e-mail existe, token de uso único com
 * prazo, e troca de senha que invalida as sessões abertas.
 */

const prismaMock = {
  user: { findUnique: vi.fn(), update: vi.fn() },
  passwordReset: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
  session: { deleteMany: vi.fn() },
  $transaction: vi.fn(),
} as unknown as PrismaService;

const txMock = {
  user: { update: vi.fn() },
  passwordReset: { update: vi.fn(), deleteMany: vi.fn(), create: vi.fn() },
  session: { deleteMany: vi.fn() },
};

const authMock = {
  hashPassword: vi.fn(async () => 'novo-hash'),
} as unknown as AuthService;

function service() {
  return new PasswordResetService(prismaMock, authMock);
}

beforeEach(() => {
  vi.clearAllMocks();
  // Duas formas de $transaction: callback (redefinição) e array (pedido).
  (prismaMock.$transaction as unknown as ReturnType<typeof vi.fn>).mockImplementation(
    async (arg: unknown) =>
      typeof arg === 'function' ? (arg as (tx: typeof txMock) => unknown)(txMock) : arg
  );
  (txMock.user.update as ReturnType<typeof vi.fn>).mockResolvedValue({});
  (txMock.passwordReset.update as ReturnType<typeof vi.fn>).mockResolvedValue({});
  (txMock.passwordReset.deleteMany as ReturnType<typeof vi.fn>).mockResolvedValue({ count: 1 });
  (txMock.passwordReset.create as ReturnType<typeof vi.fn>).mockResolvedValue({});
  (txMock.session.deleteMany as ReturnType<typeof vi.fn>).mockResolvedValue({ count: 2 });
  (prismaMock.passwordReset.deleteMany as ReturnType<typeof vi.fn>).mockResolvedValue({ count: 1 });
  (prismaMock.passwordReset.create as ReturnType<typeof vi.fn>).mockResolvedValue({});
});

describe('PasswordResetService — pedido', () => {
  it('responde igual quando o e-mail não existe (não revela cadastro)', async () => {
    (prismaMock.user.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    await expect(service().request('ninguem@ex.com')).resolves.toEqual({ requested: true });
    expect(txMock.passwordReset.create).not.toHaveBeenCalled();
  });

  it('cria token com hash (nunca em texto puro) e prazo de 30 minutos', async () => {
    (prismaMock.user.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'user-1' });

    const before = Date.now();
    await service().request('davi@ex.com');

    const arg = (txMock.passwordReset.create as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      data: { tokenHash: string; expiresAt: Date; userId: string };
    };
    expect(arg.data.userId).toBe('user-1');
    expect(arg.data.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    const ttl = arg.data.expiresAt.getTime() - before;
    expect(ttl).toBeGreaterThan(29 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(31 * 60 * 1000);
  });

  it('descartar os links anteriores ao pedir um novo', async () => {
    // Um link antigo (e-mail encaminhado, caixa compartilhada) não pode
    // continuar valendo depois que a pessoa pede outro.
    (prismaMock.user.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'user-1' });

    await service().request('davi@ex.com');

    expect(txMock.passwordReset.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', usedAt: null },
    });
    // Ambos dentro da mesma transação: nunca existe momento sem link válido
    // por causa de uma falha no meio.
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
  });

  it('entrega o link pelo webhook de e-mail e não devolve o token', async () => {
    // O bug que esta cobertura protege: a rota respondia "enviamos um link"
    // sem existir transporte nenhum, e a conta ficava irrecuperável.
    (prismaMock.user.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'user-1' });
    process.env.MAIL_WEBHOOK_URL = 'https://mail.exemplo.test/send';
    process.env.WEB_APP_URL = 'https://app.caju.test';
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await service().request('davi@ex.com');

    expect(result).toEqual({ requested: true });
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body
    ) as { to: string; resetUrl: string };
    expect(body.to).toBe('davi@ex.com');
    // O link aponta para a tela de login com o token, no domínio da web.
    expect(body.resetUrl.startsWith('https://app.caju.test/login?reset=')).toBe(true);
    vi.unstubAllGlobals();
    delete process.env.MAIL_WEBHOOK_URL;
    delete process.env.WEB_APP_URL;
  });

  it('em produção, sem transporte de e-mail, admite a falha em vez de mentir', async () => {
    (prismaMock.user.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'user-1' });
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    await expect(service().request('davi@ex.com')).rejects.toBeInstanceOf(BadRequestException);

    process.env.NODE_ENV = previous;
  });
});

describe('PasswordResetService — redefinição', () => {
  const valid = {
    id: 'reset-1',
    userId: 'user-1',
    expiresAt: new Date(Date.now() + 60_000),
    usedAt: null,
  };

  it('grava a nova senha, marca o token como usado e encerra as sessões', async () => {
    (prismaMock.passwordReset.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(valid);

    await service().reset('a'.repeat(64), 'senha-nova-123');

    expect(txMock.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { password: 'novo-hash' },
    });
    // Todos os tokens do usuário caem, não só o usado: um segundo link emitido
    // antes ainda resetaria a senha depois da troca.
    expect(txMock.passwordReset.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
    });
    expect(txMock.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
  });

  it('recusa token expirado', async () => {
    (prismaMock.passwordReset.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...valid,
      expiresAt: new Date(Date.now() - 1000),
    });
    await expect(service().reset('b'.repeat(64), 'senha-nova-123')).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(txMock.user.update).not.toHaveBeenCalled();
  });

  it('recusa reutilização de token já usado', async () => {
    (prismaMock.passwordReset.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...valid,
      usedAt: new Date(),
    });
    await expect(service().reset('c'.repeat(64), 'senha-nova-123')).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('recusa token inexistente', async () => {
    (prismaMock.passwordReset.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    await expect(service().reset('d'.repeat(64), 'senha-nova-123')).rejects.toBeInstanceOf(
      BadRequestException
    );
  });
});
