import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

/**
 * Rate limit em memória para endpoints sensíveis (login/registro):
 * 5 tentativas por minuto por IP, por rota.
 *
 * Sem dependências e sem estado em banco — o bloqueio vive só na memória
 * do processo. Em produção com mais de uma réplica, cada réplica tem seu
 * próprio contador (limitação conhecida; um store compartilhado, ex. Redis,
 * é trabalho futuro). O bloqueio não é registrado na auditoria: o guard é
 * propositalmente sem dependências; registrar lockouts no AuditLog exigiria
 * injetar o PrismaService aqui.
 */
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 5;
// Teto de segurança contra crescimento ilimitado do mapa (IPs distintos).
const MAX_TRACKED_KEYS = 10_000;

interface RateLimitRequest {
  ip?: string;
  method?: string;
  route?: { path?: string };
  url?: string;
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly attempts = new Map<string, number[]>();

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RateLimitRequest>();
    const ip = req.ip ?? 'unknown';
    const route = req.route?.path ?? req.url ?? 'unknown';
    const key = `${req.method ?? 'UNKNOWN'}:${route}:${ip}`;
    const now = Date.now();

    const recent = (this.attempts.get(key) ?? []).filter(
      (timestamp) => now - timestamp < WINDOW_MS
    );
    if (recent.length >= MAX_ATTEMPTS) {
      throw new HttpException(
        'Muitas tentativas. Tente novamente em instantes.',
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    recent.push(now);
    this.attempts.set(key, recent);
    if (this.attempts.size > MAX_TRACKED_KEYS) {
      this.attempts.clear();
    }
    return true;
  }
}
