import { ApiProperty } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsNumber,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CheckValueDto {
  @ApiProperty({ example: 'Cremonese x Lazio' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  game!: string;

  @ApiProperty({ example: 'Futebol' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  sport!: string;

  @ApiProperty({ example: 'Mais de 2.5 - Total de gols' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  market!: string;

  @ApiProperty({ description: 'Odd da casa', example: 2.1 })
  @IsNumber()
  @Min(1.001)
  @Max(10000)
  odd!: number;
}

export class ValueMatchDto {
  @ApiProperty()
  home!: string;

  @ApiProperty()
  away!: string;

  @ApiProperty({ description: 'Início do jogo (ISO)' })
  startsAt!: string;
}

export class ValueResultDto {
  @ApiProperty({
    nullable: true,
    description: 'Odd sem margem; null quando não deu para calcular',
  })
  fairOdd!: number | null;

  @ApiProperty({
    nullable: true,
    description: 'Por que não calculou, pronto para a tela',
  })
  reason!: string | null;

  @ApiProperty({
    type: [ValueMatchDto],
    description: 'Jogos achados na referência: confira se são os do print',
  })
  matches!: ValueMatchDto[];

  @ApiProperty({
    nullable: true,
    description:
      'Null = Pinnacle. Número = consenso de tantos preços de outras casas',
  })
  quotes!: number | null;

  @ApiProperty({
    description:
      'Quanto a odd justa pode errar (0.04 = 4%). A stake desconta esse erro',
  })
  marginOfError!: number;

  @ApiProperty({
    description:
      'Combinada do mesmo jogo sem preço pronto: a justa é uma estimativa',
  })
  estimated!: boolean;

  @ApiProperty({
    description: 'A linha pode devolver a aposta: o EV real é um pouco menor',
  })
  canPush!: boolean;
}
