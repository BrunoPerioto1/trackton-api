import { accountsNeeded, allocateStake, formatAccountStakes, isMultiAccount, splitStake, sumStakes, totalLimit } from './house-accounts.util';

const contas = [
  { id: 1, name: 'Conta 1' },
  { id: 2, name: 'Conta 2' },
];

describe('house-accounts.util', () => {
  it('só é múltipla com duas ou mais contas', () => {
    expect(isMultiAccount([])).toBe(false);
    expect(isMultiAccount([contas[0]])).toBe(false);
    expect(isMultiAccount(contas)).toBe(true);
    expect(isMultiAccount(null)).toBe(false);
  });

  it('soma o limite por conta', () => {
    expect(totalLimit(50, 2)).toBe(100);
    expect(totalLimit(50, 0)).toBe(50);
    expect(totalLimit(null, 3)).toBeNull();
  });

  it('divide em partes iguais', () => {
    expect(splitStake(100, contas)).toEqual([
      { accountId: 1, name: 'Conta 1', stake: 50 },
      { accountId: 2, name: 'Conta 2', stake: 50 },
    ]);
  });

  it('o centavo que sobra vai pra primeira conta', () => {
    const partes = splitStake(100.01, [...contas, { id: 3, name: 'Conta 3' }]);
    expect(partes.map((p) => p.stake)).toEqual([33.35, 33.33, 33.33]);
    expect(sumStakes(partes)).toBe(100.01);
  });

  it('formata o resumo', () => {
    expect(formatAccountStakes(splitStake(80, contas))).toBe('Conta 1 R$ 40,00 · Conta 2 R$ 40,00');
  });
});

describe('allocateStake', () => {
  it('cabe numa conta: uma parte só', () => {
    expect(allocateStake(70, contas, 10000)).toEqual([{ accountId: 1, name: 'Conta 1', stake: 70 }]);
    expect(allocateStake(70, contas, null)).toEqual([{ accountId: 1, name: 'Conta 1', stake: 70 }]);
    expect(allocateStake(50, contas, 50)).toHaveLength(1);
  });

  it('passou do limite: enche a primeira e o resto vai na segunda', () => {
    expect(allocateStake(70, contas, 50)).toEqual([
      { accountId: 1, name: 'Conta 1', stake: 50 },
      { accountId: 2, name: 'Conta 2', stake: 20 },
    ]);
  });

  it('só usa as contas que precisa', () => {
    const tres = [...contas, { id: 3, name: 'Conta 3' }];
    expect(allocateStake(70, tres, 50).map((p) => p.stake)).toEqual([50, 20]);
    expect(allocateStake(120.5, tres, 50).map((p) => p.stake)).toEqual([50, 50, 20.5]);
  });

  it('acima do limite somado, o excesso fica na última', () => {
    expect(allocateStake(130, contas, 50).map((p) => p.stake)).toEqual([50, 80]);
  });

  it('accountsNeeded', () => {
    expect(accountsNeeded(70, 50, 2)).toBe(2);
    expect(accountsNeeded(70, 10000, 2)).toBe(1);
    expect(accountsNeeded(70, 50, 1)).toBe(1);
    expect(accountsNeeded(150, 50, 2)).toBe(2);
  });
});
