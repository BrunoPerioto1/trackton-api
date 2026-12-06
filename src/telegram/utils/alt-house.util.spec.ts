import { altHouseText, extractAltHouses } from './alt-house.util';
import { tipsCopyKeyboard } from './tip-keyboard.util';

const card = [
  '🏠 Cloudbet',
  '🆚 DAL Mavericks x SA Spurs',
  '⚽ Basquete',
  '📌 Daniel Gafford menos de 6.5 - Total de rebotes',
  '🏷 1.94 · +2,70% · justa 1.761',
  '🚦 Limite: R$999,00',
  '',
  '🔗 Abrir na Cloudbet',
  '',
  '🔗 Abrir na Stake · 🏷 1,92 · +2,45% · 🎯 R$ 98,00 · 💰 R$ 90,16',
  '',
  '🎯 Apostar R$ 108,00',
  '💰 Lucro R$ 101,52',
].join('\n');

describe('alt-house', () => {
  it('lê a casa alternativa da cópia', () => {
    expect(extractAltHouses(card)).toEqual([
      { name: 'Stake', odd: 1.92, percent: 2.45, stake: 98 },
    ]);
    expect(extractAltHouses('🏠 Cloudbet\n🔗 Abrir na Cloudbet')).toEqual([]);
  });

  it('reescreve a cópia com casa, odd e stake da alternativa', () => {
    const t = altHouseText(card, 0)!;
    expect(t).toContain('🏠 Stake');
    expect(t).toContain('🏷 1.92 · +2,45%');
    expect(t).toContain('🎯 Apostar R$ 98,00');
    expect(t).toContain('💰 Lucro R$ 90,16');
    expect(t).not.toContain('🚦');
    expect(t).not.toContain('Cloudbet');
    expect(altHouseText(card, 1)).toBeNull();
  });

  it('sem banca, tira a 🎯 da casa principal', () => {
    const semBanca = card
      .replace(' · 🎯 R$ 98,00 · 💰 R$ 90,16', '')
      .replace(
        '🎯 Apostar R$ 108,00\n💰 Lucro R$ 101,52',
        '🎯 Defina a banca: /stake VALOR',
      );
    const t = altHouseText(semBanca, 0)!;
    expect(t).not.toContain('Apostar');
    expect(t).toContain('🎯 Defina a banca');
  });
});

describe('tipsCopyKeyboard', () => {
  const datas = (k: ReturnType<typeof tipsCopyKeyboard>) =>
    k.inline_keyboard
      .flat()
      .map((b) => ('callback_data' in b ? b.callback_data : ''));

  it('sem alternativa fica como sempre', () => {
    expect(datas(tipsCopyKeyboard(7, '🏠 Cloudbet\n🏷 1.9'))).toEqual([
      'planilhar:7',
      'editar:7',
      'aposta_caiu:7',
    ]);
  });

  it('com alternativa oferece as duas casas', () => {
    const k = tipsCopyKeyboard(7, card);
    expect(k.inline_keyboard[0].map((b) => b.text)).toEqual([
      'Planilhar na Cloudbet',
      'Planilhar na Stake',
    ]);
    expect(datas(k)).toContain('planilhar_alt:7:0');
  });

  it('casa recusada perde o Planilhar dela', () => {
    const k = tipsCopyKeyboard(7, `${card}\n\n🚫 Você recusou a Cloudbet`);
    expect(datas(k)).toEqual([
      'planilhar_alt:7:0',
      'editar:7',
      'aposta_caiu:7',
    ]);
  });
});

describe('tipsCopyKeyboard depois do ✏️ Editar', () => {
  it('casa principal trocada pra alternativa não repete o botão', () => {
    const editado = card.replace('🏠 Cloudbet', '🏠 Stake');
    const textos = tipsCopyKeyboard(7, editado)
      .inline_keyboard.flat()
      .map((b) => b.text);
    expect(textos).toEqual(['Planilhar', '✏️ Editar', '❌ Descartar']);
  });
});
