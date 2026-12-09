import {
  applyTipEdit,
  limitChanged,
  recalcRecommendation,
  tipEditError,
} from './tip-edit.util';

const card = [
  '🔴 5%',
  '🏠 Betano',
  '🆚 Flamengo x Palmeiras',
  '🏷 2.00',
  '🚦 Limite: R$ 60,00',
  '🎯 Recomendação de aposta: R$ 50,00',
  '💰 Lucro potencial: R$ 50,00',
].join('\n');

describe('applyTipEdit', () => {
  it('troca odd, limite e casa', () => {
    const out = applyTipEdit(card, {
      odd: 2.5,
      limit: 80,
      house: ' Superbet ',
    });
    expect(out).toContain('🏷 2.50');
    expect(out).toContain('🚦 Limite: R$ 80.00');
    expect(out).toContain('🏠 Superbet');
    expect(limitChanged(card, out)).toBe(true);
  });

  it('campo ausente não mexe', () => {
    expect(applyTipEdit(card, { odd: null, limit: undefined })).toBe(card);
  });
});

describe('recalcRecommendation', () => {
  it('só a odd mudou: mantém a stake e refaz o lucro', () => {
    const out = recalcRecommendation(applyTipEdit(card, { odd: 3 }), null);
    expect(out).toContain('🎯 Recomendação de aposta: R$ 50,00');
    expect(out).toContain('💰 Lucro potencial: R$ 100,00');
  });

  it('limite mudou: refaz pela banca e corta no limite', () => {
    const subiu = applyTipEdit(card, { limit: 2000 });
    expect(recalcRecommendation(subiu, 2000)).toContain(
      '🎯 Recomendação de aposta: R$ 100,00',
    );
    const desceu = applyTipEdit(card, { limit: 30 });
    expect(recalcRecommendation(desceu, 2000)).toContain(
      '🎯 Recomendação de aposta: R$ 30,00',
    );
  });
});

describe('tipEditError', () => {
  it('barra valores que o card não aceita', () => {
    expect(tipEditError({})).toBe('Nada pra mudar.');
    expect(tipEditError({ odd: 1 })).toBe('Odd inválida.');
    expect(tipEditError({ limit: 0 })).toBe('Limite inválido.');
    expect(tipEditError({ house: '  ' })).toBe('Nome da casa inválido.');
    expect(tipEditError({ odd: 1.8, limit: 50, house: 'Stake' })).toBeNull();
  });
});
