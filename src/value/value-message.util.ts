import type { BetToCheck, BetValue, ValueFailure } from './bet-value';
import { kellyStake } from './odds-math';
import type { SharpOddsFailure } from './pinnodds.client';

// Acima disso quase sempre é print lido errado ou odd que a casa vai corrigir.
const SUSPICIOUS_EV = 0.15;

const br = (value: number, digits = 2) =>
  value.toFixed(digits).replace('.', ',');

const WHY: Record<ValueFailure, string> = {
  ESPORTE:
    'Esse esporte ainda não entra no cálculo. Por enquanto: futebol, basquete, futebol americano, hóquei, handebol e vôlei.',
  JOGO: 'Não achei esse jogo na Pinnacle. Ele pode já ter começado ou não estar lá.',
  MERCADO: 'Não entendi o mercado desse print.',
  COMBINADA:
    'A Pinnacle não tem essa combinação pronta, e multiplicar daria errado: no mesmo jogo, uma seleção depende da outra.',
  SEM_PRECO:
    'A Pinnacle não tem esse mercado nessa linha exata, então não dá para comparar.',
};

const SOURCE_WHY: Record<SharpOddsFailure, string> = {
  SEM_CHAVE: 'Falta a chave do PinnOdds no servidor.',
  CHAVE_RECUSADA: 'O PinnOdds recusou a chave.',
  SEM_COTA: 'Acabou a cota de consultas do PinnOdds. Tente mais tarde.',
  ODDS_PARADAS: 'As odds da Pinnacle estão paradas agora. Tente daqui a pouco.',
  INDISPONIVEL: 'Não consegui buscar as odds da Pinnacle agora.',
};

export const sourceFailureText = (reason: SharpOddsFailure) =>
  SOURCE_WHY[reason];

/** Por que não deu para calcular, com o jogo ou a linha que faltou. */
export function failureText(failure: Extract<BetValue, { ok: false }>): string {
  const { otherLine: line, market } = failure;
  if (market)
    return (
      'Não dá para calcular a justa: nesse mercado as casas só dão um lado. ' +
      `Referência: as outras pagam ${br(market.median)} (mediana de ${market.quotes} preços), já com a margem delas. ` +
      `A justa é maior que isso, então ${br(market.median)} ou menos não vale.`
    );
  return [
    WHY[failure.reason],
    failure.game && `O que faltou: ${failure.game}.`,
    line &&
      `Para esse jogador ela só tem a linha ${br(line.points, 1)}: mais ${br(line.over)} · menos ${br(line.under)}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

const when = (starts: string) =>
  new Date(starts).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

export function valueMessage(
  bet: BetToCheck,
  result: BetValue,
  bankroll: number | null,
): string {
  const read = `🆚 ${bet.game}\n📌 ${bet.market}\n🏷 ${br(bet.odd)}`;
  if (!result.ok) return `🤷 Sem cálculo\n\n${read}\n\n${failureText(result)}`;

  const { matches, value, canPush, quotes, margin = 0 } = result;
  const ev = `EV ${value.ev < 0 ? '-' : '+'}${br(Math.abs(value.ev) * 100, 1)}%`;
  const lines = [
    value.ev <= 0
      ? `❌ Não vale · ${ev}`
      : value.ev < margin
        ? `🟡 No limite · ${ev}`
        : `✅ Vale · ${ev}`,
    '',
    ...matches.map((m) => `🆚 ${m.home} x ${m.away} · ${when(m.starts)}`),
    `📌 ${bet.market}`,
    `🏷 ${br(bet.odd)} · justa ${br(value.fairOdd, 3)}`,
  ];
  if (value.ev > 0) {
    const percent = `${br(value.kelly * 100)}% da banca (Kelly ¼)`;
    lines.push(
      bankroll
        ? `🎯 R$ ${br(kellyStake(value.kelly, bankroll))} · ${percent}`
        : `🎯 ${percent}. Defina a banca: /stake VALOR`,
    );
  }
  if (value.ev >= SUSPICIOUS_EV)
    lines.push(
      '',
      '⚠️ EV alto demais costuma ser print lido errado ou odd desatualizada. Confira jogo, linha e odd.',
    );
  if (quotes)
    lines.push(
      '',
      `ℹ️ A Pinnacle não tem essa linha: a justa saiu de ${quotes} preços de outras casas e pode errar uns 4%.`,
    );
  else if (margin)
    lines.push(
      '',
      `ℹ️ Placar exato tem muitas opções: a justa pode errar uns ${br(margin * 100, 0)}%.`,
    );
  if (canPush)
    lines.push(
      '',
      'ℹ️ Essa linha pode devolver a aposta: o EV real é um pouco menor.',
    );
  return lines.join('\n');
}
