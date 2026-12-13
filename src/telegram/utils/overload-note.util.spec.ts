import { overloadSummaryLine, parseOverloadNote, personalOverloadLine } from './overload-note.util';

describe('parseOverloadNote', () => {
  const tip = (...extra: string[]) =>
    [
      '🏠 99play',
      '🆚 A x B',
      '⚽️ Basquete',
      '📌 Over',
      '🏷 2.15',
      '🛑 1,41%',
      '',
      'Sobrecarga: esta aposta já tem 0,57%; a regra agora é 1,41%. Esta aporta 0,84%.',
      ...extra,
    ].join('\n');

  it('lê os números e as entradas anteriores', () => {
    const n = parseOverloadNote(
      tip(
        '• 0,57% · 99play @2.10 · 12/12 12h29',
        '• 0,30% · Stake @2.05 · 12/12 15h00',
        '',
        'Odd justa: 2.0',
      ),
    );
    expect(n).toEqual({
      previousPercent: 0.57,
      targetPercent: 1.41,
      addPercent: 0.84,
      entries: [
        { percent: 0.57, house: '99play', odd: 2.1, at: '12/12 12h29' },
        { percent: 0.3, house: 'Stake', odd: 2.05, at: '12/12 15h00' },
      ],
    });
    expect(overloadSummaryLine(n!)).toBe(
      '⚠️ Sobrecarga · já saiu 0,57% (2x) · total 1,41% · esta +0,84%',
    );
  });

  it('sem "aporta" calcula a diferença', () => {
    const t = tip().replace(' Esta aporta 0,84%.', '');
    expect(parseOverloadNote(t)?.addPercent).toBe(0.84);
  });

  it('cabeçalho SOBRECARGA sem nota não é nota', () => {
    expect(
      parseOverloadNote('SOBRECARGA\n\nCloudbet\nA x B\nBasquete\nOver\n1.84'),
    ).toBeNull();
  });
});

describe('personalOverloadLine', () => {
  const note = { previousPercent: 0.57, targetPercent: 1.41, addPercent: 0.84, entries: [] };

  it('não pegou as anteriores (filtro de % ou não deu tempo): vale o total', () => {
    expect(personalOverloadLine(note, { userBets: 0, userStake: 0, remainingStake: 141 })).toBe(
      '⚠️ Sobrecarga · você não pegou as anteriores · vale o total 1,41%',
    );
  });

  it('pegou: mostra o que tem e o que falta', () => {
    expect(personalOverloadLine(note, { userBets: 1, userStake: 57, remainingStake: 84 })).toBe(
      '⚠️ Sobrecarga · você já tem R$ 57,00 nesta aposta · falta R$ 84,00',
    );
    expect(personalOverloadLine(note, { userBets: 2, userStake: 150, remainingStake: 0 })).toBe(
      '⚠️ Sobrecarga · você já tem R$ 150,00 nesta aposta · total já atingido',
    );
  });
});
