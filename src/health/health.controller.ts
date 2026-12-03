import { Controller, Get, Header } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';

/**
 * Ping de aquecimento (.github/workflows/keep-warm.yml): mantém a function da
 * Vercel acordada pra o clique no Telegram não pagar o cold start. Não toca
 * banco nem Telegram: só responde.
 */
@ApiExcludeController()
@Controller('health')
export class HealthController {
  @Get()
  @Header('Cache-Control', 'no-store')
  ping() {
    return 'ok';
  }
}
