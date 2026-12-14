import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiNotFoundResponse,
  ApiQuery,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { HouseService } from './house.service';
import { HouseAccountService } from './house-account.service';
import { CreateHouseAccountDto, HouseAccountDto, UpdateHouseAccountDto } from './dto/house-account.dto';
import { HouseFilterRequestDto } from './dto/house.filter.dto';
import { UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { User } from '../common/decorators/user.decorator';

@ApiTags('Casas de Aposta')
@Controller('house')
export class HouseController {
  constructor(
    private readonly houseService: HouseService,
    private readonly accountService: HouseAccountService,
  ) {}

  // Múltiplas contas na mesma casa. Ficam antes de ':id', que tomaria
  // "accounts" por um id.
  @Get('accounts')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Contas do usuário em cada casa' })
  @ApiResponse({ status: 200, type: [HouseAccountDto] })
  listAccounts(@User('userId') userId: number) {
    return this.accountService.list(userId);
  }

  @Post('accounts')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Adiciona uma conta numa casa' })
  @ApiResponse({ status: 201, type: HouseAccountDto })
  createAccount(@Body() body: CreateHouseAccountDto, @User('userId') userId: number) {
    return this.accountService.create(userId, body.houseId, body.name);
  }

  @Patch('accounts/:id')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Renomeia, pausa ou reativa uma conta' })
  @ApiResponse({ status: 200, type: HouseAccountDto })
  updateAccount(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateHouseAccountDto,
    @User('userId') userId: number,
  ) {
    return this.accountService.update(userId, id, body);
  }

  @Delete('accounts/:id')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove uma conta (as apostas antigas guardam o nome dela)' })
  removeAccount(@Param('id', ParseIntPipe) id: number, @User('userId') userId: number) {
    return this.accountService.remove(userId, id);
  }

  @Get('balances')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Calcula saldos de casas com apostas registradas (escopo do usuário)' })
  @ApiQuery({ name: 'houseId', required: false, type: Number, description: 'Filtra por ID da casa de apostas' })
  @ApiQuery({ name: 'houseName', required: false, type: String, description: 'Filtra por nome da casa de apostas (busca parcial)' })
  @ApiResponse({
    status: 200,
    description: 'Saldos calculados com sucesso.',
  })
  calculateAllHousesBalance(@Query() filter: HouseFilterRequestDto, @User('userId') userId: number) {
    return this.houseService.getAllHousesBalanceWithFilter(filter, userId);
  }

  @Get('metrics')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Obtém métricas de casas de aposta (escopo do usuário)' })
  @ApiResponse({ status: 200, description: 'Métricas retornadas com sucesso.' })
  getHouseMetrics(@User('userId') userId: number) {
    return this.houseService.getHouseMetrics(userId);
  }

  @Get('all')
  // Unica rota do controller sem guard, e o dado e global (a mesma lista pra
  // todo mundo) — entao pode ir pro cache compartilhado da CDN sem risco de
  // vazar dado de um usuario pro outro. As demais rotas sao por usuario e NAO
  // podem receber cache publico.
  @Header('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400')
  @ApiOperation({ summary: 'Lista todas as casas de apostas' })
  @ApiResponse({ status: 200, description: 'Lista de casas retornada com sucesso.' })
  getAllHouses() {
    return this.houseService.getAllHouses();
  }

  // Criar casa saiu daqui pra POST /admin/houses: `bettingHouses` e' global
  // (nao tem userId), entao a casa que um usuario cadastrava entrava na lista
  // de todo mundo — e esta rota so' pedia um token. La' a criacao passa pelo
  // AdminGuard e ainda confere nome/apelido duplicado.

  @Get('ranking')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Ranking de casas por ROI/Lucro/Taxa de acerto (escopo do usuário)' })
  @ApiQuery({ name: 'startDate', required: false, type: String })
  @ApiQuery({ name: 'endDate', required: false, type: String })
  @ApiQuery({ name: 'minBets', required: false, type: Number })
  @ApiResponse({ status: 200, description: 'Ranking retornado com sucesso.' })
  getHouseRanking(
    @Query('startDate') startDate: string | undefined,
    @Query('endDate') endDate: string | undefined,
    @Query('minBets') minBets: string | undefined,
    @User('userId') userId: number,
  ) {
    return this.houseService.getHouseRanking(userId, startDate, endDate, minBets ? Number(minBets) : undefined);
  }

  @Get(':id/logo')
  // Sem guard pelo mesmo motivo de /all: logo de casa e' publico e igual pra
  // todo mundo — e o <img> do front nao manda o Bearer. O front pede com
  // ?v=<logoVersion>, entao trocar o logo muda a URL e o cache pode ser eterno.
  // Header na mao: com @Res() o @Header do Nest nao e' aplicado.
  @ApiOperation({ summary: 'Avatar da casa (imagem guardada no banco)' })
  @ApiResponse({ status: 200, description: 'Imagem do logo.' })
  @ApiNotFoundResponse({ description: 'Casa sem logo.' })
  async getHouseLogo(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const { bytes, mime } = await this.houseService.getHouseLogo(id);
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(bytes);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Busca uma casa por ID' })
  @ApiResponse({ status: 200, description: 'Casa encontrada com sucesso.' })
  @ApiNotFoundResponse({ description: 'Casa não encontrada.' })
  findHouseById(@Param('id', ParseIntPipe) id: number) {
    return this.houseService.findHouseById(id);
  }

  // @Get(':id/balance')
  // @ApiOperation({ summary: 'Calcula saldo de uma casa específica' })
  // @ApiResponse({ status: 200, description: 'Saldo calculado com sucesso.' })
  // @ApiNotFoundResponse({ description: 'Casa não encontrada.' })
  // calculateHouseBalance(@Param('id') id: string) {
  //   return this.houseService.calculateHouseBalance(+id);
  // }

}