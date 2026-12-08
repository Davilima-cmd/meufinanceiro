import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

// Os ids são cuid() do Prisma, não UUID — por isso @IsString, não @IsUUID
// (vale para todos os DTOs desta fase). A cor vem de um <input type="color">
// no cliente web, sempre no formato #rrggbb.
export class CreateCategoryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  name: string;

  @IsOptional()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string;
}

export class UpdateCategoryDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string;
}
