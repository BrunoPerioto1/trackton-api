import { refusedHouseDecision, refusedHouseLine } from './refused-house.util';

describe('refusedHouseDecision', () => {
  it('casa fora da lista segue normal', () => {
    expect(refusedHouseDecision(3, { refusedHouseIds: [1, 2], refusedHouseSkipIds: [1, 2] })).toBe('send');
  });

  it('tip sem casa cadastrada segue normal', () => {
    expect(refusedHouseDecision(null, { refusedHouseIds: [1], refusedHouseSkipIds: [1] })).toBe('send');
  });

  it('cada casa tem a sua ação', () => {
    const user = { refusedHouseIds: [1, 2], refusedHouseSkipIds: [2] };
    expect(refusedHouseDecision(1, user)).toBe('warn');
    expect(refusedHouseDecision(2, user)).toBe('skip');
  });

  it('skip sem estar recusada não vale', () => {
    expect(refusedHouseDecision(2, { refusedHouseIds: [], refusedHouseSkipIds: [2] })).toBe('send');
  });

  it('sem lista de não enviar cai no aviso', () => {
    expect(refusedHouseDecision(2, { refusedHouseIds: [2] })).toBe('warn');
  });

  it('linha de aviso', () => {
    expect(refusedHouseLine('Cloudbet')).toBe('🚫 Você recusou a Cloudbet');
  });
});
