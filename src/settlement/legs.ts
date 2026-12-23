import { ESCOPO_PT, validCount, validScore } from './market-evaluators';
import { Condition, Evaluation, EvaluationContext, FinalScore, Side } from './settlement.types';

// O que a Conferência desenha de cada seleção. Só descreve o que o avaliador já
// decidiu: nada aqui muda resultado, e sem dado certo o desenho é null.
export type LegVisual =
  // "Saíram 5 cartões, linha 3,5". `reds`: vermelhos dentro de value (cada um vale 2).
  | { kind: 'count'; unit: string; sport: string | null; value: number; line: number; operator: 'OVER' | 'UNDER' | 'AT_LEAST'; who: string | null; scope: string; reds?: number }
  | { kind: 'score'; unit: string; sport: string | null; home: string; away: string; homeScore: number; awayScore: number; scope: string; handicap?: { side: Side; line: number } }
  | { kind: 'periods'; home: string; away: string; rows: { label: string; homeScore: number; awayScore: number }[] }
  | { kind: 'double'; who: string; values: { unit: string; value: number }[] }
  | { kind: 'winner'; who: string };

export interface SettlementLeg {
  outcome: Evaluation['outcome'];
  // Nome curto da seleção ("Mais de 3,5 cartões"); null quando não há um seguro.
  title: string | null;
  text: string;
  // Só em múltipla de jogos diferentes.
  game: string | null;
  visual: LegVisual | null;
}

const UNIDADE_PT: Record<string, string> = {
  goals: 'gols', cards: 'cartões', yellowCards: 'cartões amarelos', corners: 'escanteios', shots: 'chutes', shotsOnTarget: 'chutes a gol',
  fouls: 'faltas', foulsSuffered: 'faltas sofridas', offsides: 'impedimentos', saves: 'defesas', tackles: 'desarmes', goalsAssists: 'gols + assistências',
  points: 'pontos', rebounds: 'rebotes', assists: 'assistências', threes: 'cestas de 3', steals: 'roubos de bola', blocks: 'tocos',
  sets: 'sets', games: 'games', maps: 'mapas', rounds: 'rounds',
  receptions: 'recepções', receivingYards: 'jardas recebidas', longestReception: 'jardas na maior recepção',
  rushingAttempts: 'tentativas de corrida', rushingYards: 'jardas corridas', longestRush: 'jardas na maior corrida',
  passingAttempts: 'tentativas de passe', passingCompletions: 'passes completos', passingYards: 'jardas passadas', longestPass: 'jardas no maior passe',
  passingTouchdowns: 'touchdowns de passe', touchdowns: 'touchdowns', fieldGoals: 'field goals',
};
const unidadePt = (unit: string) => unit.split('+').map((u) => UNIDADE_PT[u] ?? u).join(' + ');
const numero = (n: number) => String(n).replace('.', ',');

function unidade(c: Condition, sport: string | null): string {
  if (c.metric) return c.metric === 'cardPoints' ? 'cards' : sport === 'american football' && c.metric === 'tackles' ? 'tackles + assistências' : c.metric;
  if (/^(?:BB|AF)_/.test(c.normalizedMarket)) return 'points';
  if (/^PONTOS_/.test(c.normalizedMarket)) return sport === 'tennis' ? 'games' : 'rounds';
  if (sport === 'volleyball' || sport === 'tennis') return 'sets';
  if (sport === 'esports') return 'maps';
  if (c.normalizedMarket.endsWith('ESCANTEIOS')) return 'corners';
  if (c.normalizedMarket.endsWith('CARTOES')) return 'cards';
  return 'goals';
}

function escopo(c: Condition, sport: string | null): string {
  if (c.part) return ` no ${c.part}º ${sport === 'tennis' ? 'set' : sport === 'esports' ? 'mapa' : 'quarto'}`;
  return ESCOPO_PT[c.scope];
}

// Mesmo placar que o avaliador usou; só é chamado depois de ele ter decidido.
function placar(c: Condition, ctx: EvaluationContext): FinalScore | null {
  if (c.metric) {
    const linhas = ctx.teamStats?.filter((s) => s.scope === c.scope && s.metric === c.metric) ?? [];
    return linhas.length === 1 ? linhas[0] : null;
  }
  if (/^PONTOS_/.test(c.normalizedMarket)) {
    const partes = ctx.sport === 'tennis' ? ctx.parts : ctx.rounds;
    if (!partes?.length) return null;
    return c.part ? (partes[c.part - 1] ?? null) : partes.reduce((a, b) => ({ home: a.home + b.home, away: a.away + b.away }));
  }
  if (c.part) return ctx.parts?.[c.part - 1] ?? null;
  if (c.scope === 'FIRST_HALF' || c.scope === 'SECOND_HALF') return ctx.periods?.[c.scope] ?? null;
  if (c.scope === 'REGULATION' && ctx.scoreScope !== 'REGULATION') return ctx.regulation ?? null;
  return ctx.score;
}

// cardPoints conta vermelho como 2; com os amarelos no dado, a diferença são os vermelhos.
function vermelhos(c: Condition, ctx: EvaluationContext, value: number): number | undefined {
  if (c.metric !== 'cardPoints') return undefined;
  const linhas = ctx.teamStats?.filter((s) => s.scope === c.scope && s.metric === 'yellowCards') ?? [];
  if (linhas.length !== 1) return undefined;
  const { home, away } = linhas[0];
  const amarelos = c.side === 'HOME' ? home : c.side === 'AWAY' ? away : home + away;
  const resto = value - amarelos;
  return validCount(amarelos) && resto > 0 && resto % 2 === 0 ? resto / 2 : undefined;
}

const DE_PLACAR = /RESULTADO|VENCEDOR|1X2|HANDICAP|DUPLA_CHANCE|AMBAS_MARCAM|CLEAN_SHEET|VENCER_SEM_SOFRER|EQUIPE_MAIS|PLACAR_SETS|AMBOS_GANHAM_SET|PLACAR_IMPAR/;
const DE_TEMPOS = new Set(['INTERVALO_FINAL', 'VENCER_AMBOS_TEMPOS', 'VENCER_UM_DOS_TEMPOS', 'AMBOS_TEMPOS_COM_GOL', 'TIME_MARCA_EM_AMBOS_TEMPOS']);

function desenho(c: Condition, o: Evaluation, ctx: EvaluationContext): LegVisual | null {
  if (o.outcome === 'UNKNOWN') return null;
  const { home, away } = ctx.teams, sport = ctx.sport, m = c.normalizedMarket;
  const time = (s: Side) => (s === 'HOME' ? home : away);
  if (o.values?.length) return { kind: 'double', who: o.text.split(': ')[0], values: o.values };
  if (o.value !== undefined && c.line !== undefined && c.operator) {
    const reds = vermelhos(c, ctx, o.value);
    return {
      kind: 'count', unit: unidade(c, sport), sport, value: o.value, line: c.line, operator: c.operator,
      who: c.participant ? o.text.split(': ')[0] : c.side ? time(c.side) : null, scope: escopo(c, sport),
      ...(reds ? { reds } : {}),
    };
  }
  if (m === 'CLASSIFICA') return ctx.qualified ? { kind: 'winner', who: time(ctx.qualified) } : null;
  if (DE_TEMPOS.has(m)) {
    const p = ctx.periods?.FIRST_HALF, s = ctx.periods?.SECOND_HALF;
    if (!validScore(p) || !(m === 'INTERVALO_FINAL' ? validScore(ctx.score) : validScore(s))) return null;
    const segundo = m === 'INTERVALO_FINAL' ? { label: 'Final', placar: ctx.score! } : { label: '2º tempo', placar: s! };
    return {
      kind: 'periods', home, away,
      rows: [{ label: '1º tempo', homeScore: p.home, awayScore: p.away }, { label: segundo.label, homeScore: segundo.placar.home, awayScore: segundo.placar.away }],
    };
  }
  if (m !== 'SETS_EXATOS' && !DE_PLACAR.test(m)) return null;
  const s = placar(c, ctx);
  if (!validScore(s)) return null;
  if (sport === 'mma' || m === 'PARTE_VENCEDOR') return s.home === s.away ? null : { kind: 'winner', who: time(s.home > s.away ? 'HOME' : 'AWAY') };
  return {
    kind: 'score', unit: unidade(c, sport), sport, home, away, homeScore: s.home, awayScore: s.away, scope: escopo(c, sport),
    ...(m.includes('HANDICAP') && c.side && c.line !== undefined ? { handicap: { side: c.side, line: c.line } } : {}),
  };
}

function titulo(c: Condition, visual: LegVisual | null, ctx: EvaluationContext): string | null {
  const m = c.normalizedMarket, onde = escopo(c, ctx.sport);
  const nome = (p: string) => (p === 'HOME' ? ctx.teams.home : p === 'AWAY' ? ctx.teams.away : 'Empate');
  if (visual?.kind === 'count') {
    const { operator, line, unit, who } = visual;
    const conta = operator === 'AT_LEAST' ? `${line}+` : `${operator === 'UNDER' ? 'menos' : 'mais'} de ${numero(line)}`;
    const frase = `${who ? `${who} ` : ''}${conta} ${unidadePt(unit)}${onde}`;
    return frase[0].toUpperCase() + frase.slice(1);
  }
  if (m === 'AMBAS_MARCAM') return `Ambas marcam: ${c.expected ? 'sim' : 'não'}${onde}`;
  if (m === 'DUPLA_CHANCE' && c.picks) return c.picks.map(nome).join(' ou ') + onde;
  if (m === 'CLASSIFICA' && c.side) return `${nome(c.side)} se classifica`;
  if (m === 'INTERVALO_FINAL' && c.picks) return `Intervalo/final: ${c.picks.map(nome).join(' / ')}`;
  const nao = c.expected === false ? ': não' : '';
  if (m === 'AMBOS_TEMPOS_COM_GOL') return `Gol nos dois tempos${nao}`;
  const feito = { VENCER_UM_DOS_TEMPOS: 'vence um dos tempos', VENCER_AMBOS_TEMPOS: 'vence os dois tempos', TIME_MARCA_EM_AMBOS_TEMPOS: 'marca nos dois tempos', VENCER_SEM_SOFRER: 'vence sem sofrer gol', CLEAN_SHEET: 'não sofre gol' }[m];
  if (feito && c.side) return `${nome(c.side)} ${feito}${nao}`;
  if (m === 'BB_DUPLO_DUPLO' && visual?.kind === 'double') return `${visual.who} duplo-duplo`;
  if ((m === 'RESULTADO_CORRETO' || m === 'PLACAR_SETS') && c.home !== undefined) return `Placar ${c.home} x ${c.away}${onde}`;
  if (m.startsWith('EQUIPE_MAIS_') && c.pick) return `${nome(c.pick)} com mais ${unidadePt(unidade(c, ctx.sport))}${onde}`;
  if (m.includes('HANDICAP') && c.side && c.line !== undefined && !m.includes('EUROPEU')) {
    const u = unidade(c, ctx.sport);
    return `${nome(c.side)} ${c.line === 0 ? 'empate anula' : `(${c.line > 0 ? '+' : ''}${numero(c.line)})`}${u === 'goals' || u === 'points' ? '' : ` ${unidadePt(u)}`}${onde}`;
  }
  if (/^(?:RESULTADO_FINAL|RESULTADO_1T|BB_VENCEDOR|BB_RESULTADO_1X2|AF_VENCEDOR|AF_1X2|SETS_VENCEDOR|VENCEDOR|PARTE_VENCEDOR)$/.test(m)) {
    const p = c.pick ?? c.side;
    return p ? `${p === 'DRAW' ? 'Empate' : `${nome(p)} vence`}${onde}` : null;
  }
  return null;
}

export function montaPernas(conditions: readonly Condition[], outcomes: readonly Evaluation[], ctx: EvaluationContext): SettlementLeg[] {
  return conditions.map((c, i) => {
    const o = outcomes[i], visual = desenho(c, o, ctx);
    return { outcome: o.outcome, title: titulo(c, visual, ctx), text: o.text, game: null, visual };
  });
}
