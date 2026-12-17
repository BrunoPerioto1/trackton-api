import { Telegraf } from 'telegraf';

export const ASK_BOT = 'ASK_BOT';

/**
 * Bot à parte só pro "Deseja apostar?": no do Trackton toda tip já chega, e a
 * pergunta se perderia no meio. Sem o token a API sobe igual e a extensão
 * segue perguntando só no computador.
 */
export function createAskBot(): Telegraf | null {
  const token = process.env.TELEGRAM_ASK_BOT_TOKEN?.trim();
  return token ? new Telegraf(token) : null;
}
