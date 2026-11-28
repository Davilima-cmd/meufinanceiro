# Auditoria completa — CAJU Finance (meufinanceiro)

**Data:** 28/11/2026 · **Branch:** `arena/1b18c972-meufinanceiro` · **HEAD:** `644e5e9`
**Escopo:** app inteiro — API (NestJS), web (Next.js), mobile (Expo), pacotes compartilhados, infra (Vercel/Docker/CI) e documentação.
**Método:** leitura do código-fonte arquivo a arquivo, execução dos gates locais (`install`, `lint`, `typecheck`, `test`, `build`), inspeção do histórico do git e do histórico de CI no GitHub. **Nada foi alterado** além deste documento.

---

## 1. O que é o produto

Painel financeiro para um casal, em produção na Vercel (`meufinanceiro-davi-lima2.vercel.app`), com API separada. Três modos de uso:

| Modo | Como funciona |
|---|---|
| **Demonstração** | Snapshot fictício em `localStorage`, sem rede. É o estado inicial do app. |
| **API (web)** | Sessão em cookie `HttpOnly` `mf_session` + double submit CSRF (`mf_csrf` / `X-CSRF-Token`). |
| **API (mobile)** | Bearer JWT no `expo-secure`-less storage (por enquanto, estado em memória). |

14 rotas web, 77 endpoints na API, 19 modelos Prisma, 2 provedores de Open Finance (Pluggy real + sandbox fictício).

### Números medidos nesta auditoria

| Parte | Arquivos | Linhas | Testes |
|---|---|---|---|
| `apps/api/src` | 89 | 8.432 | **367** (45 arquivos em `apps/api/test`) |
| `apps/web/src` | 59 | 18.316 (5.000+ só de `styles.css`) | **166** (20 arquivos) |
| `apps/mobile` | 11 | 1.629 | **19** |
| `packages/*` | 14 | 1.571 | **56** |
| `docs/` | 11 | 2.455 | — |

**Total: 608 testes, todos passando.** Gates completos na seção 8.

---

## 2. Arquitetura, em uma página

```
apps/web (Next 16, App Router, 100% client-side data)
   │  fetch + credentials:'include'   (cookie HttpOnly)   ou Bearer (mobile)
   ▼
apps/api (NestJS 11, serverless na Vercel via api/index.ts)
   │  Prisma 6 ──► PostgreSQL (Supabase, pooler pgbouncer)
   ▼
Pluggy (Open Finance) ──webhook HMAC──► webhook_events ──► cron diário
```

- **Uma única fonte de estado no web:** `apps/web/src/lib/store.tsx` (1.016 linhas) expõe `useFinance()`; toda mutação passa por um helper `mutate(localUpdater, remote)` que aplica local no modo demo e chama a API no modo real. É um desenho simples e consistente — não há Redux, react-query nem duplicação de cache.
- **Conversão de contrato isolada:** `lib/api-snapshot.ts` traduz a resposta da API (centavos em string) para o `FinanceSnapshot` da UI. Um único ponto para corrigir quando a API muda.
- **Regras financeiras no servidor:** saldo é derivado do histórico, sempre em transação de banco (`apps/api/src/transactions/transactions.service.ts`). A web e o mobile só refletem.
- **Autorização centralizada:** `common/account-access.ts` + `account-access.service.ts` definem quem vê o quê (própria, `BALANCE_ONLY`, `FULL`), e nenhum controller repete `where: { userId }` à mão.
- **Serverless-first:** `bootstrap.ts` é compartilhado entre `main.ts` (Docker) e `api/index.ts` (Vercel); o cron virou rota HTTP com segredo porque `setInterval` não sobrevive em função serverless.

---

## 3. O que está bom (e por quê)

Esta seção existe porque o pedido foi "ler o que ele tem de bom" — e há bastante coisa acima da média de um app desse tamanho.

### 3.1 Dinheiro nunca em ponto flutuante
Colunas `Decimal(20,0)`, API em string de centavos, aritmética em `bigint`, e conversão explícita só na borda do banco:
`common/money.ts:17-31` (`decimalOperand` valida o formato e documenta que o Prisma recusa `bigint` em `increment`), `packages/money` com 53 testes. O parse do input do usuário (`lib/format.ts:23-60`) tem regra escrita para ambiguidade de milhar/decimal e **trunca** em vez de arredondar — o usuário vê o valor que digitou.

### 3.2 Sessão de verdade revogável
JWT *stateless* é o erro clássico desse tipo de app. Aqui cada login grava `sessions` e o token carrega `sid`; o `JwtStrategy.validate` checa a linha a cada requisição (`auth/session.service.ts:46-58`, `auth/jwt.strategy.ts:52-58`). Consequência real: logout e troca de senha invalidam o token na hora. O token nunca é guardado, só o SHA-256.

### 3.3 MFA não é decorativa
Escopo de token separado (`full` vs `mfa_pending`, `jwt.strategy.ts:11-24`): o token temporário só abre `/auth/mfa/verify`. `totpPendingSecret` é cifrado em repouso (`mfa.service.ts`). E o segredo **não vem do cliente** — a rota antiga que desenhava QR de `?secret=` foi fechada.

### 3.4 CSRF modelado corretamente para domínios diferentes
Como web e API estão em domínios distintos, `SameSite=None; Secure` é obrigatório e a proteção natural cai — o código devolve isso com double submit e comparação em tempo constante (`auth/csrf.guard.ts:44-56`, `session-cookie.ts:58-78`). Rotas públicas levam `@SkipCsrf()` para um cookie órfão não bloquear cadastro (bug que já aconteceu e está documentado no próprio arquivo). O filtro global limpa os cookies em todo `401` (`common/all-exceptions.filter.ts:55-63`). Encadeamento raro de ser feito certo.

### 3.5 Rate limit em duas camadas + bloqueio por conta
`ThrottlerGuard` global (120/min) e `@Throttle` apertado nas rotas sensíveis (login 10/min, cadastro 5/min, senha 3/min). Por cima, `login-throttle.service.ts` bloqueia **por conta** (5 falhas/15 min), com chave = SHA-256 do e-mail para não guardar PII em heap, teto de 10 mil entradas e eviction. Também não revela se a conta existe.

### 3.6 Cifragem em repouso com o detalhe certo
AES-256-GCM com prefixo `enc:` para evitar dupla cifragem, e — o ponto que quase todo mundo erra — **cifragem determinística** para os campos usados em `where` (`prisma/sensitive-fields.extension.ts:16-25`), com o filtro também cifrado. Usa Client Extension porque o `$use` foi removido no Prisma 6.14; há teste dedicado (`test/prisma/sensitive-fields.extension.test.ts`).

### 3.7 Webhook de Open Finance assinado e **consumido**
HMAC-SHA256 sobre o `rawBody` (não sobre o JSON re-serializado), `timingSafeEqual`, e gravação idempotente. Antes a tabela `webhook_events` só crescia; agora `webhook-consumer.service.ts` processa os pendentes no cron e **sempre** marca como processado (senão a mesma linha seria relida para sempre). Titularidade do item é conferida contra o `clientUserId` que nós enviamos (`open-finance-accounts.controller.ts:134-140`) — é a única prova confiável de que a conta é do usuário.

### 3.8 Cron com segredo, não com "está escondido"
`cron/cron.controller.ts`: sem `CRON_SECRET` a rota responde **404** (não existe) em vez de 401; comparação em tempo constante; aceita `x-cron-secret` e `Authorization: Bearer` (formato da Vercel). Recorrências são idempotentes por `nextRunAt`, geram **todas** as ocorrências vencidas (até 60) em vez de só uma, e desativam a recorrência se a conta foi excluída.

### 3.9 Exclusão de conta tratada como direito, não como DELETE
`auth.service.ts:154-184`: exige senha, revoga compartilhamentos, grava auditoria **antes** de apagar (com `userId` preservado no log e `SetNull` no cascade), e a linha duplicada de auditoria foi corrigida. É o art. 18 da LGPD implementado de forma defensável.

### 3.10 Auditoria com sanitização e teste de cobertura
`audit/audit-log.interceptor.ts` tem lista de campos sensíveis (`password`, `token`, `mfaCode`…) com `[REDACTED]`, e `test/audit.coverage.test.ts` exige o decorador em toda rota sensível — o mapa por rota virou só rede de segurança. Excelente padrão.

### 3.11 Erros e observabilidade
`AllExceptionsFilter` separa 5xx (log + Sentry) de 4xx (uma linha de warn), sem corpo da requisição no log. `common/sentry.ts` remove cookies, `authorization` e `x-csrf-token` no `beforeSend`. `health.controller.ts:11-19` tem `redactSecrets` porque mensagem do driver `pg` pode carregar a `DATABASE_URL` com senha — detalhe que quase ninguém lembra.

### 3.12 Validação e cabeçalhos
`ValidationPipe({ whitelist, forbidNonWhitelisted, transform })` global (`bootstrap.ts:104-110`) — campo extra no body é **erro**, não silêncio. Cabeçalhos de segurança na API e CSP completa no web (`next.config.ts:26-46`), incluindo `connect-src` limitado à própria API. `resolveMaxBodyBytes` trata `Number('1mb') → NaN` que desligava o limite em silêncio.

### 3.13 O frontend tem padrões, não telas soltas
`components/dialog.tsx` (481 linhas) substituiu `window.prompt`/`confirm` em todo o app, com foco inicial, `aria-modal`, Escape e retorno de foco. `money-input.tsx` resolve o campo monetário (backspace sobre "1.234,56", prefixo, preview). `date-field.tsx` (348 linhas) faz o mesmo para data. Tema claro/escuro com `data-theme` aplicado fora do shell (bug corrigido), `prefers-reduced-motion`, `prefers-contrast: more` e `tabular-nums` em todo número — três detalhes que quase nunca aparecem em projeto próprio.

### 3.14 Nenhum `any` solto
`grep` por `ts-ignore | ts-expect-error | : any` em `apps/` e `packages/` → **2 ocorrências**, ambas no shim do Prisma e desativadas com justificativa. `strict: true` em todo o monorepo, `verbatimModuleSyntax`, ESLint sem warnings (`--max-warnings=0`).

---

## 4. Achados — crítico

### C1. O banco de produção não tem 4 tabelas que o código usa
**Evidência:** `apps/api/prisma/schema.prisma` define 19 tabelas (`@@map`). As 5 migrations em `apps/api/prisma/migrations/` criam **15**:

```
faltam em todas as migrations:
  allocations            (rateio de despesas do casal)
  goal_contributions     (histórico de aportes de metas)
  net_worth_items        (patrimônio)
  recurrences            (recorrências)
  + users.totpPendingSecret  (MFA)
```

`grep -ril "allocations\|goal_contributions\|net_worth_items\|recurrences" apps/api/prisma/migrations/` → **nenhum resultado**.

**Impacto:** todo deploy que aplica migrations — e é exatamente o que o projeto manda fazer (`README.md:142,164,175,190,233`, `scripts/deploy.sh:121-122`, `scripts/deploy-azure.sh:79`) — sobe um schema onde **rateio, aportes em metas, patrimônio, recorrências e MFA** respondem erro 500 (`relation does not exist`). Isso não aparece em teste nenhum porque 100% da suíte da API usa mock do Prisma, e não aparece no `typecheck` porque os tipos vêm do `schema.prisma`, não do banco.

**Agravante:** `docs/revisao-2026-11-27.md` e o relatório anterior dão essas features como entregues em produção. Ou o banco de produção foi sincronizado por `prisma db push` (fora do controle de versão, sem histórico e sem volta), ou as telas estão quebradas agora. **É o primeiro item a verificar.**

**Correção sugerida:** `prisma migrate diff --from-migrations --to-schema-datamodel --script` para gerar a migration faltante, aplicar em homologação, e adicionar um job de CI que compare migrations × schema (`migrate diff --exit-code`).

---

## 5. Achados — alto

### A1. O secret scanning está quebrado e o CI está vermelho há semanas
**Evidência:** 100 runs da workflow CI no GitHub: **65 falhas / 14 sucessos**. O último run verde foi `147c7f1` (27/11 12:33). Todos os runs desde então falham no **mesmo step**: `Run Gitleaks` (job `Secret scanning`). O job `quality` (lint + typecheck + test + build) **passa**.

Rodei um scan equivalente local (regras de `generic-api-key`, `generic-secret`, `jwt`, `postgres-connection`, `private-key` + entropia ≥ 3.0/3.5, com as mesmas allowlists) sobre **todo o histórico** (1.478 blobs): **1 ocorrência, falsa positiva** (`postgresql://***` dentro do regex de `redactSecrets` em `health.controller.ts`) e 1 JWT fictício em teste. Nenhum segredo real.

**Conclusão:** não é vazamento — é a configuração do job que está quebrada (imagem `zricethezav/gitleaks:v8.28.0` + `.gitleaks.toml` com `[[allowlists]]`; o log do step não é acessível pela API e o sandbox não tem Docker para reproduzir). O efeito prático é grave do mesmo jeito: **a proteção contra vazamento de segredo não está rodando, e o "CI verde" não existe** — qualquer falha real de lint/teste passaria a ser ignorada por hábito.

**Correção sugerida:** trocar `docker run` por `gitleaks/gitleaks-action@v2` (ou baixar o binário), rodar `gitleaks detect --redact --verbose` num run manual para ver a mensagem real e, até resolver, manter o job fora do required status check para não bloquear merges por um problema de infraestrutura.

### A2. "Esqueci minha senha" não entrega o token a ninguém
**Evidência:** `auth/password-reset.service.ts:54-59` — a integração de e-mail "fica a cargo do provedor configurado em produção"; no código atual só existe `logger.log(...)` e, em desenvolvimento, `logger.warn` com o **token em claro**. A tela (`app/login/page.tsx:39-58`) promete "enviamos um link de redefinição válido por 30 minutos" e em seguida pede o **token** digitado (`mode === 'reset'`).

**Impacto:** em produção o usuário que esquece a senha **não tem como recuperar a conta** — não recebe e-mail, não tem link, e o campo pede um token que nunca chegou. Pior: o único lugar em que o token aparece é o log, que é justamente onde `password-reset.service.ts:20` promete não escrevê-lo.

**Correção sugerida:** ou integrar um provedor (Resend/SES) com o link `https://app/reset?token=…` e uma tela que leia `?token`, ou desabilitar a opção na UI até existir o e-mail. Meio-termo aceitável para beta: mostrar o token na tela apenas quando `NODE_ENV !== 'production'`.

### A3. Exclusão de conta (LGPD) está pronta na API e não existe na interface
**Evidência:** `DELETE /auth/account` implementado e testado (`auth.controller.ts:177-193`, `auth.service.ts:154-184`), método no cliente (`apps/web/src/lib/api.ts:516`), **mas nenhuma tela chama** — `grep -rn "api.deleteAccount" apps/web/src` → só teste. A seção "Privacidade e dados" de Configurações (`app/configuracoes/page.tsx:115-160`) não oferece exclusão, exportação de dados nem lista de sessões.

**Impacto:** o direito de eliminação existe no papel e é inalcançável pelo titular — que é o que a LGPD exige (art. 18, II). Some-se a isso: `deleteAccount`, `logoutAll`, `removeGoalContribution`, `revokeConnection`, `triggerSync`, `getConnections`, `updateCategory` e `updateGoal` são métodos do cliente **sem uso** na UI (8 de 57).

### A4. Configurações promete cifragem que não existe
**Evidência:** `app/configuracoes/page.tsx:150-155`: *"Campos sensíveis (documento, conta, chave Pix) são guardados com AES-256-GCM"*. O código cifra exatamente **dois** campos: `consent.externalId` e `bankConnection.providerAccountId` (`prisma/sensitive-fields.extension.ts:11-14`). Não existe coluna de documento, conta bancária ou chave Pix no schema.

**Impacto:** declaração de segurança falsa exibida ao usuário — em produto financeiro é o tipo de texto que vira problema jurídico. Correção de 1 linha: descrever o que é realmente cifrado (identificadores do provedor) e o que é protegido por outro meio (senha argon2, sessão em cookie HttpOnly).

### A5. Provedor de lista sem paginação
**Evidência:** `transactions.service.ts:44-66` — `findMany` sem `take`/`skip`. Em todo o `apps/api/src` há **21** `findMany` e **um único** `take` (`webhook-consumer.service.ts:48`). O snapshot do app carrega **todas** as transações em paralelo (`api-snapshot.ts:244-280`).

**Impacto:** com Open Finance ligado, um usuário com 3 anos de extrato traz dezenas de milhares de linhas numa resposta. A Vercel corta resposta em ~4,5 MB e a função tem timeout — o sintoma seria "app não abre mais", só para os usuários mais antigos (o pior tipo de bug: não reproduz em conta de teste). Também é o maior custo de banco hoje.

**Correção sugerida:** `?from&to&limit&cursor` em `/transactions` e janela padrão de 90 dias; a UI já agrupa por mês, então o filtro por período não muda a experiência.

---

## 6. Achados — médio

### M1. Aporte em meta usa `bigint` onde o próprio código diz que o Prisma recusa
`financial-goals.controller.ts:112` → `currentCents: { increment: amount }` com `amount: bigint`; `:141` → `decrement: BigInt(...)`. O resto do código passa por `decimalOperand()` justamente porque o Prisma rejeita `BigInt` em coluna `Decimal` — está escrito em `common/money.ts:14-24` e foi corrigido no commit `d80b9e6` ("envia centavos como string nas operações de saldo"). **O teste unitário consolida o erro** (`test/financial-goals.controller.test.ts:187` espera `increment: 25000n`), então nenhum gate pega.

Não consegui reproduzir contra banco neste sandbox (sem Postgres e `prisma generate` bloqueado por rede), por isso classifico como **provável bug de runtime**, não como confirmado. Se estiver certo, "aportar em meta" e "remover aporte" falham com erro de tipo do Prisma em produção.

### M2. Migrations e schema divergem em silêncio porque a suíte mocka o banco
367 testes da API, **zero** integração com PostgreSQL. É o motivo estrutural de C1 e M1 passarem despercebidos. Não é preciso subir um banco em todos os testes: um único job de CI com Postgres em serviço + `prisma migrate deploy` + `prisma migrate diff --exit-code` resolveria as duas classes de bug de uma vez.

### M3. `apps/mobile` está no meio de uma migração inacabada
- `app.json` declara o plugin `expo-router`, mas `expo-router` **não está** em `dependencies`.
- `package.json` aponta `main: "expo/AppEntry"` → carrega `App.tsx` → `FinanceApp.tsx`; a árvore `src/app/_layout.tsx` + `src/app/(tabs)/index.tsx` (o "Meu Financeiro / App de controle financeiro") **nunca é executada**.
- `app.config.ts` e `app.json` coexistem com nomes e slugs diferentes (`Meu Financeiro`/`meufinanceiro` × `Meu Financeiro`/`meu-financeiro`). O `app.config.ts` vence e derruba ícone, splash e orientação do `app.json`.
- A identidade é a antiga (`#212529`, off-white), não a CAJU.

Ou seja: existe código morto no app móvel e a configuração que vale é a mais pobre das duas. `FinanceApp.tsx` (795 linhas) funciona e tem 19 testes em `lib/`; é o build/config que está inconsistente.

### M4. Código e assets mortos que viajam para produção
| Item | Evidência | Tamanho |
|---|---|---|
| `packages/validation` | nenhum app importa (`grep @meufinanceiro/validation` → 0) | 1 pacote + testes |
| `packages/money` | nenhum app importa (a API tem `common/money.ts`, a web tem `lib/format.ts`) | 53 testes rodando à toa |
| `@fontsource-variable/nunito` | declarado em `apps/web/package.json:15`, nunca importado | ~1 bundle |
| `image-search/*.jpg` | referência ao manual, 3 arquivos no repositório, nenhum import | 172 KB |
| `apps/web/public/caju-finance.html` | protótipo estático de 2.663 linhas **publicado** em produção na raiz | 92 KB |
| `eslint.config.mjs` | o ESLint usa `eslint.config.js` (confirmado com `--debug`); o `.mjs` é ignorado | — |

O caso do protótipo merece nota: ele fica acessível em `meufinanceiro-davi-lima2.vercel.app/caju-finance.html` e contém dados fictícios com a marca real. Sem indexação protegida, é material de demonstração solto no domínio de produção.

### M5. Heurística de tipo de categoria no lugar do dado
`api-snapshot.ts:71-85`: a API aceita `kind` (`expense|income|both`) no DTO, **não tem coluna** no schema e não devolve no `GET`. A UI então adivinha o tipo **pelo nome da categoria**. Errar o palpite esconde a categoria da seleção de receita. É dívida de contrato, com comentário honesto no código, mas afeta classificação de receita/despesa — que é a base de todo relatório do app.

### M6. Sem fronteira de erro no App Router
Não existe `error.tsx`, `not-found.tsx` nem `loading.tsx` em `apps/web/src/app/`. Qualquer exceção de render vira tela branca sem mensagem e sem caminho de volta. Custo baixo, ganho alto.

### M7. Diálogo não prende o foco
`components/dialog.tsx:157-174` foca o campo/botão e fecha no Escape, mas não há focus trap nem `inert` no fundo: `Tab` sai do diálogo e vai para a página atrás. `aria-modal="true"` está correto, a implementação é que fica pela metade.

### M8. Documentação divergiu do código
- `docs/api-endpoints.md` (498 linhas) cita **21** endpoints; a API tem **60** rotas com path explícito (77 decoradores). Não documenta `cron/*` (0 menção), `auth/sessions` (0), `auth/mfa` (1).
- `README.md` descreve "dez áreas" e o app anterior à identidade CAJU; não menciona `/recorrencias`, `/patrimonio` no menu novo, nem `CRON_SECRET`.
- `docs/revisao-2026-11-27.md` é da rodada anterior e não cobre cron, MFA, recorrências, patrimônio.
- `docs/especificacao_final.md` continua sendo a fonte de regra de negócio (bom), mas nada indica o que já foi implementado.

### M9. Sessões e tokens expirados nunca são limpos
Não há rotina de limpeza para `sessions` (expira em 1h e fica na tabela para sempre), `password_resets` usados, nem `webhook_events` antigos. O cron diário já existe e já é idempotente — é o lugar natural para uma poda (`deleteMany where expiresAt < now`).

### M10. Bloqueio de login por conta é por instância
`login-throttle.service.ts` documenta a escolha (memória do processo, sem Redis) e ela é razoável para "encarecer o ataque". Mas em serverless cada instância tem seu próprio contador: 5 tentativas × N instâncias. O limite por IP (`@Throttle`) também é em memória. Registrar como decisão consciente, não como bug — só não deve ser descrito como garantia.

---

## 7. Achados — baixo

| # | Achado | Evidência |
|---|---|---|
| B1 | Dois arquivos de config de ESLint; o ativo é o `.js` | `eslint.config.js` vs `eslint.config.mjs` |
| B2 | `format:check` não roda no CI e `styles.css` está fora do Prettier (falha no `--check`) | `package.json:16-17`, `.github/workflows/ci.yml` |
| B3 | `eslint-plugin-prettier` é importado pelo config raiz mas não é dependência raiz | `eslint.config.js:2` |
| B4 | Cor da marca inconsistente: o símbolo SVG é laranja→roxo (`brand.tsx:22-26`) mas o fundo do `.brand-mark` é gradiente **verde** | `styles.css:175`, `styles.css:2191` vs `brand.tsx` |
| B5 | `themeColor` verde `#176b45` no layout, paleta oficial é Caju `#F7931E` | `app/layout.tsx:18` |
| B6 | 123 cores hex e 51 `style={{}}` inline no web — tokens vazando | `styles.css`, `*.tsx` |
| B7 | `docker-compose` sobe API e web em `NODE_ENV=development` (`CMD pnpm dev`), não é imagem de produção | `apps/api/Dockerfile:5,26` |
| B8 | `docs`/scripts citam `.env.production.example`, que não existe no repo | `scripts/deploy-azure.sh` |
| B9 | `pnpm lint` emite `MODULE_TYPELESS_PACKAGE_JSON` (falta `"type": "module"` na raiz) | saída de `pnpm lint` |
| B10 | `frequency` existe na coluna de recorrência mas só `monthly` é implementado | `schema.prisma:197`, `recurrences.service.ts` |
| B11 | Sem E2E nem teste de navegador; nenhum threshold de cobertura | nenhuma config |
| B12 | `docs/telas-e-contrato-frontend.md` é de ontem e cita 14 telas; agora são 15 rotas + 2 de login | `docs/` |
| B13 | Item `/api` é uma rota de UI (bootstrap de sessão), nome que confunde com a API | `app/api/page.tsx` |

---

## 8. Gates executados nesta auditoria

Instalei as dependências (`pnpm install --frozen-lockfile`) e rodei tudo localmente:

| Gate | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | OK (1m17s) |
| `pnpm typecheck` | **7/7 pacotes OK** |
| `pnpm lint` | **8/8 OK**, `--max-warnings=0` |
| `pnpm test` | **608 testes, 70 arquivos, todos passando** (API 367, web 166, money 53, mobile 19, shared-types 3) |
| `pnpm --filter @meufinanceiro/web build` | **OK** — 17 rotas, todas estáticas |
| `pnpm --filter @meufinanceiro/api build` | OK (`tsc`) |
| `pnpm --filter api exec prisma generate` | **falhou** — sem acesso a `binaries.prisma.sh` neste ambiente (não é problema do repo) |
| Prettier `--check` | `styles.css` fora do padrão |

**Leitura:** o código compila, tipa, passa lint e passa 608 testes. Os problemas reais desta auditoria (C1, M1, A5) não são de qualidade de código — são de **integração**: banco real, paginação, e-mail e browser. É exatamente onde a suíte atual não olha.

---

## 9. Segurança e LGPD — resumo

**Bem resolvido:** cookie HttpOnly + CSRF double submit, JWT com escopo e revogação, MFA TOTP, senhas em argon2 (`auth.service.ts`), rate limit em duas camadas, autorização centralizada, `ValidationPipe` fechado, cabeçalhos e CSP, webhook HMAC, cifragem AES-GCM com busca determinística, auditoria sanitizada, Sentry sem cookies, `x-powered-by` desligado, redação de credencial em log.

**Pendências de conformidade:**
1. **Exclusão de conta inacessível na UI** (A3) — art. 18, II.
2. **Portabilidade/exportação** existe só para lançamentos (`lib/export.ts`), não para contas, metas, patrimônio e histórico — art. 18, V.
3. **Texto de cifragem incorreto** em Configurações (A4) — informação ao titular.
4. **Sem registro de consentimento exibido na UI**, embora `Consent` exista no banco.
5. **Enumeração de e-mails** no cadastro (`409 Email já cadastrado`, `auth.service.ts:80-88`) — decisão registrada em `docs/seguranca.md`, aceitável com o limite de 5/min, mas é uma exposição consciente.
6. **Retenção:** logs de auditoria são mantidos indefinidamente (correct para auditoria) e não há política escrita de prazo (art. 16).

---

## 10. Prioridades sugeridas

### Antes de qualquer feature nova
1. **Conferir o banco de produção contra o schema** (C1) — `prisma migrate diff` para ver o que falta, e gerar a migration. Se o banco foi sincronizado com `db push`, isso precisa ser documentado e as migrations alinhadas com `migrate resolve`.
2. **Consertar ou desligar o job de Gitleaks** (A1) — hoje o CI está vermelho por infraestrutura e o secret scanning não protege nada.
3. **Decidir o destino de "esqueci minha senha"** (A2) — integrar e-mail ou esconder a opção. Não pode continuar prometendo o que não faz.

### Curto prazo (uma rodada)
4. `decimalOperand` nos dois `increment`/`decrement` de metas e corrigir a asserção do teste (M1).
5. Botão de exclusão de conta + exportação completa em Configurações (A3) e corrigir o texto de cifragem (A4).
6. Paginação por período em `/transactions` e cursor no snapshot (A5).
7. `error.tsx` + `not-found.tsx` (M6) e focus trap no diálogo (M7).
8. Job de CI com Postgres + `prisma migrate deploy` + `migrate diff --exit-code` (M2).

### Limpeza (baixo risco, ganho de clareza)
9. Remover `eslint.config.mjs`, `packages/validation` ou usá-lo, `@fontsource-variable/nunito`, `image-search/`, e tirar `caju-finance.html` de `public/`.
10. Decidir o app móvel: concluir a migração para `expo-router` (com a dependência declarada e um único `app.config.ts`) ou apagar a árvore não usada.
11. Reescrever `docs/api-endpoints.md` a partir do OpenAPI (`/api/docs-json`) em vez de à mão — 60 rotas à mão sempre vão divergir.
12. Poda de `sessions`/`password_resets`/`webhook_events` no cron (M9).

---

## 11. Veredito

O app é **mais sólido do que a média** de um projeto desse tamanho e dessa origem: a camada de segurança foi pensada item a item (sessão revogável, CSRF cross-domain, escopo de MFA, autorização centralizada, cifragem com busca determinística), o dinheiro nunca passa por `float`, e 608 testes passam com lint e typecheck limpos.

O que separa este app de "pronto para uso real" não é código faltando — é a **costura entre as partes**: nenhuma migration cobre quatro tabelas em uso, nenhum teste toca o banco real, nenhuma tela chama a exclusão de conta, o e-mail de redefinição não existe, a lista de lançamentos não tem teto, e o CI está vermelho por causa de um job de infraestrutura. São cinco itens de integração, todos identificáveis e todos corrigíveis — mas, juntos, explicam por que a sensação de "está tudo pronto" não corresponde ao comportamento em produção.
