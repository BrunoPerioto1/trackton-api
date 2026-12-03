import { refusedHouseDecision, refusedHouseLine } from './refused-house.util';

describe('refusedHouseDecision', () => {
  it('casa fora da lista segue normal', () => {
    expect(refusedHouseDecision(3, { refusedHouseIds: [1, 2], refusedHouseMode: 'skip' })).toBe('send');
  });

  it('tip sem casa cadastrada segue normal', () => {
    expect(refusedHouseDecision(null, { refusedHouseIds: [1], refusedHouseMode: 'skip' })).toBe('send');
  });

  it('casa recusada no modo aviso', () => {
    expect(refusedHouseDecision(2, { refusedHouseIds: [2], refusedHouseMode: 'warn' })).toBe('warn');
  });

  it('casa recusada no modo não enviar', () => {
    expect(refusedHouseDecision(2, { refusedHouseIds: [2], refusedHouseMode: 'skip' })).toBe('skip');
  });

  it('sem modo definido cai no aviso', () => {
    expect(refusedHouseDecision(2, { refusedHouseIds: [2] })).toBe('warn');
  });

  it('linha de aviso', () => {
    expect(refusedHouseLine('Cloudbet')).toBe('🚫 Você recusou a Cloudbet');
  });
});
