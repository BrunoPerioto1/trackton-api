import {
  PINNACLE_ERROR,
  type BetToCheck,
  type BetValue,
  type ValueFailure,
} from './bet-value';
import { evaluateValue, kellyStake, type Value } from './odds-math';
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
    'Ainda não calculo essa combinação. No mesmo jogo dá para juntar vencedor, dupla chance, gols (linha ,5), ambas marcam e total de escanteios, no futebol e no jogo inteiro.',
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

/** Kelly com a justa na ponta alta do erro: erro da referência não vira aposta. */
const cautiousKelly = (odd: number, value: Value, margin: number) =>
  evaluateValue(odd, 1 / (value.fairOdd * (1 + margin)))?.kelly ?? 0;

export function valueMessage(
  bet: BetToCheck,
  result: BetValue,
  bankroll: number | null,
): string {
  const read = `🆚 ${bet.game}\n📌 ${bet.market}\n🏷 ${br(bet.odd)}`;
  if (!result.ok) return `🤷 Sem cálculo\n\n${read}\n\n${failureText(result)}`;

  const { matches, canPush, quotes, margin, estimated } = result;
  const value = {
    ...result.value,
    kelly: cautiousKelly(bet.odd, result.value, margin),
  };
  // Na estimada o erro vale para os dois lados: perto da justa não há veredito.
  const floor = estimated ? -margin : 0;
  const ev = `EV ${value.ev < 0 ? '-' : '+'}${br(Math.abs(value.ev) * 100, 1)}%`;
  const lines = [
    value.ev <= floor
      ? `❌ Não vale · ${ev}`
      : value.ev < margin
        ? `🟡 ${estimated ? 'Inconclusivo' : 'No limite'} · ${ev}`
        : `✅ Vale · ${ev}`,
    '',
    ...matches.map((m) => `🆚 ${m.home} x ${m.away} · ${when(m.starts)}`),
    `📌 ${bet.market}`,
    estimated
      ? `🏷 ${br(bet.odd)} · justa entre ${br(value.fairOdd * (1 - margin))} e ${br(value.fairOdd * (1 + margin))}`
      : `🏷 ${br(bet.odd)} · justa ${br(value.fairOdd, 3)}`,
  ];
  if (value.kelly > 0) {
    const percent = `${br(value.kelly * 100)}% da banca (Kelly ¼)`;
    lines.push(
      bankroll
        ? `🎯 R$ ${br(kellyStake(value.kelly, bankroll))} · ${percent}`
        : `🎯 ${percent}. Defina a banca: /stake VALOR`,
    );
  }
  const error = `${br(margin * 100, 1).replace(',0', '')}%`;
  if (value.kelly > 0)
    lines.push('', `ℹ️ A stake já desconta ${error} de erro da odd justa.`);
  else if (value.ev > 0)
    lines.push(
      '',
      `ℹ️ Sem stake: a vantagem não cobre os ${error} de erro da odd justa.`,
    );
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
  else if (estimated)
    lines.push(
      '',
      'ℹ️ A Pinnacle não vende essa combinação pronta: a justa foi estimada com o preço dela para cada seleção.',
    );
  else if (margin > PINNACLE_ERROR)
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
