import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

// targetCents/currentCents chegam como string do cliente web e viram número
// aqui; o controller converte de volta com String() para o Prisma (Decimal),
// mantendo o formato da resposta.
export class CreateFinancialGoalDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  targetCents: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  currentCents?: number;

  @IsOptional()
  @IsDateString()
  dueDate?: string;
}

export class UpdateFinancialGoalDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  targetCents?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  currentCents?: number;

  @IsOptional()
  @IsDateString()
  dueDate?: string | null;
}
