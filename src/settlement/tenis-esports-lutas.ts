import { LINHA, comSinal, linhaInteiraOuMeia, num, operador } from './linhas';
import { compare, handicap, unknown, validScore } from './market-evaluators';
import { teamPick } from './market-parser';
import { Condition, Evaluation, EvaluationContext, FinalScore, Teams } from './settlement.types';

// Tênis, e-sports e lutas (MMA e o boxe que o SofaScore cobre):
// - tênis: o placar é de sets e ctx.parts traz os games de cada set;
// - e-sports: o placar é de mapas, ctx.parts traz quem ganhou cada mapa e
//   ctx.rounds os rounds de cada mapa (só Counter-Strike);
// - lutas: placar 1x0 pro vencedor; ctx.fight traz o round em que acabou.
// Abandono e W.O. (ctx.interrupted) ficam pra conferência: cada casa tem a sua
// regra. Abates, pistol round, método de vitória e afins não são lidos.
export type Individual = 'tennis' | 'esports' | 'mma';

const VENCEDOR = /^(?:vencedor(?: d[ao] (?:jogo|partida|encontro|luta))?|moneyline|money line|ml|resultado final|para ganhar)$/;
const FULL = { scope: 'FULL_GAME' as const };

function linhaSimples(selection: string, max: number) {
  const m = LINHA.exec(selection);
  if (!m) return null;
  const line = num(m[3]);
  return linhaInteiraOuMeia(line) && line <= max ? { sujeito: m[1] ?? null, operator: operador(m[2]), line } : null;
}

// Total do jogo ou de um dos lados. Rótulo e sujeito têm que concordar.
function total(selection: string, label: string, teams: Teams, max: number, mercado: string, part?: number): Condition | null {
  const l = linhaSimples(selection, max);
  if (!l) return null;
  const base = { ...FULL, ...(part ? { part } : {}), operator: l.operator, line: l.line };
  if (!l.sujeito) return /do (?:time|jogador)|da equipe/.test(label) ? null : { normalizedMarket: `${mercado}_TOTAL`, ...base };
  const side = teamPick(l.sujeito, teams);
  return side ? { normalizedMarket: `${mercado}_LADO`, ...base, side } : null;
}

function comHandicap(selection: string, teams: Teams, max: number, normalizedMarket: string, part?: number): Condition | null {
  const h = comSinal(selection);
  const side = h && teamPick(h.nome, teams);
  return h && side && linhaInteiraOuMeia(h.line) && Math.abs(h.line) <= max
    ? { normalizedMarket, ...FULL, ...(part ? { part } : {}), side, line: h.line } : null;
}

function vencedor(selection: string, teams: Teams, part?: number): Condition | null {
  const side = teamPick(selection, teams);
  if (!side) return null;
  return part ? { normalizedMarket: 'PARTE_VENCEDOR', ...FULL, part, side } : { normalizedMarket: 'VENCEDOR', ...FULL, side };
}

function tenis(selection: string, label: string, teams: Teams, part?: number): Condition | null {
  if (VENCEDOR.test(label)) return vencedor(selection, teams, part);
  if (/^(?:placar|resultado) (?:em|de|por) sets$/.test(label) && !part) {
    const m = /^(.+?)\s+([0-3])\s*[x-]\s*([0-3])(?:\s+(.+))?$/.exec(selection);
    const side = m && teamPick(m[1], teams);
    if (!m || !side) return null;
    if (m[4]) { const outro = teamPick(m[4], teams); if (!outro || outro === side) return null; }
    const dele = Number(m[2]), doOutro = Number(m[3]);
    return { normalizedMarket: 'PLACAR_SETS', ...FULL, home: side === 'HOME' ? dele : doOutro, away: side === 'HOME' ? doOutro : dele };
  }
  if (/^(?:total de sets|sets totais|numero(?: total)? de sets)(?: d[oa] (?:jogo|partida))?$/.test(label) && !part) {
    return linhaSimples(selection, 5)?.sujeito === null ? total(selection, label, teams, 5, 'PLACAR') : null;
  }
  // "Sim - Ambos os jogadores ganham um set".
  if (/^ambos (?:os )?(?:jogadores |tenistas )?ganham (?:ao menos |pelo menos )?um set$/.test(label) && !part) {
    return /^(?:sim|nao)$/.test(selection) ? { normalizedMarket: 'AMBOS_GANHAM_SET', ...FULL, expected: selection === 'sim' } : null;
  }
  if (/^handicap de sets$/.test(label) && !part) return comHandicap(selection, teams, 3, 'PLACAR_HANDICAP');
  // "Handicap" sozinho: até 2,5 pode ser de sets ou de games.
  const h = label === 'handicap' ? comSinal(selection) : null;
  if (/^handicap de (?:games|jogos)$/.test(label) || (h && Math.abs(h.line) > 2.5)) return comHandicap(selection, teams, 20, 'PONTOS_HANDICAP', part);
  if (/^(?:total de (?:games|jogos)|games)(?: d[oa] (?:jogo|partida|time|jogador))?$/.test(label)) return total(selection, label, teams, 70, 'PONTOS', part);
  return null;
}

function esports(selection: string, label: string, teams: Teams, part?: number): Condition | null {
  if (VENCEDOR.test(label)) return vencedor(selection, teams, part);
  if (/^handicap (?:de )?mapas$/.test(label) && !part) return comHandicap(selection, teams, 4, 'PLACAR_HANDICAP');
  if (/^total de mapas(?: d[oa] (?:jogo|partida))?$/.test(label) && !part) {
    return linhaSimples(selection, 7)?.sujeito === null ? total(selection, label, teams, 7, 'PLACAR') : null;
  }
  if (/^mapas (?:par ou impar|impar ou par)$/.test(label) && !part) {
    return /^(?:par|impar)$/.test(selection) ? { normalizedMarket: 'PLACAR_IMPAR', ...FULL, expected: selection === 'impar' } : null;
  }
  // Rounds só fazem sentido dentro de um mapa.
  if (label === 'handicap de rounds' && part) return comHandicap(selection, teams, 20, 'PONTOS_HANDICAP', part);
  if (/^total de rounds(?: d[oa] (?:mapa|jogo|time|equipe))?$/.test(label) && part) return total(selection, label, teams, 60, 'PONTOS', part);
  return null;
}

function luta(selection: string, label: string, teams: Teams): Condition | null {
  if (VENCEDOR.test(label)) return vencedor(selection, teams);
  if (/^total de rounds(?: d[oa] (?:jogo|luta|combate))?$/.test(label)) {
    const l = linhaSimples(selection, 12);
    return l && !l.sujeito && !Number.isInteger(l.line) ? { normalizedMarket: 'LUTA_ROUNDS', ...FULL, operator: l.operator, line: l.line } : null;
  }
  return null;
}

export function pernaIndividual(original: string, teams: Teams, esporte: Individual): Condition | null {
  let text = original.replace(/\s*\(sem empate\)/g, '').replace(/\s+-\s+turbinada$/, '').replace(/\s+/g, ' ').trim();
  const trecho = esporte === 'tennis' ? /(?:\s+-)?\s+(?:[nd]o\s+)?(?:([1-5])o set|set ([1-5]))$/ : /(?:\s+-)?\s+(?:[nd]o\s+)?(?:([1-7])o mapa|mapa ([1-7]))$/;
  const m = esporte === 'mma' ? null : trecho.exec(text);
  const part = m ? Number(m[1] ?? m[2]) : undefined;
  if (m) text = text.slice(0, m.index);
  const partes = text.split(/\s+[-–—]\s+/);
  if (partes.length !== 2) return null;
  let [selection, label] = partes;
  if (!VENCEDOR.test(label) && VENCEDOR.test(selection)) [selection, label] = [label, selection];
  if (esporte === 'mma') return luta(selection, label, teams);
  return esporte === 'tennis' ? tenis(selection, label, teams, part) : esports(selection, label, teams, part);
}

const lado = (p: FinalScore) => (p.home === p.away ? null : p.home > p.away ? 'HOME' : 'AWAY');

function avaliaLuta(c: Condition, ctx: EvaluationContext, s: FinalScore): Evaluation {
  const { home, away } = ctx.teams;
  const fim = !ctx.fight ? '' : ctx.fight.decision ? ' por decisão' : ` no ${ctx.fight.round}º round`;
  const text = `${lado(s) === 'HOME' ? home : away} venceu${fim}`;
  if (c.normalizedMarket === 'VENCEDOR') return { outcome: lado(s) === c.side ? 'WON' : 'LOST', text };
  if (c.normalizedMarket !== 'LUTA_ROUNDS') return unknown('avaliador ausente', 'MERCADO_NAO_RECONHECIDO');
  if (!ctx.fight) return unknown('round final indisponível');
  // "Mais de 2,5" bate na metade do 3º round. Acabou antes dele: menos. Passou
  // dele ou foi à decisão: mais. No próprio 3º depende do minuto.
  const meio = Math.ceil(c.line!), { round, decision } = ctx.fight;
  if (round === meio && !decision) return unknown(`${text}; confira se passou da metade dele`);
  const passou = round >= meio;
  return { outcome: passou === (c.operator === 'OVER') ? 'WON' : 'LOST', text };
}

export function evaluateIndividual(c: Condition, ctx: EvaluationContext, esporte: Individual): Evaluation {
  const { home, away } = ctx.teams;
  if (ctx.interrupted) return unknown('terminou por abandono ou W.O.; confira a regra da casa', 'REGRA_NAO_SUPORTADA');
  const s = ctx.scoreScope === 'FULL_GAME' && validScore(ctx.score) ? ctx.score : null;
  if (!s) return unknown(esporte === 'mma' ? 'luta sem vencedor (empate ou sem resultado) ou dado indisponível' : 'placar final indisponível');
  if (esporte === 'mma') return avaliaLuta(c, ctx, s);

  const tenista = esporte === 'tennis';
  const unidade = tenista ? 'sets' : 'mapas';
  const text = `${home} ${s.home} x ${s.away} ${away} em ${unidade}`;
  switch (c.normalizedMarket) {
    case 'VENCEDOR': return lado(s) ? { outcome: lado(s) === c.side ? 'WON' : 'LOST', text } : unknown(`série empatada: ${text}`, 'REGRA_NAO_SUPORTADA');
    case 'PLACAR_SETS': return { outcome: s.home === c.home && s.away === c.away ? 'WON' : 'LOST', text };
    case 'AMBOS_GANHAM_SET': return { outcome: (Math.min(s.home, s.away) > 0) === c.expected ? 'WON' : 'LOST', text };
    case 'PLACAR_TOTAL': return compare(s.home + s.away, c, `${s.home + s.away} ${unidade}: ${text}`);
    case 'PLACAR_HANDICAP': return handicap(c.side === 'HOME' ? s.home - s.away : s.away - s.home, c.line!, text);
    case 'PLACAR_IMPAR': return { outcome: ((s.home + s.away) % 2 === 1) === c.expected ? 'WON' : 'LOST', text: `${s.home + s.away} ${unidade}: ${text}` };
  }

  // Daqui em diante, trecho ou contagem dentro dele: games (tênis) ou rounds (CS).
  const trecho = c.part ? `${c.part}º ${tenista ? 'set' : 'mapa'}` : null;
  if (c.part && c.part > s.home + s.away) return unknown(`o ${trecho} não foi jogado; confira a regra da casa`, 'REGRA_NAO_SUPORTADA');
  const partes = tenista || c.normalizedMarket === 'PARTE_VENCEDOR' ? ctx.parts : ctx.rounds;
  if (partes?.length !== s.home + s.away) return unknown(`${tenista ? 'games por set' : 'resultado por mapa'} indisponível`);
  if (c.normalizedMarket === 'PARTE_VENCEDOR') {
    const p = partes[c.part! - 1];
    return { outcome: lado(p) === c.side ? 'WON' : 'LOST', text: `${lado(p) === 'HOME' ? home : away} venceu o ${trecho}` };
  }
  const usadas = c.part ? [partes[c.part - 1]] : partes;
  // Super tie-break (10x8) no lugar do 3º set: cada casa conta de um jeito.
  if (tenista && usadas.some((p) => Math.max(p.home, p.away) > 7)) return unknown('teve super tie-break; confira como a casa conta os games', 'REGRA_NAO_SUPORTADA');
  const p = usadas.reduce((a, b) => ({ home: a.home + b.home, away: a.away + b.away }));
  const medida = `${tenista ? 'games' : 'rounds'}${trecho ? ` no ${trecho}` : ''}`;
  const detalhe = `${home} ${p.home} x ${p.away} ${away} em ${medida}`;
  switch (c.normalizedMarket) {
    case 'PONTOS_TOTAL': return compare(p.home + p.away, c, `${p.home + p.away} ${medida}: ${detalhe}`);
    case 'PONTOS_LADO': {
      const v = c.side === 'HOME' ? p.home : p.away;
      return compare(v, c, `${c.side === 'HOME' ? home : away} fez ${v}: ${detalhe}`);
    }
    case 'PONTOS_HANDICAP': return handicap(c.side === 'HOME' ? p.home - p.away : p.away - p.home, c.line!, detalhe);
    default: return unknown('avaliador ausente', 'MERCADO_NAO_RECONHECIDO');
  }
}
