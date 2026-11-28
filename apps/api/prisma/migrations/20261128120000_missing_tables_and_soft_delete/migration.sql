-- Tabelas e colunas que existiam no banco mas nunca tiveram migration.
--
-- Contexto: rateio, aportes de meta, patrimônio, recorrências e o segredo
-- pendente do MFA foram criados por `prisma db push` durante as rodadas de
-- desenvolvimento. O banco de produção tem as tabelas, mas o diretório de
-- migrations não as registrava — então um `prisma migrate deploy` num banco
-- vazio (CI, ambiente novo, restauração de backup) criava um schema onde
-- essas cinco funcionalidades respondiam `relation does not exist`.
--
-- Esta migration é o "faltante" e precisa ser **idempotente**: em produção as
-- tabelas já existem e o comando não pode falhar. Tudo aqui usa
-- `IF NOT EXISTS`. Em banco novo, cria exatamente o que o `schema.prisma`
-- descreve.

-- 1. users.totpPendingSecret — segredo do TOTP desenhado no QR e ainda não
--    confirmado. Guardado cifrado (AES-256-GCM) pela camada de aplicação.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totpPendingSecret" VARCHAR(255);

-- 2. users/timestamps que o `db push` adicionou sem migration registrada.
ALTER TABLE "users" ALTER COLUMN "updatedAt" SET NOT NULL;
ALTER TABLE "users" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;

-- 3. Contas: exclusão lógica. Conta apagada sai das telas e dos totais, mas o
--    histórico fica no banco (registro financeiro não se apaga sem rastro).
ALTER TABLE "financial_accounts" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "financial_accounts_deletedAt_idx"
  ON "financial_accounts"("deletedAt");

-- 4. Lançamentos: exclusão lógica, com estorno do saldo na aplicação.
ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "transactions_deletedAt_idx" ON "transactions"("deletedAt");

-- 5. Conexões bancárias: id do item no provedor. A API do Pluggy lista contas
--    e lançamentos por `itemId`, então sem esta coluna não há como sincronizar.
ALTER TABLE "bank_connections" ADD COLUMN IF NOT EXISTS "providerItemId" VARCHAR(255);

-- 6. Recorrências — o modelo descreve "todo mês, nesse dia, esse valor"; a
--    rotina gera o lançamento pendente e avança `nextRunAt`.
CREATE TABLE IF NOT EXISTS "recurrences" (
  "id"          VARCHAR(255) NOT NULL,
  "userId"      VARCHAR(255) NOT NULL,
  "accountId"   VARCHAR(255) NOT NULL,
  "categoryId"  VARCHAR(255),
  "description" VARCHAR(255) NOT NULL,
  "amountCents" DECIMAL(20, 0) NOT NULL,
  "type"        VARCHAR(16)    NOT NULL,
  "frequency"   VARCHAR(16)    NOT NULL DEFAULT 'monthly',
  "dayOfMonth"  INTEGER        NOT NULL DEFAULT 1,
  "nextRunAt"   TIMESTAMP(3)   NOT NULL,
  "active"      BOOLEAN        NOT NULL DEFAULT true,
  "createdAt"   TIMESTAMP(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recurrences_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "recurrences_userId_idx"    ON "recurrences"("userId");
CREATE INDEX IF NOT EXISTS "recurrences_nextRunAt_idx" ON "recurrences"("nextRunAt");

-- 7. Rateio de um lançamento entre as duas pessoas do casal. A soma das partes
--    é sempre o valor do lançamento (a diferença de arredondamento é
--    distribuída em centavos, nunca "sumindo").
CREATE TABLE IF NOT EXISTS "allocations" (
  "id"            VARCHAR(255)   NOT NULL,
  "transactionId" VARCHAR(255)   NOT NULL,
  "userId"        VARCHAR(255)   NOT NULL,
  "shareCents"    DECIMAL(20, 0) NOT NULL,
  "mode"          VARCHAR(16)    NOT NULL,
  "percentBasis"  DOUBLE PRECISION,
  "settledAt"     TIMESTAMP(3),
  "createdAt"     TIMESTAMP(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "allocations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "allocations_transactionId_userId_key"
  ON "allocations"("transactionId", "userId");
CREATE INDEX IF NOT EXISTS "allocations_userId_idx" ON "allocations"("userId");

-- 8. Histórico de aportes de uma meta. `currentCents` é a soma destas linhas:
--    cada aporte é um fato datado, não um número editado à mão.
CREATE TABLE IF NOT EXISTS "goal_contributions" (
  "id"          VARCHAR(255)   NOT NULL,
  "goalId"      VARCHAR(255)   NOT NULL,
  "amountCents" DECIMAL(20, 0) NOT NULL,
  "note"        VARCHAR(255),
  "occurredAt"  TIMESTAMP(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt"   TIMESTAMP(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "goal_contributions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "goal_contributions_goalId_occurredAt_idx"
  ON "goal_contributions"("goalId", "occurredAt");

-- 9. Patrimônio declarado à mão: bem (carro, imóvel) ou dívida (financiamento).
--    O passivo importa: sem ele, "quanto eu tenho" vira ficção.
CREATE TABLE IF NOT EXISTS "net_worth_items" (
  "id"         VARCHAR(255)   NOT NULL,
  "userId"     VARCHAR(255)   NOT NULL,
  "name"       VARCHAR(128)   NOT NULL,
  "kind"       VARCHAR(16)    NOT NULL,
  "valueCents" DECIMAL(20, 0) NOT NULL,
  "note"       VARCHAR(255),
  "createdAt"  TIMESTAMP(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "net_worth_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "net_worth_items_userId_idx" ON "net_worth_items"("userId");

-- 10. Chaves estrangeiras. `ADD CONSTRAINT` não aceita `IF NOT EXISTS`, então
--     cada uma é condicionada a não existir. O `ON DELETE` replica o schema:
--     cascade para dados do próprio usuário, `SET NULL` para a categoria
--     (apagar categoria não pode apagar lançamento).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurrences_userId_fkey') THEN
    ALTER TABLE "recurrences" ADD CONSTRAINT "recurrences_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurrences_accountId_fkey') THEN
    ALTER TABLE "recurrences" ADD CONSTRAINT "recurrences_accountId_fkey"
      FOREIGN KEY ("accountId") REFERENCES "financial_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurrences_categoryId_fkey') THEN
    ALTER TABLE "recurrences" ADD CONSTRAINT "recurrences_categoryId_fkey"
      FOREIGN KEY ("categoryId") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'allocations_transactionId_fkey') THEN
    ALTER TABLE "allocations" ADD CONSTRAINT "allocations_transactionId_fkey"
      FOREIGN KEY ("transactionId") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'allocations_userId_fkey') THEN
    ALTER TABLE "allocations" ADD CONSTRAINT "allocations_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'goal_contributions_goalId_fkey') THEN
    ALTER TABLE "goal_contributions" ADD CONSTRAINT "goal_contributions_goalId_fkey"
      FOREIGN KEY ("goalId") REFERENCES "financial_goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'net_worth_items_userId_fkey') THEN
    ALTER TABLE "net_worth_items" ADD CONSTRAINT "net_worth_items_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END
$$;
