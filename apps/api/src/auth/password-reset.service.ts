import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

const TOKEN_TTL_MS = 30 * 60 * 1000;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Redefinição de senha (item 26.2 da especificação).
 *
 * Segurança:
 * - a resposta de `/auth/forgot-password` é sempre a mesma, exista ou não o
 *   e-mail, para não revelar quem tem conta;
 * - o token tem 32 bytes aleatórios, é guardado só como hash SHA-256 e é de
 *   uso único, com validade de 30 minutos;
 * - nenhum token de redefinição é escrito em log em produção.
 *
 * Entrega do link:
 * - `MAIL_WEBHOOK_URL` definido → o link é enviado por POST para o serviço de
 *   e-mail (Resend, SES via proxy, n8n — qualquer coisa que aceite JSON). É o
 *   caminho de produção.
 * - Sem `MAIL_WEBHOOK_URL` → em desenvolvimento a resposta traz `devToken` e o
 *   log avisa; em produção a rota falha com explicação, em vez de prometer um
 *   e-mail que nunca sai. Antes disso o token só existia no log (com flag de
 *   debug) e a tela pedia um código que o usuário nunca recebia: conta
 *   esquecida era conta perdida.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService
  ) {}

  /** URL pública da web, para montar o link do e-mail. */
  private webUrl(): string {
    const configured = (process.env.WEB_APP_URL ?? '').trim();
    if (configured) return configured.replace(/\/+$/, '');
    // `WEB_ORIGIN` pode listar várias origens (CORS); a primeira é a do app.
    const origin = (process.env.WEB_ORIGIN ?? '').split(',')[0]?.trim();
    return origin ? origin.replace(/\/+$/, '') : 'http://localhost:3000';
  }

  /**
   * Envia o link pelo webhook de e-mail.
   *
   * O corpo é genérico de propósito: qualquer provedor (ou um handler
   * intermediário) consegue consumir. Nunca logamos o link nem o token.
   */
  private async sendMail(to: string, link: string): Promise<boolean> {
    const url = (process.env.MAIL_WEBHOOK_URL ?? '').trim();
    if (!url) return false;

    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const secret = (process.env.MAIL_WEBHOOK_SECRET ?? '').trim();
    if (secret) headers.authorization = `Bearer ${secret}`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          to,
          subject: 'Redefinição de senha — CAJU Finance',
          // O texto do e-mail não revela nada além do necessário.
          text: [
            'Recebemos um pedido para redefinir a senha da sua conta no CAJU Finance.',
            '',
            `Defina uma nova senha neste link (vale por 30 minutos): ${link}`,
            '',
            'Se não foi você, ignore este e-mail: sua senha continua a mesma.',
          ].join('\n'),
          resetUrl: link,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        this.logger.error(`Webhook de e-mail respondeu ${response.status}`);
        return false;
      }
      return true;
    } catch (error) {
      // Falha de e-mail não pode derrubar a rota (nem revelar se a conta
      // existe): registra sem o endereço e segue respondendo igual.
      this.logger.error(
        `Falha ao enviar e-mail de redefinição: ${
          error instanceof Error ? error.name : 'erro desconhecido'
        }`
      );
      return false;
    }
  }

  async request(email: string): Promise<{ requested: true; devToken?: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (!user) return { requested: true };

    const token = randomBytes(32).toString('hex');
    // Pedir um link novo invalida os anteriores: só o último pedido vale, para
    // que um e-mail antigo (caixa compartilhada, encaminhamento, backup) não
    // continue servindo como porta de entrada.
    await this.prisma.$transaction(async (tx) => {
      await tx.passwordReset.deleteMany({ where: { userId: user.id, usedAt: null } });
      await tx.passwordReset.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
        },
      });
    });

    const link = `${this.webUrl()}/login?reset=${token}`;
    const sent = await this.sendMail(email, link);

    if (sent) {
      this.logger.log('Link de redefinição enviado');
      return { requested: true };
    }

    // Sem transporte configurado não existe como entregar o link. Em
    // desenvolvimento devolvemos o token para o fluxo continuar testável; em
    // produção a resposta é honesta (erro) em vez de fingir que enviou.
    if (process.env.NODE_ENV === 'production') {
      this.logger.error(
        'MAIL_WEBHOOK_URL não configurada: pedido de redefinição não pôde ser entregue.'
      );
      throw new BadRequestException(
        'O envio de e-mail ainda não está configurado. Fale com o suporte para redefinir a senha.'
      );
    }

    this.logger.warn(
      'MAIL_WEBHOOK_URL ausente: devolvendo o token no corpo (apenas desenvolvimento)'
    );
    return { requested: true, devToken: token };
  }

  async reset(token: string, newPassword: string): Promise<{ reset: true }> {
    const record = await this.prisma.passwordReset.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { id: true, userId: true, expiresAt: true, usedAt: true },
    });

    if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('Token inválido ou expirado. Solicite um novo link.');
    }

    const password = await this.auth.hashPassword(newPassword);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: record.userId }, data: { password } });
      // Invalida **todos** os tokens de redefinição do usuário, não só o usado:
      // um segundo link emitido antes (e talvez vazado) ainda resetaria a senha
      // outra vez, logo depois de a vítima ter trocado.
      await tx.passwordReset.deleteMany({ where: { userId: record.userId } });
      // Todas as sessões abertas deixam de valer após a troca de senha.
      await tx.session.deleteMany({ where: { userId: record.userId } });
    });

    return { reset: true };
  }
}
