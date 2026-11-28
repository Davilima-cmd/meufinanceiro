# CAJU Finance — mapa de telas e contrato de frontend

Documento de transferência: descreve **todas as telas**, o que cada uma faz, de onde vêm os
dados e o que o frontend precisa manter para continuar funcionando. Escrito para que outra IA
(ou pessoa) possa refazer o frontend sem redescobrir as regras.

- App: `apps/web` (Next.js 16, App Router, React 19, TypeScript, CSS puro em `src/app/styles.css`).
- API: `apps/api` (NestJS), consumida só pelo frontend. Contratos de dados em
  `apps/web/src/lib/types.ts` e `packages/shared-types`.
- Estado: um único provider (`src/lib/store.tsx`, hook `useFinance()`), que fala com a API **ou**
  roda em **modo demonstração** (dados fictícios em `localStorage`).

---

## 0. Regras que valem para todas as telas

Estas são as invariantes do produto. Um frontend novo **precisa** respeitá-las, senão quebra
cálculos, permissões ou testes.

### 0.1 Dinheiro é inteiro em centavos
- Todo valor trafega e é calculado como `bigint` de centavos (`"123456"` = R$ 1.234,56).
- Exibição: `Money` (`components/ui.tsx`) → `formatBRL`. Entrada digitada: `MoneyInput`
  (`components/money-input.tsx`), com máscara de centavos (digitar `7452` = R$ 74,52) e prévia.
- **Nunca** usar `number`/float para dinheiro. Percentuais usam `percentOf` (`lib/format.ts`).

### 0.2 Sessão e modo
- `useFinance()` devolve `session` (`null` = deslogado), `hydrated` (evita piscar tela),
  `isDemo` e `snapshot`.
- `AppShell` redireciona para `/login` quando não há sessão, e mostra a tela de boot enquanto
  `!hydrated`.
- **Modo demonstração**: nenhuma chamada de rede; tudo em `localStorage`. As mutações resolvem
  com `null` (sem erro). **Modo API**: as mutações devolvem `string | null` — a string é a
  mensagem de erro para a tela mostrar, `null` é sucesso.

### 0.3 Permissões por conta (privacidade do casal)
Cada conta tem `shareLevel`: `private` | `BALANCE_ONLY` | `FULL`, e um `access?` efetivo
(`canSeeBalance`, `canSeeTransactions`, `readOnly`).
- Conta do parceiro nunca aceita lançamento (`readOnly`).
- Em `BALANCE_ONLY`, o histórico daquela conta não é exibido — nem em listas, nem em totais de
  movimentação.
- A UI **não oferece** o que a API recusaria (`lib/account-access.ts` ajuda a filtrar).

### 0.4 Ocultar valores
`settings.hideValues` mascara todos os montantes (`R$ ••••`) sem sair da tela. O botão de olho
fica na topbar.

### 0.5 Tema
`settings.theme` (`light` | `dark`). O atributo `data-theme` é escrito no `<div class="shell">`
**e** no `<html>` (para login e boot acompanharem). Tokens em `styles.css` (`:root` e
`[data-theme='dark']`).

### 0.6 Componentes de interface reutilizáveis
| Componente | Arquivo | Para quê |
|---|---|---|
| `AppShell` | `components/app-shell.tsx` | sidebar (grupos "Todo dia / Planejar / Conta", recolhível), topbar, nav inferior no mobile, FAB |
| `PageHeader` | `components/ui.tsx` | eyebrow + título + descrição + ações |
| `Card`, `Stat`, `Badge`, `ProgressBar`, `EmptyState`, `Money` | `components/ui.tsx` | blocos básicos |
| `Select` | `components/dialog.tsx` | select próprio (sem `<select>` nativo), com teclado e flip |
| `DateField` | `components/date-field.tsx` | calendário próprio, navegável por teclado, flip vertical |
| `MoneyInput` | `components/money-input.tsx` | valor monetário com máscara |
| `DialogProvider` / `useDialog` | `components/dialog.tsx` | `confirm`, `prompt`, `alert` próprios (nunca `window.confirm`) |
| `TransactionDialog` | `components/transaction-dialog.tsx` | modal de novo lançamento (receita/despesa/transferência) |
| `Donut`, `FlowChart`, `BalanceSparkline` | `components/charts.tsx` | gráficos em SVG |
| `BrandMark`, `BrandLockup`, `BrandLogo` | `components/brand.tsx` | marca |
| `Coin`, `Banknote`, `Spark`, `Scribble` | `components/illustrations.tsx` | ilustrações decorativas |

### 0.7 Acessibilidade e comportamento esperado
- Toda ação destrutiva pede confirmação em diálogo próprio.
- Formulários têm rótulo associado (`label`/`aria-label`); erros aparecem em `role="alert"`.
- Popovers (calendário, select) abrem para cima quando não há espaço embaixo.
- Testes exigem: `vitest` (166), `tsc`, `eslint --max-warnings=0`, `next build`.

---

## 1. `/login` — entrada

**O que é**: porta de entrada. Duas abas: **Demonstração** e **Tenho uma conta**.

**Fluxos**
1. **Demonstração** → botão "Entrar no modo demonstração" → `startDemo()` → `/`.
2. **Entrar** (e-mail + senha) → `api.login` → se a conta tem MFA, vai para `/login/mfa`; senão
   `startApiSession(user)` → `/`.
3. **Cadastre-se** → nome + e-mail + senha → `api.register`.
4. **Esqueci minha senha** → pede e-mail → `api.forgotPassword` (resposta sempre igual, não
   revela se o e-mail existe) → etapa de código + nova senha → `api.resetPassword`.

**Estados**: erro (API fora, credencial inválida, timeout), aviso de "link enviado", carregando.
**Dados**: nenhum snapshot; só `useFinance()` para sessão/tema. Se já há sessão, redireciona `/`.

---

## 2. `/login/mfa` — segundo fator

**O que é**: confirmação do código de 6 dígitos do app autenticador no login.
**Fluxo**: digita código → `api.mfaVerify` (ou o helper equivalente) → sessão iniciada → `/`.
**Detalhe**: a tela também serve para *ativar* o MFA (componente `mfa-setup.tsx` mostra QR e
códigos de recuperação). Erros de código expirado/tentativas voltam como mensagem.

---

## 3. `/` — Visão geral (painel)

**O que é**: retrato do mês escolhido. É a tela mais densa e serve de referência de linguagem.

**Blocos, em ordem**
1. **Cabeçalho**: saudação ("Boa tarde, Davi") como eyebrow, **frase do mês** como título
   ("novembro de 2026 fechou no azul: sobrou 69% do que entrou", `lib/narrative.ts`) e uma
   linha de detalhe. À direita: seletor de mês (← mês →, bloqueia futuro) e "+ Novo lançamento".
2. **Aviso de vencimentos** (quando há conta atrasada/vencendo): link para `/vencimentos`.
3. **Cartão de saldo** (`hero`): selo do mês (no azul / no vermelho / neutro), **saldo
   consolidado das contas visíveis**, quebra "Suas contas" × "Contas do parceiro", sparkline do
   saldo acumulado no mês, e a coluna com Entradas, Saídas, Resultado, A pagar/receber
   (com projetado) e Taxa de sobra.
4. **Caixa × competência**: dois números (regime de caixa e de competência) + diferença, com
   explicação. Regra: caixa = liquidado; competência = mês do lançamento.
5. **Indicadores**: Gasto no mês, Lançamentos, Maior despesa, Orçamentos no limite.
6. **Entradas e saídas** (`FlowChart`, 6 meses) e **Onde o dinheiro foi** (`Donut` por
   categoria).
7. **Lançamentos recentes**: últimos movimentos com data relativa, sinal e cor.
8. **Orçamentos em atenção**: categorias acima de ~80% do limite, com barra de progresso.
9. **Próxima meta**: meta mais próxima do prazo com progresso e aporte rápido.
10. **Rodapé de exemplo** (no modo demonstração): "valores ilustrativos" + restaurar dados.

**Dados**: `snapshot.transactions`, `accounts` (só as visíveis), `budgets`, `goals`,
`settings`. Seleção de mês em `monthKey` local (`YYYY-MM`).
**Ações**: trocar mês, ocultar valores, abrir `TransactionDialog`.

---

## 4. `/lancamentos` — Lançamentos

**O que é**: extrato completo do mês, com busca e filtros.

**Funciona assim**
- Lista do mês escolhido (seletor ← / mês / →), ordenada por data desc.
- **Busca** por descrição; **filtro por conta**; **filtro por situação** (todos, liquidado,
  pendente).
- Cada linha: descrição, categoria (cor), conta, data (relativa), valor com sinal e situação.
- **Ações por linha**: editar? não — no momento: **liquidar** (marca como pago e move o saldo),
  **cancelar pendente** (sai do cálculo sem mexer no saldo) e **excluir** (com confirmação).
- Transferência aparece como saída na conta de origem e entrada na de destino (uma linha em cada).
- Estado vazio: "Nenhum lançamento encontrado" + limpar filtros.

**Dados/ações**: `snapshot.transactions`, `accounts`, `categories`; `settleTransaction`,
`cancelTransaction`, `deleteTransaction`, `addTransaction`.

---

## 5. `/vencimentos` — Vencimentos

**O que é**: o que está a pagar/receber, separado do saldo até ser liquidado.

**Funciona assim**
- Cartões de resumo: total a pagar/receber, atrasados, "não afeta o saldo até liquidar".
- **Chips de filtro**: "Precisa de atenção" (padrão — atrasados + próximos dias), "Todos",
  "A pagar", "A receber".
- Lista com data de vencimento, dias restantes (negativo = atrasado, em vermelho), conta,
  categoria e valor.
- **Ação**: liquidar (registra pagamento e o valor entra no saldo).
- Estado vazio diferente por filtro ("Nenhuma conta atrasada…" × "Nenhum lançamento nesse filtro").

**Lógica**: `lib/billing.ts` (`billingItems`, `billingSummary`, `reminderText`) decide o que é
urgente; a tela só desenha.

---

## 6. `/contas` — Contas e carteiras

**O que é**: lista das contas/carteiras/cartões, com saldo e nível de compartilhamento.

**Funciona assim**
- Três números no topo: saldo consolidado, disponível (ativos) e cartões e dívidas.
- **Grade de cards**, um por conta: inicial colorida + nome + instituição/tipo; selos
  (`privada`, `só saldo`, `histórico`, `somente leitura`); **saldo em destaque**; legenda de quem
  é a conta; rodapé com movimento do mês e ação.
- Ação: **excluir** (com confirmação e contagem de lançamentos que serão removidos), disponível
  só para conta própria.
- **Vincular conta bancária** (Open Finance): explica que a conta nasce dos dados do banco;
  no modo demonstração fica desabilitado com explicação.
- **Conta manual**: formulário (nome, instituição, tipo, saldo atual opcional). O saldo digitado
  vira um lançamento "Saldo inicial".

**Dados/ações**: `addAccount`, `deleteAccount`, `linkBankAccount`/`connectBank`; cartão de
crédito aceita saldo negativo (fatura).

---

## 7. `/recorrencias` — Recorrências

**O que é**: lançamentos que se repetem (aluguel, salário, assinatura). Só existe na **API**
(o backend gera as ocorrências por rotina diária).

**Funciona assim**
- **Nova recorrência**: descrição, valor (máscara), tipo (despesa/receita), conta, categoria,
  dia do mês (1–28, para existir em todo mês).
- Lista **Ativas e pausadas**: cada item mostra descrição, valor, dia, próxima geração e estado.
  Ações: **pausar/retomar** e **excluir** (com confirmação).
- Aviso: "o valor entra no mês em que é gerado — nada é lançado com data futura".
- No modo demonstração a tela aparece vazia com explicação (não há backend local).

---

## 8. `/orcamentos` — Orçamentos

**O que é**: limite de gasto por categoria, mês a mês.

**Funciona assim**
- Seletor de mês (← / mês / →).
- **Definir limite**: escolhe categoria (select próprio, com dica "já tem limite") + limite
  mensal (máscara de centavos) → salvar (cria ou atualiza).
- **Limites por categoria**: barra de progresso (usado/limite), valor usado, restante, alerta
  quando passa (vermelho) ou chega perto (âmbar). Ação: excluir limite.
- Vazio: "Nenhum orçamento neste mês".

**Lógica**: `used` vem calculado do snapshot; `remaining = limite - usado`, pode ser negativo.

---

## 9. `/metas` — Metas financeiras

**O que é**: objetivos com valor-alvo, prazo e aportes.

**Funciona assim**
- **Nova meta**: nome, valor alvo, prazo (opcional, `DateField` com "Sem prazo").
- **Card por meta**: nome, progresso (barra + %), valores (guardado / alvo / falta), prazo e
  dias restantes; quando atingida, selo "Meta atingida — parabéns!".
- **Aporte**: campo de valor + botão no próprio card (`contributeGoal`), com histórico
  ("Histórico" abre a lista de aportes via `goalHistory`).
- Ações: excluir meta (confirmação).

---

## 10. `/patrimonio` — Patrimônio

**O que é**: bens e dívidas declarados fora das contas (imóvel, carro, financiamento).

**Funciona assim**
- Números: patrimônio líquido, total de bens, total de dívidas, **endividamento** (%).
- **Novo item**: nome, tipo (bem/dívida), valor (máscara), observação.
- Lista "Bens e dívidas declarados": cada item com valor, tipo e ações **atualizar valor**
  (diálogo `prompt` próprio) e **excluir**.

**Lógica**: `lib/net-worth.ts` (`netWorthSummary`) faz as somas; a tela não recalcula.

---

## 11. `/categorias` — Categorias

**O que é**: taxonomia usada em lançamentos, orçamentos e gráficos.

**Funciona assim**
- **Nova categoria**: nome, cor (paleta de amostras) e tipo (despesa / receita / ambos).
- **Suas categorias**: tabela/lista com cor, nome, tipo e ações; categorias de sistema
  (`isSystem`) não podem ser excluídas.
- Excluir pede confirmação e avisa o que acontece com lançamentos vinculados.

---

## 12. `/casal` — Casal (parceria)

**O que é**: quem participa, o que cada um vê e como convidar.

**Funciona assim**
- **Vocês dois**: dois perfis lado a lado, com "Suas contas" e "Contas do parceiro" e a
  contagem por nível de acesso.
- **Parceria**: campo de e-mail + "Convidar pelo e-mail" (`invitePartner`); convites pendentes
  com "aceitar" (`acceptPartnership`); desconectar parceria (`revokePartnership`, confirmação).
- **Como funciona**: explicação dos três níveis (privada, só saldo, histórico completo) — é o
  texto que ensina o modelo de privacidade.
- **Nível por conta**: alterar `shareLevel` de cada conta própria (`setShareLevel`).

---

## 13. `/configuracoes` — Configurações

**O que é**: aparência, privacidade, sessão e diagnóstico.

**Funciona assim**
- **Aparência**: alternar tema (claro/escuro) e ocultar valores.
- **Privacidade e dados**: exportar dados (JSON/CSV, `lib/export.ts`), restaurar demonstração.
- **Sessão**: e-mail, modo (API × demonstração), botão sair.
- **Diagnóstico**: "API configurada?" (`NEXT_PUBLIC_API_BASE`), versão.

---

## 14. `/api` — Diagnóstico da API

**O que é**: página técnica (fora do shell) com o endereço da API em uso, status do health check
e atalhos (Swagger, documentação). Serve para saber se o ambiente está apontando para o servidor
certo.

---

## 15. Global — `TransactionDialog` (modal de novo lançamento)

Abre pelo botão "+ Novo lançamento" (e pelo FAB no mobile). **Três tipos**: Receita, Despesa,
Transferência.

| Campo | Regra |
|---|---|
| Tipo | receita / despesa / transferência |
| Descrição | texto livre, obrigatório |
| Valor | `MoneyInput`, > 0 obrigatório |
| Conta | obrigatória; transferência pede **conta de destino** diferente da origem |
| Categoria | não existe em transferência; filtrada pelo tipo |
| Data | hoje por padrão (`DateField`) |
| Vencimento | opcional; se preenchido, o lançamento nasce **pendente** |
| Situação | liquidado × pendente (pendente não move saldo) |

Ao salvar: `addTransaction` → fecha → a lista da tela reflete o novo item. Erros da API aparecem
dentro do modal, sem fechá-lo.

---

## 16. Modelo de dados (o que a tela recebe)

```ts
snapshot: {
  accounts:      { id, name, institution, type, balanceCents,
                   shareLevel, access?, isMine, ownerId, ownerName, color, isActive }
  categories:    { id, name, color, isSystem, kind: 'expense'|'income'|'both' }
  transactions:  { id, accountId, categoryId, description, amountCents,
                   date, dueDate?, status: 'settled'|'pending', type, transferId? }
  budgets:       { id, categoryId, monthKey, limitCents, usedCents }
  goals:         { id, name, targetCents, savedCents, dueDate? }
  netWorthItems: { id, name, kind: 'asset'|'debt', valueCents, note? }
  partner:       { id, name, email } | null
  invites:       [{ id, from: { id, name } }]
  settings:      { theme, hideValues, partnerName, ... }
}
```

Campos completos em `src/lib/types.ts` — **use esse arquivo como fonte da verdade**.

---

## 17. O que um frontend novo precisa entregar

1. As 14 rotas acima (mesmos caminhos; o `next build` e os testes dependem delas).
2. `useFinance()` como única fonte de estado — não criar store paralelo.
3. Respeitar as invariantes da seção 0 (centavos, permissões, hideValues, tema, confirmação).
4. Passar em: `pnpm --filter @meufinanceiro/web test`, `tsc --noEmit`,
   `eslint . --max-warnings=0` e `next build`.
5. Testes que já existem e **não podem quebrar**: `app-shell.test.tsx`, `pages.test.tsx`,
   `dashboard.test.tsx`, `store.api.test.tsx`, `mfa-setup.test.tsx`, `dialog.test.tsx`,
   `money-input.test.tsx`, `login.test.tsx`, `recorrencias/page.test.tsx`.

---

## 18. Identidade visual atual (para manter ou evoluir)

- Paleta: Off White `#F8F6F1`, Grafite `#1A1A1A`, Caju `#F7931E`, Coral `#F26D6D`,
  Roxo `#A78BFA`, Verde `#A7C957`.
- Tipografia: **Sora** nos títulos e números, **Inter** no texto (ambas via `@fontsource`).
- Marca: símbolo "c" em degradê laranja→coral→roxo, com ponto laranja; assinatura
  "Ideias que conectam. Soluções que transformam."
- Layout: sidebar fixa no desktop (recolhível), nav inferior no mobile, conteúdo com cartões de
  18 px de raio e borda de 1,5 px.
- Login: cartão centrado com fundo animado (moedas/notas/brilhos).
- Tema escuro: grafite, com as mesmas cores de acento.

> Se o novo frontend mudar a identidade, só é necessário reescrever `styles.css` e, se quiser,
> `brand.tsx` e `illustrations.tsx` — o resto (telas, store, contratos) permanece válido.
