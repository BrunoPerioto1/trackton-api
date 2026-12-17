// Execute após disponibilizar a URL pública, nunca em cada cold start/preview build.
require('dotenv').config();
const { Telegram } = require('telegraf');

async function main() {
  // --ask: só o bot da pergunta "Deseja apostar?" (src/bet-ask), sem encostar
  // no webhook do principal.
  const onlyAsk = process.argv.includes('--ask');
  const askToken = process.env.TELEGRAM_ASK_BOT_TOKEN?.trim();
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const appUrl = process.env.APP_URL;
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!token || !appUrl || !secret)
    throw new Error('Defina TELEGRAM_BOT_TOKEN, APP_URL e TELEGRAM_WEBHOOK_SECRET.');
  if (onlyAsk && !askToken) throw new Error('Defina TELEGRAM_ASK_BOT_TOKEN.');
  // O Telegram só aceita 1-256 caracteres de A-Z, a-z, 0-9, _ e -.
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(secret))
    throw new Error('TELEGRAM_WEBHOOK_SECRET: 16 a 256 caracteres, só letras, números, _ e -.');
  const url = new URL(appUrl);
  if (url.protocol !== 'https:') throw new Error('APP_URL precisa usar HTTPS.');
  const startedAt = performance.now();
  // O token do bot não vai mais na URL (aparecia nos logs da Vercel): quem
  // autentica o update é o secret_token, que o Telegram manda em header.
  if (!onlyAsk) {
    await new Telegram(token).setWebhook(`${appUrl.replace(/\/$/, '')}/telegram`, {
      secret_token: secret,
    });
  } else {
    await new Telegram(askToken).setWebhook(`${appUrl.replace(/\/$/, '')}/telegram/ask`, {
      secret_token: secret,
      allowed_updates: ['message', 'callback_query'],
    });
  }
  console.log(
    `[TELEGRAM_SETUP] bot=${onlyAsk ? 'pergunta' : 'principal'} webhook_registered=true duration_ms=${Math.round(performance.now() - startedAt)}`,
  );
}

main().catch((error) => {
  // Não imprimir URL/objeto do erro: podem conter token ou segredo.
  console.error(
    'Falha ao registrar webhook:',
    error?.response?.description ?? error?.message ?? 'Verifique configuração e conectividade.',
  );
  process.exitCode = 1;
});
