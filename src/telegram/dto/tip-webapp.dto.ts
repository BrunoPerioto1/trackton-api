import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * O que o Mini App de edição manda. Campo ausente não muda; os limites de
 * valor (odd > 1, limite > 0, casa não vazia) são os mesmos do prompt de
 * texto e ficam em tipEditError.
 */
export class TipWebAppEditDto {
  @ApiPropertyOptional({ example: 1.95 })
  @IsOptional()
  @IsNumber()
  odd?: number;

  @ApiPropertyOptional({ description: 'Valor do 🚦 em reais', example: 60 })
  @IsOptional()
  @IsNumber()
  limit?: number;

  @ApiPropertyOptional({ example: 'Superbet' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  house?: string;
}
