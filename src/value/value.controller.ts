import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminGuard } from '../common/guards/admin.guard';
import { SharpOddsError } from './pinnodds.client';
import { failureText, sourceFailureText } from './value-message.util';
import { CheckValueDto, ValueResultDto } from './value.dto';
import { ValueService } from './value.service';

@ApiTags('Valor')
@Controller('value')
// Só admin: a cota de consultas das odds é uma só pro sistema inteiro.
@UseGuards(AuthGuard('jwt'), AdminGuard)
@ApiBearerAuth('jwt')
export class ValueController {
  constructor(private readonly value: ValueService) {}

  @Post('check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Odd justa de uma aposta, pela Pinnacle (não salva nada)',
    description:
      'O print é lido antes, em POST /bets/parse-image. EV e stake saem da odd justa na tela, então mudar só a odd não gasta outra consulta.',
  })
  @ApiResponse({ status: HttpStatus.OK, type: ValueResultDto })
  async check(@Body() bet: CheckValueDto): Promise<ValueResultDto> {
    const result = await this.value.check(bet).catch((err: Error) => {
      if (err instanceof SharpOddsError)
        throw new ServiceUnavailableException(sourceFailureText(err.reason));
      throw err;
    });
    if (!result.ok)
      return {
        fairOdd: null,
        reason: failureText(result),
        matches: [],
        quotes: null,
        marginOfError: 0,
        estimated: false,
        canPush: false,
      };
    return {
      fairOdd: Number(result.value.fairOdd.toFixed(3)),
      reason: null,
      matches: result.matches.map((m) => ({
        home: m.home,
        away: m.away,
        startsAt: new Date(m.starts).toISOString(),
      })),
      quotes: result.quotes ?? null,
      marginOfError: result.margin ?? 0,
      estimated: result.estimated ?? false,
      canPush: result.canPush,
    };
  }
}
