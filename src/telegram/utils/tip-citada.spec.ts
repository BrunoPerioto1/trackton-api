import type { MessageEntity } from 'telegraf/types';
import { HouseService } from '../../house/house.service';
import { altHouseText, extractAltHouses } from './alt-house.util';
import { parseOverloadNote } from './overload-note.util';
import { applyTipEdit, recalcRecommendation } from './tip-edit.util';
import {
  extractCalcLinkFromEntities, extractHouseFromText, extractLimitFromText, extractLinkFromText, extractMarketFromText, extractPercent,
  extractRecommendedStakeFromText, ownTipText, parseBetLocal,
} from './tip-extractors.util';
import { compactTipText } from './tip-text.util';

// Tip 7760 (17/12/2026), com as URLs trocadas.
const CITADA = [
  '📌 RESPONDENDO A:',
  '🏠 Betazo',
  '🆚 Jablonec x FC Iberia 1999 / FK Kauno Zalgiris x SC Freiburg',
  '⚽️ Futebol',
  '📌 FK Jablonec / SC Freiburg - Resultado final (1X2)',
  '🏷 2.15',
  '🚦 Limite', // o repasse corta a citação no meio
];
const PROPRIA = [
  'SOBRECARGA',
  '',
  'OddsTurbo',
  'FK Jablonec x FC Iberia 1999',
  'Futebol',
  'FK Jablonec e não ambas marcam - Resultado e ambas marcam',
  '2.37',
  'Limite da aposta: US$8,67 (R$50,00)',
  '0,55%',
  'US$8,67 (R$50,00)',
  'Não',
  'ADM: FishBot',
  '17/12/2026 17h00',
  'Liga Conferência',
  '',
  'https://oddsturbo.com/r/x',
  '',
  'SOBRECARGA: Já temos 0,35% que converge com esta seleção, conforme aposta marcada neste post.',
  '',
  'Odd justa: 2.300',
  '',
];
const sobrecarga = [...PROPRIA, ...CITADA].join('\n');
const BET = {
  game: 'FK Jablonec x FC Iberia 1999',
  sport: 'Futebol',
  market: 'FK Jablonec e não ambas marcam - Resultado e ambas marcam',
  odd: 2.37,
};

describe('SOBRECARGA com a tip citada no fim', () => {
  it('lê os campos dela, não os da citada', () => {
    expect(parseBetLocal(sobrecarga)).toEqual(BET);
    expect(extractHouseFromText(sobrecarga)).toBe('OddsTurbo');
    expect(extractPercent(sobrecarga)).toBe(0.55);
    // O "🚦 Limite" cortado da citada fazia sair 8,67 (o valor em dólar).
    expect(extractLimitFromText(sobrecarga)).toBe(50);
  });

  it('a casa cadastrada é a dela', async () => {
    const houses = [{ id: 1, name: 'Betazo' }, { id: 2, name: 'OddsTurbo' }];
    const service = new HouseService({} as never);
    expect((await service.findHouseFromText(sobrecarga, houses as never))?.id).toBe(2);
  });

  it('a cópia põe % e odd justa na odd dela e deixa a citada quieta', () => {
    const r = compactTipText<MessageEntity>(sobrecarga, undefined);
    expect(r.text).toBe([
      'SOBRECARGA', '', '🏠 OddsTurbo', '🆚 FK Jablonec x FC Iberia 1999', '⚽️ Futebol',
      '📌 FK Jablonec e não ambas marcam - Resultado e ambas marcam', '🏷 2.37 · +0,55% · justa 2.300', 'Limite: R$50,00',
      '', '🔗 Abrir na OddsTurbo', '', '⚠️ Sobrecarga · já saiu 0,35% neste lado', '', ...CITADA,
    ].join('\n'));
  });

  it('a cópia entregue é lida igual, e a 🎯 depois da citação continua valendo', () => {
    const copia = `${compactTipText<MessageEntity>(sobrecarga, undefined).text}\n\n🎯 Apostar R$ 50,00\n💰 Lucro R$ 68,50`;
    expect(parseBetLocal(copia)).toEqual(BET);
    expect(extractHouseFromText(copia)).toBe('OddsTurbo');
    expect(extractPercent(copia)).toBe(0.55);
    expect(extractLimitFromText(copia)).toBe(50);
    expect(extractRecommendedStakeFromText(copia)).toBe(50);
  });

  it('cópia entregue antes da correção (campos sem emoji) também é lida certo', () => {
    const antiga = [...PROPRIA.slice(0, 7), 'Limite: R$50,00', '', ...CITADA.slice(0, 5), '🏷 2.15 · +0,55% · justa 2.300',
      '🚦 Limite', '', '🎯 Apostar R$ 8,67', '💰 Lucro R$ 9,97'].join('\n');
    expect(parseBetLocal(antiga)).toEqual(BET);
    expect(extractHouseFromText(antiga)).toBe('OddsTurbo');
    expect(extractLimitFromText(antiga)).toBe(50);
    expect(extractRecommendedStakeFromText(antiga)).toBe(8.67);
  });

  it('Editar muda a odd e a casa dela e refaz o lucro', () => {
    const copia = `${compactTipText<MessageEntity>(sobrecarga, undefined).text}\n\n🎯 Apostar R$ 50,00\n💰 Lucro R$ 68,50`;
    const r = recalcRecommendation(applyTipEdit(copia, { odd: 2.5, house: 'Stake', limit: 30 }), null);
    expect(parseBetLocal(r)?.odd).toBe(2.5);
    expect(extractHouseFromText(r)).toBe('Stake');
    expect(r).toContain('\n💰 Lucro R$ 75,00');
    expect(r).toContain(CITADA.join('\n'));
  });

  it('sem %, link ou nota próprios, não pega os da citada', () => {
    const t = ['SOBRECARGA', '', 'CopaWin', 'A x B', 'Futebol', 'Over', '6.05', '', ...CITADA, '🛑 2,65%', 'https://citada.com/x',
      '2,69 @2,50 https://stake.com/y', 'Odd justa: 1.500', 'Sobrecarga: esta aposta já tem 0,57%; a regra agora é 1,41%.',
      'Odd mudou? Clique AQUI'].join('\n');
    expect(extractPercent(t)).toBeNull();
    expect(extractLimitFromText(t)).toBeNull();
    expect(extractLinkFromText(t)).toBeNull();
    expect(parseOverloadNote(t)).toBeNull();
    const calc = { type: 'text_link', offset: t.indexOf('Odd mudou'), length: 9, url: 'https://calc.com/?justa=1.5' };
    expect(extractCalcLinkFromEntities(t, [calc])).toBeNull();
    const copia = compactTipText<MessageEntity>(t, undefined).text;
    expect(copia).toContain('\n🏷 6.05\n');
    expect(extractAltHouses(copia)).toEqual([]);
    expect(altHouseText(copia, 0)).toBeNull();
  });

  it('citada também sem emoji', () => {
    const t = ['SOBRECARGA', '', 'CocoBet', 'A x B', 'Futebol', 'Over', '4.29', '0,73%', '', '📌 RESPONDENDO A:', 'SOBRECARGA', '',
      'CopaWin', 'C x D', 'Futebol', 'Under', '2.42', '0,43%'].join('\n');
    expect(parseBetLocal(t)).toEqual({ game: 'A x B', sport: 'Futebol', market: 'Over', odd: 4.29 });
    expect(parseBetLocal(compactTipText<MessageEntity>(t, undefined).text)?.odd).toBe(4.29);
  });
});

describe('citação em que a citada é a tip', () => {
  const citada = [...CITADA.slice(0, 6), '🚦 Limite da aposta: R$325,50', '🛑 1,7%'];
  const esperado = {
    game: 'Jablonec x FC Iberia 1999 / FK Kauno Zalgiris x SC Freiburg',
    sport: 'Futebol',
    market: 'FK Jablonec / SC Freiburg - Resultado final (1X2)',
    odd: 2.15,
  };

  it.each([
    ['citação no começo', citada],
    ['comentário solto antes', ['Guys, funciona deslogado', '', ...citada]],
    ['AVISO de uma linha', ['AVISO', '', 'VOLTOU', '', ...citada]],
    ['comunicado de 5 linhas sem odd', ['AVISO', 'um', 'dois', 'três', 'quatro', 'cinco', '', ...citada]],
  ])('%s: continua lendo a citada', (_, linhas) => {
    const t = linhas.join('\n');
    expect(ownTipText(t)).toBe(t);
    expect(parseBetLocal(t)).toEqual(esperado);
    expect(extractHouseFromText(t)).toBe('Betazo');
    expect(extractLimitFromText(t)).toBe(325.5);
    expect(compactTipText<MessageEntity>(t, undefined).text).toContain('\n🏷 2.15 · +1,7%');
  });

  it('citada sem emoji depois de um comentário', () => {
    const t = ['6,83% @1,61 nessa linha.', '', '📌 RESPONDENDO A:', 'SOBRECARGA', '', 'Cloudbet', 'A x B', 'Basquete', 'Under', '2.13',
      '6,44%'].join('\n');
    expect(ownTipText(t)).toBe(t);
    expect(parseBetLocal(t)).toEqual({ game: 'A x B', sport: 'Basquete', market: 'Under', odd: 2.13 });
  });

  it('sem mercado em lugar nenhum: null, nunca "RESPONDENDO A:"', () => {
    expect(extractMarketFromText('vou mandar só superodds\n\n📌 RESPONDENDO A:')).toBeNull();
  });

  it('tip com emoji que cita uma SOBRECARGA', () => {
    const t = ['🏠 MyStake', '🆚 A x B', '⚽️ Futebol', '📌 Over', '🏷 4.13', '🛑 1,05%', '', '📌 RESPONDENDO A:', 'SOBRECARGA', '',
      'CocoBet', 'C x D', 'Futebol', 'Under', '2.42'].join('\n');
    expect(ownTipText(t)).toBe(t);
    expect(parseBetLocal(t)).toEqual({ game: 'A x B', sport: 'Futebol', market: 'Over', odd: 4.13 });
  });
});
