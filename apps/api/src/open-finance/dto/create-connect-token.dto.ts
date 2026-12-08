import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Corpo de `POST /open-finance/connect-token`.
 *
 * Os dois campos são opcionais: sem `clientUserId`, o token é vinculado ao
 * usuário autenticado; `itemId` só é usado para atualizar um Item existente
 * no widget Pluggy Connect (ver docs da Pluggy).
 */
export class CreateConnectTokenDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  clientUserId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  itemId?: string;
}
