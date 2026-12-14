import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsPositive, IsString, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateHouseAccountDto {
  @ApiProperty({ description: 'Casa cadastrada' })
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  houseId!: number;

  @ApiPropertyOptional({ description: 'Apelido da conta. Vazio = "Conta N".', maxLength: 40 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  name?: string;
}

export class UpdateHouseAccountDto {
  @ApiPropertyOptional({ maxLength: 40 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  name?: string;

  @ApiPropertyOptional({ description: 'false = pausada (fica fora da soma do limite)' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class HouseAccountDto {
  @ApiProperty() id!: number;
  @ApiProperty() houseId!: number;
  @ApiProperty() name!: string;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() createdAt!: Date;
}
