import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsPositive, IsString, Max, MaxLength, Min } from 'class-validator';
import type { BetAskKind } from '../../db_types/BetAsks';

export const ASK_KINDS = ['apostar', 'entrou'] as const;
export const ASK_OUTCOMES = [
  'apostada',
  'dividida',
  'sem_planilhar',
  'recusada',
  'duvida',
  'nao_entrou',
  'nao',
  'venceu',
  'fechada',
] as const;
export type AskOutcome = (typeof ASK_OUTCOMES)[number];

export class CreateBetAskDto {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  tipId!: number;

  @ApiProperty({ enum: ASK_KINDS, description: 'apostar = deseja apostar?; entrou = a casa não confirmou' })
  @IsIn(ASK_KINDS)
  kind!: BetAskKind;

  @ApiProperty({ description: 'Odd do bilhete na tela' })
  @Type(() => Number)
  @IsNumber()
  @Min(1.01)
  odd!: number;

  @ApiProperty({ description: 'Odd da tip, pra avisar quando caiu' })
  @Type(() => Number)
  @IsNumber()
  @Min(1.01)
  tipOdd!: number;

  @ApiProperty({ description: 'Valor do bilhete na tela' })
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  stake!: number;

  @ApiProperty({ description: 'Por quantos segundos a pergunta ainda vale' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(600)
  ttlSeconds!: number;

  @ApiPropertyOptional({ description: 'Por que está perguntando de novo' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class CloseBetAskDto {
  @ApiProperty({ enum: ASK_OUTCOMES })
  @IsIn(ASK_OUTCOMES)
  outcome!: AskOutcome;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class BetNoticeDto {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  tipId!: number;

  @ApiProperty({ description: 'Por que o computador não conseguiu perguntar' })
  @IsString()
  @MaxLength(200)
  reason!: string;
}
