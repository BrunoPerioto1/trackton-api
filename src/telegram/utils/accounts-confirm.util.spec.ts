import { accountsAlert, CONFIRM_RE, confirmPrefix } from './accounts-confirm.util';
import { withPrefix, withoutPrefix } from './tip-text.util';
import * as x from './tip-extractors.util';
import { accountsFromText, accountsLine, tipsCopyKeyboard } from './tip-keyboard.util';

const parts = [
  { accountId: 1, name: 'Conta 1', stake: 50 },
  { accountId: 2, name: 'Conta 2', stake: 50 },
];
const tip = `🏠 Bet365\n🆚 Flamengo x Palmeiras\n⚽️ Futebol\n📌 Mais de 2.5 gols\n🏷 1,85\n🚦 R$ 50,00\n${accountsLine(2, 50)}\n\n🎯 Apostar R$ 100,00\n💰 Lucro R$ 85,00`;

describe('confirmação por conta', () => {
  it('monta a confirmação e sai inteira, devolvendo a tip', () => {
    const prefix = confirmPrefix(parts, 100);
    expect(prefix).toBe('👥 Confirmar em 2 contas?\n1️⃣ Conta 1 — R$ 50,00\n2️⃣ Conta 2 — R$ 50,00\n💰 Total R$ 100,00\n\n');
    const body = { text: tip, entities: [{ type: 'bold', offset: 3, length: 6 }] };
    const comConfirmacao = withPrefix(body, prefix);
    expect(withoutPrefix(comConfirmacao, CONFIRM_RE)).toEqual(body);
  });

  it('não mexe na tip sem confirmação', () => {
    const body = { text: tip, entities: undefined };
    expect(withoutPrefix(body, CONFIRM_RE)).toBe(body);
  });

  it('alerta cabe no limite do Telegram', () => {
    const txt = accountsAlert(parts, { odd: 1.85, market: 'x'.repeat(300) }, 'Bet365');
    expect([...txt].length).toBeLessThanOrEqual(200);
    expect(txt.startsWith('✅ Aposta salva em 2 contas')).toBe(true);
  });
});

describe('linha 👥 e teclado', () => {
  it('a linha diz o valor por conta e o total', () => {
    expect(accountsLine(2, 50)).toBe('👥 2 contas · R$ 50,00 por conta = R$ 100,00');
    expect(accountsLine(3, null)).toBe('👥 3 contas nessa casa');
  });

  it('lê quantas contas a cópia tem', () => {
    expect(accountsFromText(tip)).toBe(2);
    expect(accountsFromText('🏠 Bet365')).toBeNull();
  });

  it('o Planilhar vira "nas N contas" e abre a confirmação', () => {
    const kb = tipsCopyKeyboard(7, tip);
    expect(kb.inline_keyboard[0]).toEqual([{ text: '👥 Planilhar nas 2 contas', callback_data: 'contas:7' }]);
    expect(kb.inline_keyboard.at(-1)!.map((b) => b.text)).toEqual(['✏️', '❌']);
  });

  it('conta única continua igual', () => {
    const kb = tipsCopyKeyboard(7, '🏠 Bet365\n🏷 1,85');
    expect(kb.inline_keyboard[0][0]).toEqual({ text: 'Planilhar', callback_data: 'planilhar:7' });
  });
});

describe('a linha 👥 não confunde a leitura da tip', () => {
  it('limite, stake e odd continuam os do canal/entrega', () => {
    expect(x.extractLimitFromText(tip)).toBe(50);
    expect(x.extractRecommendedStakeFromText(tip)).toBe(100);
    expect(x.extractOddFromText(tip)).toBe(1.85);
    expect(x.parseBetLocal(tip)?.market).toBe('Mais de 2.5 gols');
  });
});
