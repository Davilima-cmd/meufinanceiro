import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  NotEquals,
} from 'class-validator';
import { Type } from 'class-transformer';

export enum TransactionType {
  INCOME = 'income',
  EXPENSE = 'expense',
  TRANSFER = 'transfer',
}

// O sinal carrega o tipo: despesas são gravadas com amountCents NEGATIVO e
// receitas/transferências com valor positivo (ver schema.prisma e o cálculo
// de `spentCents` em budgets). Por isso amountCents aceita negativos e só
// rejeita zero — nunca use @Min(1) aqui.
// Os ids são cuid() do Prisma, não UUID — por isso @IsString, não @IsUUID.
export class CreateTransactionDto {
  @IsString()
  @IsNotEmpty()
  accountId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  description: string;

  @Type(() => Number)
  @IsInt()
  @NotEquals(0)
  amountCents: number;

  @IsEnum(TransactionType)
  type: TransactionType;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsDateString()
  date: string;
}
