import { createHmac, timingSafeEqual } from 'crypto';

/** Quanto tempo depois de aberto o Mini App ainda vale (auth_date). */
export const INIT_DATA_MAX_AGE_SECONDS = 60 * 60;

/**
 * Confere o initData que o Telegram entrega ao Mini App e devolve o id do
 * Telegram de quem abriu, ou null se a assinatura não bate ou já venceu.
 *
 * É a única credencial da tela de edição: sem conferir o hash, qualquer um
 * mandaria um user.id alheio e editaria a cópia de outra pessoa.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function telegramUserFromInitData(
  initData: string,
  botToken: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  maxAgeSeconds = INIT_DATA_MAX_AGE_SECONDS,
): number | null {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret)
    .update(dataCheckString)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || nowSeconds - authDate > maxAgeSeconds)
    return null;

  try {
    const user = JSON.parse(params.get('user') ?? '') as { id?: unknown };
    return typeof user.id === 'number' ? user.id : null;
  } catch {
    return null;
  }
}
