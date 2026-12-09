import { createHmac } from 'crypto';
import { telegramUserFromInitData } from './webapp-init-data.util';

const TOKEN = '123456:ABC-teste';
const NOW = 1_800_000_000;

// Monta um initData assinado do mesmo jeito que o Telegram.
function sign(fields: Record<string, string>, token = TOKEN): string {
  const dataCheckString = Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret)
    .update(dataCheckString)
    .digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

const fields = {
  auth_date: String(NOW - 60),
  query_id: 'AAH',
  user: JSON.stringify({ id: 42, first_name: 'Ana' }),
};

describe('telegramUserFromInitData', () => {
  it('assinatura certa devolve o id do Telegram', () => {
    expect(telegramUserFromInitData(sign(fields), TOKEN, NOW)).toBe(42);
  });

  it('assinado com outro token não vale', () => {
    expect(
      telegramUserFromInitData(sign(fields, '999:outro'), TOKEN, NOW),
    ).toBeNull();
  });

  it('user trocado depois de assinar não vale', () => {
    const forjado = sign(fields).replace(
      encodeURIComponent('"id":42'),
      encodeURIComponent('"id":43'),
    );
    expect(forjado).not.toBe(sign(fields));
    expect(telegramUserFromInitData(forjado, TOKEN, NOW)).toBeNull();
  });

  it('aberto há mais de uma hora não vale', () => {
    const velho = sign({ ...fields, auth_date: String(NOW - 2 * 3600) });
    expect(telegramUserFromInitData(velho, TOKEN, NOW)).toBeNull();
  });

  it('sem hash, vazio ou lixo não vale', () => {
    expect(telegramUserFromInitData('', TOKEN, NOW)).toBeNull();
    expect(
      telegramUserFromInitData('user=%7B%22id%22%3A42%7D', TOKEN, NOW),
    ).toBeNull();
    expect(telegramUserFromInitData('hash=zz', TOKEN, NOW)).toBeNull();
  });
});
