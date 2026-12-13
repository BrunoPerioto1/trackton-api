import {
  matchUserEntries,
  overloadSummaryLine,
  parseOverloadNote,
  personalOverloadLine,
  userOverload,
  type EntryTip,
} from './overload-note.util';

// Notas reais do canal (tips de 11 a 13/12/2026), uma por modelo.
const NOTES = {
  regraAgora: [
    'Sobrecarga: esta aposta já tem 2,76%; a regra agora é 3,09%. Esta aporta 0,33%.',
    '• 2,76% · Stake.com @1.63 · 13/12 07h59',
  ],
  limiteCasa: [
    'Sobrecarga: esta aposta já tem 0,5%. Esta aporta 0,2% (o limite desta casa).',
    '• 0,5% · 99play @1.70 · 13/12 10h42',
  ],
  completa: [
    'Sobrecarga: já temos 1,07% neste lado do jogo; esta vale 1,9%. Esta completa o que falta: 0,83%.',
    '• 1,07% · dupla @4.89 · K Sport Montecchio Gallo x Teramo: Teramo · 12/12 23h12',
  ],
  maiorRegra: [
    'Sobrecarga: já temos 1,22% neste lado do jogo; esta vale 0,26%. A maior regra deste lado é 0,78%, a da aposta de 12/12 19h09.',
    '• 0,78% · quádrupla @2.51 · Ajax x Cambuur: Ajax · Mais de 1.5 · 12/12 19h09',
    '• 0,44% · tripla @3.26 · Fenerbahce x Trabzonspor: Fenerbahce SC + Ajax x Cambuur: Ajax · 13/12 01h01',
  ],
  faltavam: [
    'Sobrecarga: Volley Schonenwerd já tem 1,08% neste jogo; esta vale 2,56%. A maior regra deste lado é 2,57%, a de uma aposta já enviada. Faltavam 1,49%; esta aporta 1,48%.',
    '• 1,08% · Volley Schonenwerd -1.5 @2.03 · 13/12 09h28',
  ],
  sobram: [
    'Sobrecarga: já temos 0,62% neste lado do jogo; esta vale 0,65%. A maior regra deste lado é 0,66%, a de uma aposta já enviada. Sobram 0,04%, menos que o mínimo de 0,25%.',
    '• 0,62% · dupla @5.21 · FC Porto x Estrela Amadora: FC Porto -2.5 · 13/12 11h21',
  ],
  maisGols: [
    'Sobrecarga: já temos 0,45% em mais gols neste jogo; esta vale 0,28%. A maior regra deste lado é 0,45%, a da aposta de 12/12 12h35.',
    '• 0,45% · dupla @3.44 · Maritimo x Rio Ave: Mais de 2.5 · 12/12 12h35',
  ],
  semRegra: [
    'Sobrecarga: já temos 1,27% neste lado do jogo; esta vale 0,68%.',
    '• 0,65% · dupla @4.57 · FC Porto x Estrela Amadora: FC Porto -2.5 · 13/12 13h21',
    '• 0,62% · dupla @5.21 · FC Porto x Estrela Amadora: FC Porto -2.5 · 13/12 11h21',
  ],
  superOdd: [
    'Sobrecarga: o outro lado desta Super Odd já foi enviado. A casa só deixa pegar um dos dois.',
    '• 1,13% · Stake.com · 1x2 - CA River Plate @2.42 · 07/12 20h26',
    '• 0,27% · Stake.com @4.92 · 12/12 00h52',
  ],
};
const note = (k: keyof typeof NOTES) =>
  parseOverloadNote(['🏠 Casa', '🆚 A x B', '', ...NOTES[k], 'Limite padrão cadastrado: R$50,00', '', 'Odd justa: 2'].join('\n'))!;

describe('parseOverloadNote', () => {
  it('lê todos os modelos do canal', () => {
    expect(note('regraAgora')).toMatchObject({ kind: 'aposta', previousPercent: 2.76, rulePercent: 3.09, minimumPercent: null });
    expect(note('limiteCasa')).toMatchObject({ kind: 'aposta', previousPercent: 0.5, rulePercent: null });
    expect(note('completa')).toMatchObject({ kind: 'lado', previousPercent: 1.07, rulePercent: null });
    expect(note('maiorRegra')).toMatchObject({ kind: 'lado', previousPercent: 1.22, rulePercent: 0.78 });
    expect(note('faltavam')).toMatchObject({ kind: 'lado', previousPercent: 1.08, rulePercent: 2.57 });
    expect(note('sobram')).toMatchObject({ kind: 'lado', rulePercent: 0.66, minimumPercent: 0.25 });
    expect(note('maisGols')).toMatchObject({ kind: 'lado', previousPercent: 0.45, rulePercent: 0.45 });
    expect(note('semRegra')).toMatchObject({ kind: 'lado', previousPercent: 1.27, rulePercent: null });
    expect(note('superOdd')).toMatchObject({ kind: 'superodd', previousPercent: null });
  });

  it('entradas com o horário, mesmo com "·" no meio da descrição', () => {
    expect(note('maiorRegra').entries).toEqual([
      { percent: 0.78, label: 'quádrupla @2.51 · Ajax x Cambuur: Ajax · Mais de 1.5', at: { day: 12, month: 12, hour: 19, minute: 9 } },
      { percent: 0.44, label: 'tripla @3.26 · Fenerbahce x Trabzonspor: Fenerbahce SC + Ajax x Cambuur: Ajax', at: { day: 13, month: 12, hour: 1, minute: 1 } },
    ]);
    // A linha depois das entradas não vira entrada.
    expect(note('regraAgora').entries).toHaveLength(1);
  });

  it('cabeçalho SOBRECARGA sem nota não é nota', () => {
    expect(parseOverloadNote('SOBRECARGA\n\nCloudbet\nA x B\nBasquete\nOver\n1.84')).toBeNull();
  });
});

describe('matchUserEntries', () => {
  // Horários em UTC: 13/12 11h21 de Brasília = 14h21 UTC.
  const tip = { id: 7244, createdAt: new Date('2026-12-13T16:21:39Z') };
  const at = (iso: string, id: number, percent: number, stake: number | null, text = '🆚 FC Porto x Estrela Amadora'): EntryTip =>
    ({ id, text, percent, createdAt: new Date(iso), stake });

  it('conta só a entrada que o usuário planilhou', () => {
    expect(matchUserEntries(note('sobram'), tip, [at('2026-12-13T14:21:31Z', 7229, 0.62, 50)])).toEqual([50]);
    expect(matchUserEntries(note('sobram'), tip, [at('2026-12-13T14:21:31Z', 7229, 0.62, null)])).toEqual([]);
  });

  it('duas tips no mesmo minuto: desempata pela %', () => {
    const n = note('maisGols');
    const t = { id: 7107, createdAt: new Date('2026-12-12T20:00:00Z') };
    const c = [
      at('2026-12-12T15:35:34Z', 7088, 1.58, 100, '🆚 Outro x Jogo'),
      at('2026-12-12T15:35:42Z', 7091, 0.45, 30, '🆚 Maritimo x Rio Ave'),
    ];
    expect(matchUserEntries(n, t, c)).toEqual([30]);
  });

  it('% diferente (limite da casa): pelo time da entrada', () => {
    const c = [
      at('2026-12-13T14:21:10Z', 1, 0.9, 80, '🆚 Outro x Jogo'),
      at('2026-12-13T14:21:31Z', 7229, 0.7, 40),
    ];
    expect(matchUserEntries(note('sobram'), tip, c)).toEqual([40]);
  });
});

describe('userOverload', () => {
  const banca = 10000;

  it('não pegou nenhuma anterior (filtro de % ou não deu tempo): entrada cheia', () => {
    const u = userOverload(note('completa'), { tipPercent: 1.9, limit: null, banca, userStakes: [] });
    expect(u).toMatchObject({ reason: 'livre', remainingStake: 190 });
    expect(personalOverloadLine(note('completa'), u)).toBe('⚠️ Sobrecarga · você não pegou as anteriores · entrada cheia');
  });

  it('pegou: falta a regra menos o que já tem', () => {
    const u = userOverload(note('completa'), { tipPercent: 1.9, limit: null, banca, userStakes: [107] });
    expect(u).toMatchObject({ reason: 'falta', remainingStake: 83 });
    expect(personalOverloadLine(note('completa'), u)).toBe('⚠️ Sobrecarga · você já tem R$ 107,00 neste lado · falta R$ 83,00');
  });

  it('regra do lado maior que a da tip, mas nunca mais que a % da tip', () => {
    // Regra 2,57%, já tem 108 → faltam 149, abaixo dos 256 da tip.
    expect(userOverload(note('faltavam'), { tipPercent: 2.56, limit: null, banca, userStakes: [108] }).remainingStake).toBe(149);
    // Pegou só a tripla (44): faltam 34 pra 0,78%, mas a tip vale 26.
    expect(userOverload(note('maiorRegra'), { tipPercent: 0.26, limit: null, banca, userStakes: [44] }).remainingStake).toBe(26);
  });

  it('regra atingida e sobra abaixo do mínimo: não entrar', () => {
    const cheio = userOverload(note('maiorRegra'), { tipPercent: 0.26, limit: null, banca, userStakes: [78, 44] });
    expect(cheio).toMatchObject({ reason: 'completo', remainingStake: 0 });
    expect(personalOverloadLine(note('maiorRegra'), cheio)).toBe('⚠️ Sobrecarga · você já tem R$ 122,00 neste lado · regra atingida, não entre');
    const pouco = userOverload(note('sobram'), { tipPercent: 0.65, limit: null, banca, userStakes: [62] });
    expect(pouco).toMatchObject({ reason: 'abaixo_minimo', remainingStake: 0 });
  });

  it('limite da casa (🚦) corta o que falta', () => {
    expect(userOverload(note('limiteCasa'), { tipPercent: 0.75, limit: 20, banca, userStakes: [50] }).remainingStake).toBe(20);
  });

  it('Super Odd: pegou o outro lado, não entra', () => {
    const n = note('superOdd');
    const u = userOverload(n, { tipPercent: 1.74, limit: null, banca, userStakes: [113] });
    expect(u).toMatchObject({ reason: 'outro_lado', remainingStake: 0 });
    expect(personalOverloadLine(n, u)).toBe('⚠️ Super Odd · você já pegou o outro lado · não entre');
    expect(personalOverloadLine(n, userOverload(n, { tipPercent: 1.74, limit: null, banca, userStakes: [] }))).toBe(
      '⚠️ Super Odd · você não pegou o outro lado · pode entrar',
    );
  });
});

describe('overloadSummaryLine', () => {
  it('resumo do canal numa linha', () => {
    expect(overloadSummaryLine(note('maiorRegra'))).toBe('⚠️ Sobrecarga · já saiu 1,22% neste lado (2x) · regra 0,78%');
    expect(overloadSummaryLine(note('regraAgora'))).toBe('⚠️ Sobrecarga · já saiu 2,76% nesta aposta (1x) · regra 3,09%');
    expect(overloadSummaryLine(note('superOdd'))).toBe('⚠️ Super Odd · o outro lado já saiu, a casa só deixa pegar um');
  });
});
