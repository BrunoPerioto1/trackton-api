import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  ArrayMaxSize,
  ArrayMinSize,
  ValidateNested,
  MaxLength,
  Min,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { toNumberArray } from '../../common/utils/dto-transform.util';

export const TIP_STATUSES = ['pending', 'planilhada', 'caiu'] as const;
export type TipStatus = (typeof TIP_STATUSES)[number];

export class TipFilterDto {
  @ApiPropertyOptional({
    description: 'Filtra por situação da tip para o usuário logado',
    enum: TIP_STATUSES,
  })
  @IsOptional()
  @IsIn(TIP_STATUSES)
  status?: TipStatus;

  @ApiPropertyOptional({
    description: 'Busca livre por jogo ou mercado (case-insensitive)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({
    description:
      'IDs de casa (múltipla seleção), separados por vírgula. A casa da tip é casada por nome com as casas cadastradas.',
    type: String,
    example: '3,7',
  })
  @IsOptional()
  @Transform(toNumberArray)
  @IsInt({ each: true })
  houseIds?: number[];

  @ApiPropertyOptional({ type: Number, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ type: Number, default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  perPage = 30;
}

export class PlanilharAccountDto {
  @ApiProperty({ description: 'Conta da casa (GET /house/accounts)' })
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  accountId!: number;

  @ApiProperty({ description: 'Quanto foi nessa conta' })
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  stake!: number;
}

// Todos opcionais: sem nada no corpo, planilha exatamente como o bot faria.
// O "Editar" da tela manda só o que o usuário mexeu.
export class PlanilharTipDto {
  @ApiPropertyOptional({
    description: 'Valor apostado, se diferente do sugerido',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  stake?: number;

  @ApiPropertyOptional({ description: 'Odd real pega na casa, se mudou' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1.01)
  odd?: number;

  @ApiPropertyOptional({
    description: 'Casa, quando a da tip não foi reconhecida',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  houseId?: number;

  @ApiPropertyOptional({
    type: [PlanilharAccountDto],
    description:
      'Múltiplas contas: quanto foi em cada conta ativa da casa. A stake da aposta vira a soma e ignora `stake`. Sem isso, quem tem 2+ contas ativas tem a stake dividida em partes iguais.',
  })
  @IsOptional()
  @ValidateNested({ each: true })
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @Type(() => PlanilharAccountDto)
  accounts?: PlanilharAccountDto[];

  @ApiPropertyOptional({
    type: [PlanilharAccountDto],
    description:
      'Contas que ainda faltam apostar: a tip segue pendente com elas. Planilha depois com outra chamada, mandando só a conta em `accounts`.',
  })
  @IsOptional()
  @ValidateNested({ each: true })
  @ArrayMaxSize(10)
  @Type(() => PlanilharAccountDto)
  pendingAccounts?: PlanilharAccountDto[];
}

export class TipAccountDto {
  @ApiProperty()
  accountId!: number;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  stake!: number;

  @ApiProperty({ description: 'Ainda falta planilhar nesta conta' })
  pending!: boolean;
}

export class TipAltHouseDto {
  @ApiProperty()
  house!: string;

  @ApiProperty({ description: 'Casa cadastrada' })
  houseId!: number;

  @ApiProperty()
  odd!: number;

  @ApiProperty({ description: 'Valor (EV) nessa casa' })
  percent!: number;

  @ApiProperty({ nullable: true, description: 'Stake pela banca do usuário' })
  recommendedStake!: number | null;

  @ApiProperty({ nullable: true })
  potentialProfit!: number | null;
}

export class TipOverloadDto {
  @ApiProperty({
    enum: ['aposta', 'lado', 'superodd'],
    description: 'aposta = a mesma aposta; lado = o mesmo lado do jogo; superodd = os dois lados de uma Super Odd',
  })
  kind!: 'aposta' | 'lado' | 'superodd';

  @ApiProperty({
    enum: ['aporte', 'extra'],
    nullable: true,
    description:
      'Nota que cita a anterior em vez de listar: aporte = completa até a regra; extra = aposta por cima do que já saiu',
  })
  mode!: 'aporte' | 'extra' | null;

  @ApiProperty({ nullable: true, description: '% que o canal diz já ter neste lado ("já temos X%")' })
  channelPercent!: number | null;

  @ApiProperty({
    enum: ['livre', 'extra', 'falta', 'completo', 'abaixo_minimo', 'outro_lado'],
    description:
      'livre = não pegou nenhuma entrada anterior; extra = pegou, mas esta é por cima e vale cheia; falta = pegou e ainda cabe; completo = regra atingida; abaixo_minimo = sobra menos que o mínimo do canal; outro_lado = pegou o outro lado da Super Odd',
  })
  reason!: 'livre' | 'extra' | 'falta' | 'completo' | 'abaixo_minimo' | 'outro_lado';

  @ApiProperty({ description: 'Entradas anteriores listadas pelo canal, ou achadas pela tip citada' })
  previousEntries!: number;

  @ApiProperty({ description: 'Quantas delas o usuário planilhou' })
  userEntries!: number;

  @ApiProperty({ description: 'Soma das stakes dele nessas entradas (R$), só a parte que conta neste lado' })
  userStake!: number;

  @ApiProperty({ nullable: true, description: 'Regra usada na conta: a maior entre a % da tip e a do lado' })
  targetPercent!: number | null;

  @ApiProperty({
    nullable: true,
    description: 'Quanto apostar nesta (R$), com o 🚦; 0 = não entrar; null sem banca',
  })
  remainingStake!: number | null;
}

export class TipItemDto {
  @ApiProperty({
    type: [TipAltHouseDto],
    description: 'Outras casas onde a mesma tip vale (linha "@odd link" do canal)',
  })
  altHouses!: TipAltHouseDto[];

  @ApiProperty({ description: 'A casa principal está nas recusadas do Perfil' })
  houseRefused!: boolean;

  @ApiProperty()
  id!: number;

  @ApiProperty({ description: 'Quando a tip chegou do canal' })
  createdAt!: Date;

  @ApiProperty({ enum: TIP_STATUSES })
  status!: TipStatus;

  @ApiProperty({
    nullable: true,
    description: 'Aposta já planilhada a partir desta tip',
  })
  betId!: number | null;

  @ApiProperty({ nullable: true })
  house!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'Casa cadastrada que o nome da tip casou, quando reconhecida',
  })
  houseId!: number | null;

  @ApiProperty({ nullable: true })
  game!: string | null;

  @ApiProperty({ nullable: true })
  sport!: string | null;

  @ApiProperty({ nullable: true })
  market!: string | null;

  @ApiProperty({ nullable: true })
  odd!: number | null;

  @ApiProperty({
    nullable: true,
    description: 'Valor (EV) informado pelo canal',
  })
  percent!: number | null;

  @ApiProperty({ nullable: true, description: 'Limite da aposta sugerido (por conta)' })
  limit!: number | null;

  @ApiProperty({
    description:
      'Contas ativas do usuário na casa da tip. Com 2 ou mais, o limite vale em cada uma e a stake recomendada já usa o limite somado.',
  })
  accountCount!: number;

  @ApiProperty({
    type: [TipAccountDto],
    nullable: true,
    description:
      'Contas da aposta dividida desta tip. Com alguma pendente a tip segue na fila, e a stake recomendada é só o que falta.',
  })
  accounts!: TipAccountDto[] | null;

  @ApiProperty({
    nullable: true,
    description:
      'Stake recomendada para este usuário (banca × % da tip, limitada pelo 🚦)',
  })
  recommendedStake!: number | null;

  @ApiProperty({
    nullable: true,
    description: 'Lucro se a aposta ganhar na stake recomendada',
  })
  potentialProfit!: number | null;

  @ApiProperty({ nullable: true, description: 'Link da aposta na casa' })
  link!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      'Link do calculador de odd justa ("Odd mudou? ... calcule quanto vale")',
  })
  calcLink!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      'Início do jogo, do cache de eventos do provider ou, sem confronto reconhecido, da data escrita na tip (📆). Null quando não há nenhum dos dois.',
  })
  eventStartAt!: Date | null;

  @ApiProperty({ description: 'Mensagem de SOBRECARGA/AVISO' })
  isAviso!: boolean;

  @ApiProperty({
    type: TipOverloadDto,
    nullable: true,
    description: 'Nota "Sobrecarga: esta aposta já tem…" lida e cruzada com as apostas do usuário',
  })
  overload!: TipOverloadDto | null;

  @ApiProperty({ description: 'Mensagem do Telegram como o usuário a recebeu' })
  text!: string;
}

export class TipsSummaryDto {
  @ApiProperty()
  pending!: number;

  @ApiProperty()
  planilhadas!: number;

  @ApiProperty()
  caidas!: number;

  @ApiProperty({ description: 'Contas que faltam nas tips planilhadas só em parte' })
  pendingAccounts!: number;

  @ApiProperty({
    description: 'Soma das stakes recomendadas das tips pendentes',
  })
  pendingStake!: number;
}

export class TipsListResponseDto {
  @ApiProperty({ type: [TipItemDto] })
  data!: TipItemDto[];

  @ApiProperty({ type: TipsSummaryDto })
  summary!: TipsSummaryDto;

  @ApiProperty({
    description: 'Total de tips na aba pedida, antes da paginação',
  })
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  perPage!: number;
}

export class TipSlipDto {
  @ApiProperty()
  id!: number;

  @ApiProperty({ description: 'Há quantos segundos a tip saiu, pelo relógio do servidor' })
  ageSeconds!: number;

  @ApiProperty({ nullable: true })
  house!: string | null;

  @ApiProperty({ nullable: true })
  game!: string | null;

  @ApiProperty({ nullable: true })
  market!: string | null;

  @ApiProperty({ description: 'Link da casa com a seleção, o valor e a odd' })
  url!: string;

  @ApiProperty()
  stake!: number;

  @ApiProperty()
  odd!: number;

  @ApiProperty({ description: 'Stake dividida entre contas: o valor é só o da primeira' })
  split!: boolean;
}
