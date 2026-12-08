# Changelog

Formato inspirado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

### Adicionado

- Paginação e filtros em `GET /transactions` (`page`, `limit`, `type`, `accountId`, `categoryId`, `from`, `to`); sem parâmetros, a resposta continua sendo o array simples de antes.
- DTOs com validação para categorias, orçamentos, metas financeiras e `POST /open-finance/connections`.
- Filtro global de exceções com envelope de erro compatível com o cliente web (`{ statusCode, message, error }`).
- Cabeçalhos de segurança na API (sem nova dependência).
- Rate limit em memória para `POST /auth/register` e `POST /auth/login` (5 tentativas por minuto por IP).
- `LICENSE` (MIT), `CONTRIBUTING.md` e este `CHANGELOG.md`.

### Corrigido

- `ENCRYPTION_KEY` nos exemplos de ambiente: o código espera base64 de 32 bytes (`openssl rand -base64 32`), não hex — o exemplo antigo quebrava a inicialização da API.
- `apps/api/.env.example` alinhado com o código: `JWT_EXPIRES_IN=1h`, `DATABASE_URL_DIRECT`, `OPEN_FINANCE_WEBHOOK_SECRET`, `SYNC_RATE_LIMIT_MINUTES`, `API_PORT`/`WEB_ORIGIN`; `JWT_REFRESH_EXPIRES_IN` e `TOTP_ISSUER` marcados como não usados/lidos.
- Webhook Open Finance: `event_id` ausente agora retorna 400; duplicata continua idempotente (200); outros erros de banco não são mais engolidos.
- Validação de `POST /transactions`: `type` restrito a `income`/`expense`/`transfer`, `amountCents` inteiro diferente de zero, `date` validada e `categoryId` com checagem de propriedade.
- `next.config.ts` da web agora inclui as configurações que estavam órfãs em `next.config.js` (`reactStrictMode`, `output: standalone`, `transpilePackages`).
- README: removida seção duplicada "Sem Docker (execução local)" e corrigido o comando de geração da `ENCRYPTION_KEY`.

### Removido

- `eslint.config.mjs` (sombreado por `eslint.config.js`), `apps/web/next.config.js` (mesclado no `.ts`) e `jest.config.js` órfãos em `apps/api`, `packages/validation` e `packages/money` (o projeto usa vitest).
