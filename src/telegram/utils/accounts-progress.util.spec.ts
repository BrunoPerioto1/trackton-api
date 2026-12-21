import { completeAccounts, onlyAccount } from '../../house/house-accounts.util';
import { accountToast, PARTIAL_RE, plannedCard } from './accounts-progress.util';
import { accountsInText, accountsLine } from './tip-keyboard.util';
import { applyTipEdit, recalcRecommendation } from './tip-edit.util';
import { withPrefix, withoutPrefix } from './tip-text.util';

const parts = [
  { accountId: 11, name: 'Conta 1', stake: 50 },
  { accountId: 12, name: 'Conta 2', stake: 20 },
];

describe('planilhar conta por conta', () => {
  it('a primeira conta deixa a outra pendente', () => {
    expect(onlyAccount(parts, 11)).toEqual([parts[0], { ...parts[1], pending: true }]);
  });

  it('a segunda soma na aposta e não sobra pendência', () => {
    const bet = { stake: 50, odd: 1.85, parts: onlyAccount(parts, 11) };
    expect(completeAccounts(bet, [{ accountId: 12 }])).toEqual({ stake: 70, odd: 1.85, parts });
  });

  it('clique repetido na mesma conta não soma de novo', () => {
    expect(completeAccounts({ stake: 50, odd: 1.85, parts: onlyAccount(parts, 11) }, [{ accountId: 11 }])).toBeNull();
  });

  it('odd diferente na segunda conta vira média pesada pela stake', () => {
    const bet = { stake: 50, odd: 2, parts: onlyAccount(parts, 11) };
    const r = completeAccounts(bet, [{ accountId: 12, stake: 50 }], 1.8)!;
    expect(r.odd).toBe(1.9);
    expect(r.stake * r.odd).toBeCloseTo(50 * 2 + 50 * 1.8);
  });
});

describe('card da tip planilhada em parte', () => {
  const card = plannedCard(7, { betId: 9, parts: onlyAccount(parts, 11) });

  it('mostra a feita, a pendente e só o botão da que falta', () => {
    expect(card.prefix).toBe(
      '🟡 PLANILHADO em 1 de 2 contas\n✅ Conta 1 — R$ 50,00\n⏳ Conta 2 — R$ 20,00 (pendente)\n\n',
    );
    expect(card.keyboard.inline_keyboard).toEqual([
      [{ text: '⏳ Planilhar Conta 2 · R$ 20,00', callback_data: 'conta:7:0:12' }],
      [
        { text: '❌ Não peguei na Conta 2', callback_data: 'conta_fim:7' },
        { text: '👁 Ver resposta', callback_data: 'ver_aposta:9' },
      ],
    ]);
  });

  it('o topo sai inteiro e devolve a tip', () => {
    const body = { text: '🏠 Bet365\n\n🎯 Apostar R$ 70,00', entities: [{ type: 'bold', offset: 3, length: 6 }] };
    expect(withoutPrefix(withPrefix(body, card.prefix), PARTIAL_RE)).toEqual(body);
  });

  it('com todas feitas vira o planilhado de sempre', () => {
    expect(plannedCard(7, { betId: 9, parts }).prefix).toBe('✅ PLANILHADO · 2 contas\n\n');
    expect(plannedCard(7, {}).prefix).toBe('✅ PLANILHADO\n\n');
  });

  it('o aviso diz o que falta', () => {
    expect(accountToast('Conta 1', 50, onlyAccount(parts, 11))).toBe('✅ Conta 1 planilhada · R$ 50,00. Falta: Conta 2');
    expect(accountToast('Conta 2', 20, parts)).toContain('Nenhuma conta pendente');
  });
});

describe('linha 👥', () => {
  it('lê nome e valor, inclusive sem nome (cópia antiga) e com milhar', () => {
    const nomes = [{ name: 'João + Maria', stake: 1250.5 }, { name: 'Conta 2', stake: 20 }];
    expect(accountsInText(`x\n${accountsLine(nomes)}\ny`)).toEqual(nomes);
    expect(accountsInText('👥 2 contas · R$ 50,00 + R$ 20,00')).toEqual([
      { name: null, stake: 50 },
      { name: null, stake: 20 },
    ]);
    expect(accountsInText('🏠 Bet365')).toEqual([]);
  });

  const card = `🛑 3,5%\n🏠 Bet365\n🏷 1,85\n🚦 R$ 50,00\n${accountsLine(parts)}\n\n🎯 Apostar R$ 70,00\n💰 Lucro R$ 59,50`;

  it('editar a odd mantém a divisão e o total', () => {
    const out = recalcRecommendation(applyTipEdit(card, { odd: 2 }), null);
    expect(out).toContain('🎯 Apostar R$ 70,00');
    expect(accountsInText(out)).toEqual([{ name: 'Conta 1', stake: 50 }, { name: 'Conta 2', stake: 20 }]);
  });

  it('editar o limite refaz a divisão, e some quando cabe numa conta', () => {
    expect(accountsInText(recalcRecommendation(applyTipEdit(card, { limit: 40 }), 2000))).toEqual([
      { name: 'Conta 1', stake: 40 },
      { name: 'Conta 2', stake: 30 },
    ]);
    expect(recalcRecommendation(applyTipEdit(card, { limit: 500 }), 2000)).not.toContain('👥');
  });

  it('trocar a casa tira as contas da casa antiga', () => {
    expect(applyTipEdit(card, { house: 'Stake' })).not.toContain('👥');
  });
});
