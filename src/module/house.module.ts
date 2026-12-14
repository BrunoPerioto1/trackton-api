import { Module } from '@nestjs/common';
import { HouseService } from '../house/house.service';
import { HouseController } from '../house/house.controller';
import { HouseRepository } from '../infra/repository/house.repository';
import { HouseAccountService } from '../house/house-account.service';
import { HouseAccountRepository } from '../infra/repository/house-account.repository';

@Module({
  controllers: [HouseController],
  providers: [HouseService, HouseRepository, HouseAccountService, HouseAccountRepository],
  exports: [HouseService, HouseRepository, HouseAccountService],
})
export class HouseModule {}
