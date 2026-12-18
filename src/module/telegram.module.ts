import { Module } from '@nestjs/common';
import { TelegramService } from '../telegram/telegram.service';
import { GrokService } from '../telegram/grok.service';
import { BetModule } from './bet.module';
import { HouseModule } from './house.module';
import { DatabaseModule } from '../infra/db/db.module';
import { UsersModule } from './users.module';
import { TelegramController } from '../telegram/telegram.controller';
import { AccessController } from '../telegram/access.controller';
import { TipsModule } from './tips.module';
import { TelegramBotModule } from './telegram-bot.module';
import { BotCommandsService } from '../telegram/bot-commands.service';
import { BetTextService } from '../telegram/bet-text.service';
import { BetSlipModule } from './bet-slip.module';
import { BetAudioService } from '../telegram/bet-audio.service';
import { TipFanoutService } from '../telegram/tip-fanout.service';
import { PendentesService } from '../telegram/pendentes.service';
import { TelegramCallbackService } from '../telegram/telegram-callback.service';
import { RateLimitModule } from './rate-limit.module';
import { TipWebAppController } from '../telegram/tip-webapp.controller';
import { TipWebAppService } from '../telegram/tip-webapp.service';
import { ValueModule } from './value.module';

@Module({
  imports: [
    BetModule,
    HouseModule,
    DatabaseModule,
    UsersModule,
    TipsModule,
    BetSlipModule,
    TelegramBotModule,
    RateLimitModule,
    ValueModule,
  ],
  controllers: [TelegramController, AccessController, TipWebAppController],
  providers: [
    TelegramService,
    GrokService,
    BotCommandsService,
    BetTextService,
    BetAudioService,
    TipFanoutService,
    PendentesService,
    TelegramCallbackService,
    TipWebAppService,
  ],
})
export class TelegramModule {}
