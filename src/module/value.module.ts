import { Module } from '@nestjs/common';
import { BetSlipModule } from './bet-slip.module';
import { UsersModule } from './users.module';
import { PinnoddsClient } from '../value/pinnodds.client';
import { ProplineClient } from '../value/propline.client';
import { ValueController } from '../value/value.controller';
import { ValuePhotoService } from '../value/value-photo.service';
import { ValueService } from '../value/value.service';

@Module({
  imports: [BetSlipModule, UsersModule],
  controllers: [ValueController],
  providers: [PinnoddsClient, ProplineClient, ValueService, ValuePhotoService],
  exports: [ValuePhotoService],
})
export class ValueModule {}
