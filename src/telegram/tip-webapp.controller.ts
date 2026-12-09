import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { TipWebAppService } from './tip-webapp.service';
import { TipWebAppEditDto } from './dto/tip-webapp.dto';

/**
 * Rotas do Mini App de edição (tela /tg/editar do front). Sem JWT: quem chama
 * é o Telegram de quem abriu, provado pelo initData no Authorization.
 */
@ApiExcludeController()
@Controller('telegram/webapp')
export class TipWebAppController {
  constructor(private readonly tipWebApp: TipWebAppService) {}

  @Get('tip/:tipId')
  view(
    @Headers('authorization') authorization: string | undefined,
    @Param('tipId', ParseIntPipe) tipId: number,
  ) {
    return this.tipWebApp.view(authorization, tipId);
  }

  @Post('tip/:tipId/edit')
  edit(
    @Headers('authorization') authorization: string | undefined,
    @Param('tipId', ParseIntPipe) tipId: number,
    @Body() body: TipWebAppEditDto,
  ) {
    return this.tipWebApp.edit(authorization, tipId, body);
  }
}
