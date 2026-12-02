import { ALERT_MAX, betSummaryAlert } from './bet-summary-alert.util';

const base = {
  stake: '41.73',
  odd: '10',
  market: 'Grêmio + Botafogo - Quem será rebaixado?',
  betTime: new Date('2026-12-02T22:22:00Z'),
  houseName: '99play',
};

describe('betSummaryAlert', () => {
  it('monta o resumo do pop-up', () => {
    expect(betSummaryAlert(base)).toBe(
      '✅ Aposta salva\n\n🕐 19:22 · 💰 R$ 41,73\n📈 Odd 10.000\n🏆 Grêmio + Botafogo - Quem será rebaixado?\n🏢 99play',
    );
  });

  it('corta mercado longo pra caber no limite do Telegram', () => {
    const txt = betSummaryAlert({ ...base, market: 'x'.repeat(500) });
    expect(txt.length).toBeLessThanOrEqual(ALERT_MAX);
    expect(txt).toContain('…\n🏢 99play');
  });
});
