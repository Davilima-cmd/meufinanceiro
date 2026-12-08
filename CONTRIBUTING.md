# Contribuindo — Meu Financeiro

## Setup

```sh
cp .env.example .env   # edite os valores (veja a tabela no README)
pnpm install
pnpm dev
```

## Verificações (obrigatórias antes de abrir PR)

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

O CI do GitHub Actions roda as mesmas verificações em todo PR para `main`.

## Regras

- Nunca comite arquivos `.env` com valores reais nem segredos — o CI roda Gitleaks.
- Nunca use dados bancários reais: só sandbox e dados fictícios (ver `docs/security.md`).
- Commits curtos e descritivos, de preferência no formato convencional (`feat:`, `fix:`, `docs:`, `chore:`).
- Toda mudança de comportamento da API precisa de teste ou de justificativa no PR.
- Mudanças de contrato (DTOs, respostas) precisam manter compatibilidade com a web ou atualizar `apps/web/src/lib/api.ts` junto.

## Fluxo de PR

1. Crie uma branch a partir de `main` (`improvement/<assunto>` ou `fix/<assunto>`).
2. Abra o PR para `main` descrevendo o que mudou e o que ficou pendente.
3. Aguarde o CI verde e a revisão antes de mergear.
