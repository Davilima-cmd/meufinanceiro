/**
 * Cabeçalhos de segurança (o essencial do helmet, sem nova dependência —
 * o CI usa `pnpm install --frozen-lockfile` e o lockfile não pode ser
 * regenerado aqui).
 *
 * A API só serve JSON: `Content-Security-Policy: default-src 'none'` é
 * seguro e `X-Frame-Options: DENY` impede embed em iframes. Não incluímos
 * `Cross-Origin-*` para não interferir no CORS já configurado em main.ts.
 */
interface SecurityHeadersResponse {
  setHeader(name: string, value: string | string[]): void;
}

export function securityHeaders(
  _req: unknown,
  res: SecurityHeadersResponse,
  next: () => void,
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  next();
}
