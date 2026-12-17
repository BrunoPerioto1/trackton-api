import { Module } from '@nestjs/common';
import { AskBotController } from '../bet-ask/ask-bot.controller';
import { ASK_BOT, createAskBot } from '../bet-ask/ask-bot.provider';
import { BetAskController } from '../bet-ask/bet-ask.controller';
import { BetAskService } from '../bet-ask/bet-ask.service';
import { DatabaseModule } from '../infra/db/db.module';
import { BetAskRepository } from '../infra/repository/bet-ask.repository';
import { BetModule } from './bet.module';
import { TipsModule } from './tips.module';
import { UsersModule } from './users.module';

@Module({
  imports: [DatabaseModule, UsersModule, BetModule, TipsModule],
  controllers: [BetAskController, AskBotController],
  providers: [{ provide: ASK_BOT, useFactory: createAskBot }, BetAskRepository, BetAskService],
})
export class BetAskModule {}
