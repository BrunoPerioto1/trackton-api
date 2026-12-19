import { Injectable } from '@nestjs/common';
import {
  checkBetValue,
  valueFromConsensus,
  type BetToCheck,
  type BetValue,
} from './bet-value';
import { PinnoddsClient, pinnoddsSportId } from './pinnodds.client';
import { ProplineClient } from './propline.client';

/** "Essa odd vale?": Pinnacle primeiro, consenso de outras casas depois. */
@Injectable()
export class ValueService {
  constructor(
    private readonly odds: PinnoddsClient,
    private readonly props: ProplineClient,
  ) {}

  /** Lança SharpOddsError quando a fonte da Pinnacle não responde. */
  async check(bet: BetToCheck): Promise<BetValue> {
    const sportId = pinnoddsSportId(bet.sport);
    if (sportId === null) return { ok: false, reason: 'ESPORTE' };
    const result = checkBetValue(bet, await this.odds.upcoming(sportId));
    if (result.ok || !result.missing) return result;

    const { condition, match } = result.missing;
    const consensus = await this.props.playerConsensus(condition, match);
    if (consensus)
      return valueFromConsensus(bet.odd, result.missing, consensus);
    const market = await this.props.soccerPlayerPrice(condition, match);
    return market ? { ...result, market } : result;
  }
}
