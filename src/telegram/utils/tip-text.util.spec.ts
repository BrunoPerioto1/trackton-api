import { compactTipText } from './tip-text.util';
import {
  extractGameFromText, extractHouseFromText, extractLimitFromText, extractMarketFromText,
  extractOddFromText, extractPercent, extractSportFromText,
} from './tip-extractors.util';

const stake = [
  '🏠 Stake.com',
  '🆚 Real Oviedo CF x RC Celta Fortuna',
  '⚽ Futebol',
  '📌 Real Oviedo CF -2.5 - Cantos handicap',
  '🏷 1.95',
  '🚦 Limite da aposta: US$??,00',
  '🛑 1,13%',
  '💰 US$20,39 (R$113,00)',
  '🆓 Não',
  '🔮',
  '👨‍💼 ADM: Julio Bucci',
  '📆 30/11/2026 16h30',
  '🏆',
  '',
  'https://stake.com/pt/sports/x',
  '',
  'Odd justa: 1.870',
  '',
  '📊 Odd mudou? Clique AQUI e calcule quanto vale.',
].join('\n');

describe('compactTipText', () => {
  it('enxuga e mantém o que o Planilhar relê', () => {
    const calcOff = stake.indexOf('AQUI');
    const houseOff = stake.indexOf('Stake.com');
    const r = compactTipText(stake, [
      { type: 'text_link', offset: houseOff, length: 9, url: 'https://stake.com' },
      { type: 'text_link', offset: calcOff, length: 4, url: 'https://calc.peixeesperto.com.br' },
    ]);
    expect(r.text).toBe([
      '🏠 Stake.com',
      '🆚 Real Oviedo CF x RC Celta Fortuna',
      '⚽ Futebol',
      '📌 Real Oviedo CF -2.5 - Cantos handicap',
      '🏷 1.95 · +1,13% · justa 1.870',
      '📆 30/11/2026 16h30',
      '',
      '🔗 Abrir na casa',
    ].join('\n'));
    expect(extractHouseFromText(r.text)).toBe('Stake.com');
    expect(extractGameFromText(r.text)).toBe('Real Oviedo CF x RC Celta Fortuna');
    expect(extractSportFromText(r.text)).toBe('Futebol');
    expect(extractMarketFromText(r.text)).toBe('Real Oviedo CF -2.5 - Cantos handicap');
    expect(extractOddFromText(r.text)).toBe(1.95);
    expect(extractPercent(r.text)).toBe(1.13);
    const ents = r.entities!;
    expect(ents).toHaveLength(2);
    expect(r.text.slice(ents[0].offset, ents[0].offset + ents[0].length)).toBe('Stake.com');
    expect(ents[1]).toMatchObject({ type: 'text_link', url: 'https://stake.com/pt/sports/x' });
    expect(r.text.slice(ents[1].offset, ents[1].offset + ents[1].length)).toBe('🔗 Abrir na casa');
  });

  it('mantém o limite com valor', () => {
    const t = stake.replace('US$??,00', 'US$20,00 (R$110,86)');
    const r = compactTipText(t, undefined);
    expect(r.text).toContain('🚦 Limite da aposta: US$20,00');
    expect(extractLimitFromText(r.text)).toBe(extractLimitFromText(t));
  });

  it('SOBRECARGA passa intacta', () => {
    const t = 'SOBRECARGA\n\nStake.com\nA x B\nFutebol\nM\n5.70\nADM: FishBot';
    expect(compactTipText(t, undefined).text).toBe(t);
  });
});
