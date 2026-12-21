import { compactTipText } from '../telegram/utils/tip-text.util';
import { limitChanged, recalcRecommendation } from '../telegram/utils/tip-edit.util';
import {
  entersFull, missingStakeFromText, overloadSummaryLine, parseOverloadNote, personalOverloadLine, userOverload,
} from '../telegram/utils/overload-note.util';
import { completeNote, quotedText, sentPercent, type QuotedTip } from '../telegram/utils/quoted-tip.util';
import { QuotedTips } from './quoted-tips';

const aporteNote = (ja: string, valeria: string) =>
  `APORTE: Já temos ${ja}% que converge com esta seleção, conforme aposta marcada neste post. O envio de agora valeria ${valeria}% originalmente, e o campo apenas COMPLETA o que já temos.`;
const EXTRA = 'SOBRECARGA: Já temos 0,55% que converge com esta seleção, conforme aposta marcada neste post.';

const tipText = (game: string, percent: string, money: string, note?: string, quoted?: string) =>
  [
    '🏠 CocoBet', `🆚 ${game}`, '⚽️ Futebol', '📌 Mandante vence - Resultado final (1X2)', '🏷 2.00',
    '🚦 Limite da aposta: US$??,00', `🛑 ${percent}%`, `💰 US$5,00 (R$${money})`, '🆓 Não', '',
    ...(note ? [note, '', 'Odd justa: 1.900', ''] : []),
    // O repasse corta a citação em ~200 caracteres.
    ...(quoted ? ['📌 RESPONDENDO A:', quoted.slice(0, 160), '📷 Foto original encontrada'] : []),
  ].join('\n');

const at = (h: number) => new Date(Date.UTC(2026, 11, 17, h));
const row = (id: number, percent: number, text: string) => ({ id, percent, text, createdAt: at(id % 24) });

// 1 → 2 (aporte 0,30) → 3 (aporte 0,27), como as tips 7732 < 7745 < 7757.
const t1 = row(1, 0.67, tipText('Alfa FC x Beta FC', '0,67', '67,00'));
const t2 = row(2, 0.97, tipText('Alfa FC x Gama FC', '0,97', '30,00', aporteNote('0,67', '0,97'), t1.text));
const t3 = row(3, 1.24, tipText('Alfa FC x Delta FC', '1,24', '27,00', aporteNote('0,97', '1,24'), t2.text));
const all = [t1, t2, t3, row(4, 2, tipText('Outro x Jogo', '2,00', '200,00'))];
const finder = (rows: typeof all) =>
  jest.fn((snippets: string[], since: Date) =>
    Promise.resolve(rows.filter((r) => r.createdAt >= since && snippets.some((s) => r.text.includes(s)))),
  );
const ids = (chain: QuotedTip[][] | undefined) => (chain ?? []).map((l) => l.map((t) => t.id));

describe('nota que cita a tip anterior', () => {
  it('lê os dois modelos novos', () => {
    expect(parseOverloadNote(t2.text)).toMatchObject({ mode: 'aporte', kind: 'lado', previousPercent: 0.67, rulePercent: 0.97, entries: [] });
    expect(parseOverloadNote(EXTRA)).toMatchObject({ mode: 'extra', previousPercent: 0.55, rulePercent: null });
    expect(parseOverloadNote('Sobrecarga: já temos 1,27% neste lado do jogo; esta vale 0,68%.')?.mode).toBeNull();
  });

  it('nota da tip citada não é desta', () => {
    const t = ['🏠 A', '🆚 B x C', '🏷 2.00', '', '📌 RESPONDENDO A:', '🏠 D', aporteNote('0,20', '0,90')].join('\n');
    expect(parseOverloadNote(t)).toBeNull();
    expect(compactTipText(t, undefined).text).toContain('APORTE: Já temos');
  });

  it('o 💰 diz quanto o canal mandou; sem ele vale a %', () => {
    expect(sentPercent(t2.text, 0.97)).toBeCloseTo(0.3);
    expect(sentPercent('SOBRECARGA\n\nLimite da aposta: US$??,00\n0,73%\nUS$12,65 (R$1.073,00)', 0.73)).toBeCloseTo(10.73);
    expect(sentPercent('🛑 0,73%', 0.73)).toBe(0.73);
  });

  it('citação curta demais não identifica tip', () => {
    expect(quotedText('AVISO\n📌 RESPONDENDO A:\nboa noite')).toBeNull();
    expect(quotedText('🏠 A\n🏷 2.00')).toBeNull();
  });
});

describe('QuotedTips', () => {
  it('segue a cadeia de citadas e lembra dela', async () => {
    const find = finder(all);
    const quoted = new QuotedTips(find);
    expect(ids((await quoted.chains([t3])).get(3))).toEqual([[2], [1]]);
    expect(find).toHaveBeenCalledTimes(2);
    expect(ids((await quoted.chains([t3, t2])).get(2))).toEqual([[1]]);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('não achou: cadeia vazia, e tenta de novo depois', async () => {
    const find = finder([]);
    const quoted = new QuotedTips(find);
    expect(ids((await quoted.chains([t2])).get(2))).toEqual([]);
    await quoted.chains([t2]);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('canal repetiu a mesma tip: as duas contam', async () => {
    const again = { ...t1, id: 1.5 };
    expect(ids((await new QuotedTips(finder([...all, again])).chains([t2])).get(2))).toEqual([[1.5, 1]]);
  });
});

describe('stake do aporte', () => {
  const banca = 4000;
  const chain: QuotedTip[][] = [[t2], [t1]];
  const calc = (stakes: number[], limit: number | null = null, b: number | null = banca) => {
    const { note } = completeNote(parseOverloadNote(t3.text)!, t3, chain);
    const u = userOverload(note, { tipPercent: 1.24, limit, banca: b, userStakes: stakes });
    return { ...u, line: personalOverloadLine(note, u) };
  };

  it('não pegou as anteriores: regra cheia', () => {
    expect(calc([])).toMatchObject({
      reason: 'livre', remainingStake: 49.6, previousEntries: 2,
      line: '⚠️ Aporte · canal já tem 0,97%, você não pegou · entrada cheia',
    });
  });

  it('pegou todas: só o que o canal aporta', () => {
    expect(calc([12, 26.8])).toMatchObject({
      reason: 'falta', remainingStake: 10.8, userStake: 38.8,
      line: '⚠️ Aporte · canal já tem 0,97%, você R$ 38,80 · falta R$ 10,80',
    });
  });

  it('pegou parte: o que falta pra regra, no limite da casa', () => {
    expect(calc([12])).toMatchObject({ reason: 'falta', remainingStake: 37.6 });
    expect(calc([12], 20).remainingStake).toBe(20);
  });

  it('já passou da regra: não entra', () => {
    expect(calc([60])).toMatchObject({
      reason: 'completo', remainingStake: 0,
      line: '⚠️ Aporte · canal já tem 0,97%, você R$ 60,00 · regra atingida, não entre',
    });
  });

  it('sem banca não inventa valor', () => {
    expect(calc([12], null, null)).toMatchObject({ remainingStake: null, line: '⚠️ Aporte · canal já tem 0,97%, você R$ 12,00' });
  });

  it('para na soma do "já temos": entrada de outra seleção fica fora', () => {
    // Como a 7768: cita a 7757, mas só os 0,27% dela são deste lado.
    const t = { text: tipText('Delta FC x Zeta FC', '1,26', '99,00', aporteNote('0,27', '1,26'), t3.text), percent: 1.26 };
    const r = completeNote(parseOverloadNote(t.text)!, t, [[t3], [t2], [t1]]);
    expect(r.tipIds).toEqual([3]);
    expect(r.note).toMatchObject({ rulePercent: 1.26, countedShare: 1 });
  });

  it('canal aporta mesmo com "já temos" acima da regra da tip (7791)', () => {
    const t = { text: tipText('X x Y', '0,60', '27,00', aporteNote('0,97', '0,60'), t2.text), percent: 0.6 };
    const { note } = completeNote(parseOverloadNote(t.text)!, t, chain);
    expect(userOverload(note, { tipPercent: 0.6, limit: null, banca, userStakes: [12, 26.8] })).toMatchObject({
      reason: 'falta', remainingStake: 10.8,
    });
  });

  it('entradas somam mais que o "já temos": desconta na proporção dele', () => {
    const t = { text: tipText('X x Y', '3,12', '220,00', aporteNote('0,92', '3,12'), t2.text), percent: 3.12 };
    const { note } = completeNote(parseOverloadNote(t.text)!, t, chain);
    expect(note.countedShare).toBeCloseTo(0.92 / 0.97);
    expect(userOverload(note, { tipPercent: 3.12, limit: null, banca, userStakes: [12, 26.8] })).toMatchObject({
      userStake: 36.8, remainingStake: 88,
    });
  });

  it('cita prop de jogador que converge em parte: a aposta nela não conta inteira (8220)', () => {
    // Canal mandou 0,50% no jogador e conta 0,13% no total do time.
    const prop = { id: 8191, text: tipText('Nets x Wizards', '1,93', '50,00'), percent: 1.93 };
    const t = { text: tipText('Nets x Wizards', '2,41', '229,00', aporteNote('0,13', '2,41'), prop.text), percent: 2.41 };
    const { note } = completeNote(parseOverloadNote(t.text)!, t, [[prop]]);
    const u = userOverload(note, { tipPercent: 2.41, limit: 999, banca, userStakes: [77.2] });
    expect(u).toMatchObject({ reason: 'falta', userStake: 20.07, remainingStake: 76.73 });
    expect(personalOverloadLine(note, u)).toBe('⚠️ Aporte · canal já tem 0,13%, você R$ 20,07 · falta R$ 76,73');
  });
});

describe('SOBRECARGA nova é aposta extra', () => {
  const tip = { text: `SOBRECARGA\n\nCasa\nA x B\nFutebol\nOver\n2.77\n0,62%\nUS$10,83 (R$62,00)\n\n${EXTRA}`, percent: 0.62 };
  const calc = (stakes: number[], chain: QuotedTip[][]) => {
    const { note } = completeNote(parseOverloadNote(tip.text)!, tip, chain);
    const u = userOverload(note, { tipPercent: 0.62, limit: null, banca: 4000, userStakes: stakes });
    return { ...u, line: personalOverloadLine(note, u) };
  };

  it('ter pego a anterior não muda a stake, só o aviso', () => {
    expect(calc([22], [[t1]])).toMatchObject({
      reason: 'extra', remainingStake: 24.8, line: '⚠️ Sobrecarga · canal já tem 0,55%, você R$ 18,06 · aposta extra',
    });
    expect(entersFull('extra')).toBe(true);
    expect(calc([], [[t1]])).toMatchObject({
      reason: 'livre', remainingStake: 24.8, line: '⚠️ Sobrecarga · canal já tem 0,55%, você não pegou · aposta extra',
    });
  });

  it('citada não achada: pede pra conferir', () => {
    expect(calc([], []).line).toBe('⚠️ Sobrecarga · canal já tem 0,55% · não achei as anteriores, confira');
  });
});

describe('cópia do aporte', () => {
  it('a nota vira uma linha e a citação fica', () => {
    expect(overloadSummaryLine(parseOverloadNote(t2.text)!)).toBe('⚠️ Aporte · já saiu 0,67% neste lado · regra 0,97%');
    const copia = compactTipText(t2.text, undefined, 4000, () => '⚠️ minha linha').text;
    expect(copia).toContain('\n⚠️ minha linha\n\n📌 RESPONDENDO A:\n');
    expect(copia).not.toContain('APORTE');
  });

  it('editar o limite não volta pra entrada cheia', () => {
    const copia = (limite: string) =>
      ['🏠 Casa', '🏷 2.00 · +1,24%', `🚦 Limite: R$${limite}`, '', '⚠️ Aporte · canal já tem 0,97%, você R$ 38,80 · falta R$ 10,80',
        '', '🎯 Apostar R$ 10,80', '💰 Lucro R$ 10,80'].join('\n');
    expect(missingStakeFromText(copia('50,00'))).toBe(10.8);
    expect(limitChanged(copia('50,00'), copia('80,00'))).toBe(true);
    expect(recalcRecommendation(copia('80,00'), 4000)).toContain('🎯 Apostar R$ 10,80');
    expect(recalcRecommendation(copia('5,00'), 4000)).toContain('🎯 Apostar R$ 5,00');
    expect(missingStakeFromText('⚠️ Sobrecarga · você já tem R$ 107,00 neste lado · falta R$ 83,00')).toBe(83);
    expect(missingStakeFromText('🎯 Apostar R$ 10,80')).toBeNull();
  });
});

describe('aporte com 💰 travado no limite da casa', () => {
  const tip = (id: number, pct: string, extra = '') => ({
    id, percent: Number(pct.replace(',', '.')),
    text: `🏠 99play\n🆚 Chelsea x Aston Villa\n⚽️ Futebol\n📌 Sim - Ambas marcam\n🏷 1.65\n🚦 Limite da aposta: US$8,80 (R$50,00)\n🛑 ${pct}%\n💰 US$8,80 (R$50,00)\n${extra}`,
  });
  const anterior = tip(8313, '2,34');
  const atual = tip(8320, '2,53', '\nAPORTE: Já temos 0,5% que converge com esta seleção, conforme aposta marcada neste post. O envio de agora valeria 2,53% originalmente, e o campo apenas COMPLETA o que já temos.');

  it('vale o "valeria" do canal, não 💰 + já temos', () => {
    const { note } = completeNote(parseOverloadNote(atual.text)!, atual, [[anterior]]);
    expect(note.rulePercent).toBe(2.53);
    const u = userOverload(note, { tipPercent: 2.53, limit: null, banca: 4000, userStakes: [50] });
    expect(u).toMatchObject({ reason: 'falta', remainingStake: 51.2 });
  });
});
