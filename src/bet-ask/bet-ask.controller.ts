import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { User } from '../common/decorators/user.decorator';
import { ProGuard } from '../common/guards/pro.guard';
import { BetAskService } from './bet-ask.service';
import { CloseBetAskDto, CreateBetAskDto } from './dto/bet-ask.dto';

@ApiTags('Pergunta no celular')
@Controller('bet-asks')
@UseGuards(AuthGuard('jwt'), ProGuard)
@ApiBearerAuth()
export class BetAskController {
  constructor(private readonly service: BetAskService) {}

  @Post()
  @ApiOperation({ summary: 'Pergunta no Telegram do usuário se é pra apostar (extensão)' })
  create(@Body() dto: CreateBetAskDto, @User('userId') userId: number) {
    return this.service.create(userId, dto);
  }

  @Post(':id/poll')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Busca a resposta; o "sim" é entregue uma vez só' })
  poll(@Param('id', ParseIntPipe) id: number, @User('userId') userId: number) {
    return this.service.poll(userId, id);
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Encerra a pergunta e conta no Telegram como terminou' })
  close(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CloseBetAskDto,
    @User('userId') userId: number,
  ) {
    return this.service.close(userId, id, dto);
  }
}
