import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ConnectConnectionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  provider: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  providerAccountId: string;

  @IsString()
  @IsNotEmpty()
  accountId: string;
}
