import { compare, handicap, unknown, validScore } from './market-evaluators';
import { normalize, teamPick } from './market-parser';
import { LIMITE_DO_CANAL } from './market-conditions';
import { LINHA, NUM, num, operador } from './linhas';
import { evaluateFutebolAmericano, pernaFutebolAmericano } from './futebol-americano';
import { evaluateIndividual, pernaIndividual } from './tenis-esports-lutas';
import { Condition, Evaluation, EvaluationContext, FinalScore, ParseResult, Scope, Teams } from './settlement.types';

// Esportes com parser e avaliador próprios. Futebol americano está em
// futebol-americano.ts; tênis, e-sports e lutas em tenis-esports-lutas.ts.
//
// Hóquei no gelo, handebol e vôlei. Regras decididas em 2026-12-12:
// - hóquei e handebol: total de gols do jogo ou do time. Sem marca, vale o
//   tempo regulamentar (60 min), que é o padrão das casas nesses esportes;
//   "(c/ prorrog.)" usa o placar do jogo inteiro gravado pelo coletor
//   (scoreScope FULL_GAME). No hóquei o coletor já soma +1 ao vencedor dos
//   pênaltis, como as casas fazem; no handebol decisão por 7 metros fica pra
//   conferência, porque a regra da casa varia.
// - vôlei: o placar é de sets vencidos. Handicap de sets, vencedor e total de
//   sets, número exato de sets, placar em sets e "haverá o Nº set". Pontos e
//   sets parciais não são lidos.
// - período/tempo/set parcial não é lido: o parser recusa e a aposta fica na mão.
export type OutroEsporte = 'hockey' | 'handball' | 'volleyball' | 'american football' | 'tennis' | 'esports' | 'mma';
const NOMES: Record<string, OutroEsporte> = {
  hockey: 'hockey', 'ice hockey': 'hockey', hoquei: 'hockey', 'hoquei no gelo': 'hockey', 'hoquei sobre o gelo': 'hockey', nhl: 'hockey',
  handball: 'handball', handebol: 'handball', andebol: 'handball',
  volleyball: 'volleyball', volei: 'volleyball', voleibol: 'volleyball',
  'american football': 'american football', 'futebol americano': 'american football', nfl: 'american football',
  tennis: 'tennis', tenis: 'tennis',
  'e-sports': 'esports', esports: 'esports', 'counter-strike': 'esports', 'counter strike': 'esports', cs2: 'esports', 'dota 2': 'esports',
  'league of legends': 'esports', lol: 'esports', valorant: 'esports',
  'mixed martial arts': 'mma', mma: 'mma', ufc: 'mma', boxe: 'mma', boxing: 'mma',
};
export const outroEsporte = (sport: string | null | undefined): OutroEsporte | null => NOMES[normalize(sport ?? '')] ?? null;

const fail = (reason: 'MERCADO_NAO_RECONHECIDO' | 'MERCADO_TRUNCADO', detail: string): ParseResult => ({ ok: false, reason, detail });
const PRORROGACAO = /\s*\((?:c\/ prorrog\.?|com prorrogacao|incl\.? prorrogacao|incluindo prorrogacao(?: e disputa de penaltis)?|inclui prorrogacao)\)|\s+incluindo prorrogacao\b/;
const ROTULO_GOLS = /^(?:total de gols|gols totais|total|gols)(?: do jogo| da partida| do time| da equipe)?$/;

function gols(text: string, teams: Teams): Condition | null {
  const comProrrogacao = PRORROGACAO.test(text);
  const partes = text.replace(PRORROGACAO, '').replace(/\s*\(mais\/menos\)/, '').replace(/\s+/g, ' ').trim().split(/\s+[-–—]\s+/);
  if (partes.length !== 2) return null;
  let [selection, label] = partes;
  // "Total de gols - Menos de 5,5" e "Sharks total de gols - Mais de 2,5": ordem invertida.
  const invertido = /^(?:(.+?)\s+)?((?:total de gols|gols totais|total)(?: do jogo| da partida| do time| da equipe)?)$/.exec(selection);
  if (invertido && LINHA.test(label) && !LINHA.exec(label)![1]) [selection, label] = [`${invertido[1] ? `${invertido[1]} ` : ''}${label}`, invertido[2]];
  if (!ROTULO_GOLS.test(label)) return null;
  const m = LINHA.exec(selection);
  if (!m) return null;
  const line = num(m[3]);
  if (!Number.isFinite(line) || line > 200 || (line * 2) % 1 !== 0) return null;
  const scope: Scope = comProrrogacao ? 'FULL_GAME' : 'REGULATION';
  const base = { scope, operator: operador(m[2]), line };
  if (!m[1]) return /do time|da equipe/.test(label) ? null : { normalizedMarket: 'GOLS_TOTAL', ...base };
  const side = teamPick(m[1], teams);
  return side ? { normalizedMarket: 'GOLS_TIME', ...base, side } : null;
}

function volei(text: string, teams: Teams): Condition | null {
  const partes = text.split(/\s+[-–—]\s+/);
  if (partes.length !== 2) return null;
  const [selection, label] = partes;
  if (/^handicap(?: de sets)?$/.test(label)) {
    // "Zhetysu (F) (-1,5)": sem sinal não dá pra saber o lado da linha.
    const m = new RegExp(`^(.+?)\\s*\\(?([+-])${NUM}\\)?$`).exec(selection);
    if (!m) return null;
    const side = teamPick(m[1], teams), line = num(m[3]) * (m[2] === '-' ? -1 : 1);
    if (!side || Math.abs(line) > 3 || (line * 2) % 1 !== 0) return null;
    return { normalizedMarket: 'SETS_HANDICAP', scope: 'FULL_GAME', side, line };
  }
  if (/^(?:vencedor|vencedor da partida|vencedor do jogo|vencedor do encontro|moneyline|resultado final|para ganhar)(?: \(sem empate\))?$/.test(label)) {
    const side = teamPick(selection, teams);
    return side ? { normalizedMarket: 'SETS_VENCEDOR', scope: 'FULL_GAME', side } : null;
  }
  if (/^(?:total de sets|sets totais|numero de sets|numero total de sets)(?: do jogo| da partida)?$/.test(label)) {
    const m = LINHA.exec(selection);
    if (!m || m[1]) return null;
    const line = num(m[3]);
    return line <= 5 && (line * 2) % 1 === 0 ? { normalizedMarket: 'SETS_TOTAL', scope: 'FULL_GAME', operator: operador(m[2]), line } : null;
  }
  // "Exatamente 3 sets - Total exato de sets", "3 - Sets exatos".
  if (/^(?:total exato de sets|sets exatos|numero exato de sets)$/.test(label)) {
    const m = /^(?:exatamente )?([2-5])(?: sets)?$/.exec(selection);
    return m ? { normalizedMarket: 'SETS_EXATOS', scope: 'FULL_GAME', line: Number(m[1]) } : null;
  }
  // "Haverá o 5º set: Não - Haverá o set": o Nº set só acontece se o jogo passa de N-1.
  if (/^(?:havera o set|jogo_tem_set)$/.test(label)) {
    const m = /^havera o ([3-5])o set: (sim|nao)$/.exec(selection);
    return m ? { normalizedMarket: 'SETS_TOTAL', scope: 'FULL_GAME', operator: m[2] === 'sim' ? 'OVER' : 'UNDER', line: Number(m[1]) - 0.5 } : null;
  }
  // "Minas (F) 0 x 3 Sesc RJ Flamengo (F) - Placar em sets": os dois times têm que bater.
  if (/^(?:placar|resultado) (?:em|de|por) sets$/.test(label)) {
    const m = /^(.+?)\s+([0-3])\s*x\s*([0-3])\s+(.+)$/.exec(selection);
    const a = m && teamPick(m[1], teams), b = m && teamPick(m[4], teams);
    if (!m || !a || !b || a === b) return null;
    const [x, y] = [Number(m[2]), Number(m[3])];
    return { normalizedMarket: 'PLACAR_SETS', scope: 'FULL_GAME', home: a === 'HOME' ? x : y, away: a === 'HOME' ? y : x };
  }
  return null;
}

export const pernaOutroEsporte = (text: string, teams: Teams, esporte: OutroEsporte) =>
  esporte === 'volleyball' ? volei(text, teams)
    : esporte === 'american football' ? pernaFutebolAmericano(text, teams)
    : esporte === 'tennis' || esporte === 'esports' || esporte === 'mma' ? pernaIndividual(text, teams, esporte)
    : gols(text, teams);

export function parseOutroEsporte(market: string, teams: Teams, esporte: OutroEsporte): ParseResult {
  if ([...(market ?? '')].length === LIMITE_DO_CANAL) return fail('MERCADO_TRUNCADO', `texto no limite de ${LIMITE_DO_CANAL} caracteres do canal; pode faltar perna`);
  const text = normalize(market ?? '');
  if (!text) return fail('MERCADO_NAO_RECONHECIDO', 'mercado vazio');
  const conditions = text.split(/\s+\/\s+/).map(p => pernaOutroEsporte(p, teams, esporte));
  return conditions.every((c): c is Condition => !!c)
    ? { ok: true, conditions }
    : fail('MERCADO_NAO_RECONHECIDO', `mercado de ${ESPORTE_PT[esporte]} não reconhecido: "${market}"`);
}

const ESPORTE_PT: Record<OutroEsporte, string> = { hockey: 'hóquei', handball: 'handebol', volleyball: 'vôlei', 'american football': 'futebol americano', tennis: 'tênis', esports: 'e-sports', mma: 'lutas' };
// Vôlei: alguém fechou em 3 sets (ou 2, nos torneios de melhor de 3) e o outro não.
const setsOk = (s: FinalScore) => Math.max(s.home, s.away) <= 3 && Math.max(s.home, s.away) >= 2 && s.home !== s.away;

export function evaluateOutroEsporte(c: Condition, ctx: EvaluationContext): Evaluation {
  const esporte = outroEsporte(ctx.sport);
  if (!esporte) return unknown('esporte não identificado', 'ESPORTE_FORA_ESCOPO');
  if (esporte === 'american football') return evaluateFutebolAmericano(c, ctx);
  if (esporte === 'tennis' || esporte === 'esports' || esporte === 'mma') return evaluateIndividual(c, ctx, esporte);
  const { home, away } = ctx.teams;
  const regulamentar = c.scope === 'REGULATION';
  const s = regulamentar ? ctx.regulation : ctx.scoreScope === 'FULL_GAME' ? ctx.score : null;
  if (!validScore(s)) return unknown(`placar de ${ESPORTE_PT[esporte]} indisponível${regulamentar ? ' no tempo regulamentar' : ''}`);
  if (esporte === 'volleyball') {
    if (!setsOk(s)) return unknown(`placar de sets impossível: ${s.home}x${s.away}`);
    const text = `${home} ${s.home} x ${s.away} ${away} em sets`;
    switch (c.normalizedMarket) {
      case 'SETS_HANDICAP': return handicap(c.side === 'HOME' ? s.home - s.away : s.away - s.home, c.line!, text);
      case 'SETS_VENCEDOR': return { outcome: (s.home > s.away ? 'HOME' : 'AWAY') === c.side ? 'WON' : 'LOST', text };
      case 'SETS_TOTAL': return compare(s.home + s.away, c, `${s.home + s.away} sets: ${text}`);
      case 'SETS_EXATOS': return { outcome: s.home + s.away === c.line ? 'WON' : 'LOST', text: `${s.home + s.away} sets: ${text}` };
      case 'PLACAR_SETS': return { outcome: s.home === c.home && s.away === c.away ? 'WON' : 'LOST', text };
      default: return unknown('avaliador ausente', 'MERCADO_NAO_RECONHECIDO');
    }
  }
  if (!regulamentar && esporte === 'handball' && ctx.shootout) return unknown('decidido nos 7 metros; confira a regra da casa pro "com prorrogação"', 'REGRA_NAO_SUPORTADA');
  const onde = regulamentar ? ' no tempo regulamentar' : ctx.shootout ? ' com prorrogação e pênaltis' : ctx.overtime ? ' com prorrogação' : '';
  const text = `${home} ${s.home} x ${s.away} ${away}${onde}`;
  switch (c.normalizedMarket) {
    case 'GOLS_TOTAL': return compare(s.home + s.away, c, `${s.home + s.away} gols: ${text}`);
    case 'GOLS_TIME': {
      const v = c.side === 'HOME' ? s.home : s.away;
      return compare(v, c, `${c.side === 'HOME' ? home : away} fez ${v}: ${text}`);
    }
    default: return unknown('avaliador ausente', 'MERCADO_NAO_RECONHECIDO');
  }
}
