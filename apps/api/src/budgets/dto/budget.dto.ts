import { IsDateString, IsInt, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';
import { Type } from 'class-transformer';

// amountCents chega como string do cliente web (ex.: "30000", campo numérico
// em centavos) e vira número aqui; o controller converte de volta com
// String() para o Prisma (Decimal), mantendo o formato da resposta.
export class CreateBudgetDto {
  @IsString()
  @IsNotEmpty()
  categoryId: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountCents: number;

  @IsDateString()
  periodStart: string;

  @IsDateString()
  periodEnd: string;
}

export class UpdateBudgetDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountCents?: number;

  @IsOptional()
  @IsDateString()
  periodStart?: string;

  @IsOptional()
  @IsDateString()
  periodEnd?: string;
}
