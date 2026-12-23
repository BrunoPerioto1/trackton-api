export type Capability = 'SCORE_FULL_TIME' | 'SCORE_PERIODS' | 'TEAM_STATS' | 'INCIDENTS' | 'PLAYER_STATS' | 'QUALIFICATION' | 'SPORT_SPECIFIC_STATS';
// FULL_GAME: jogo inteiro com prorrogação (basquete, hóquei, handebol, futebol americano), sets (vôlei, tênis) ou mapas (e-sports). REGULATION é o tempo normal.
export type Scope = 'REGULATION' | 'FIRST_HALF' | 'SECOND_HALF' | 'FULL_GAME';
export type Side = 'HOME' | 'AWAY';
export type Pick = Side | 'DRAW' | 'NONE';
export interface Teams { home: string; away: string }
export interface FinalScore { home: number; away: number }
export type Reason = 'MERCADO_NAO_RECONHECIDO' | 'OUTRA_CATEGORIA' | 'TEMPO_PARCIAL' | 'GOLS_DE_UM_TIME' | 'VARIOS_JOGOS' | 'CONDICAO_ALTERNATIVA' | 'COMBINADA_NAO_SEPARADA' | 'DADO_INDISPONIVEL' | 'ESPORTE_FORA_ESCOPO' | 'ESCOPO_NAO_SUPORTADO' | 'REGRA_NAO_SUPORTADA' | 'PERNA_ANULADA' | 'JOGO_NAO_FINALIZADO' | 'SEM_PLACAR' | 'MERCADO_TRUNCADO';
export interface Condition {
  normalizedMarket: string;
  scope: Scope;
  operator?: 'OVER' | 'UNDER' | 'AT_LEAST';
  line?: number;
  side?: Side;
  pick?: Pick;
  picks?: Pick[];
  expected?: boolean;
  home?: number;
  away?: number;
  metric?: string;
  participant?: string;
  ordinal?: number;
  // Trecho numerado (1 = primeiro): quarto, set ou mapa, na ordem de Facts.parts.
  part?: number;
}
export type ParseResult = { ok: true; conditions: Condition[] } | { ok: false; reason: Reason; detail: string };
export interface Stat { scope: Scope; metric: string; home: number; away: number }
export interface Incident { type: 'GOAL' | 'PENALTY_AWARDED' | 'RED_CARD'; scope: Scope; side: Side; sequence: number; elapsedSeconds?: number }
export interface PlayerStat { scope: Scope; name: string; participantId: string; played: boolean; metric: string; value: number }
// Somente snapshots completos podem provar ausência (zero gols/cartões/etc.).
export interface Facts {
  periods?: Partial<Record<'FIRST_HALF' | 'SECOND_HALF', FinalScore>>;
  teamStats?: Stat[];
  incidents?: { complete: boolean; items: Incident[] };
  // metrics: só no futebol americano. Métrica conferida em que quem jogou e não
  // tem linha vale zero (o coletor não grava os zeros).
  playerStats?: { complete: boolean; items: PlayerStat[]; metrics?: string[] };
  // Quem avançou no mata-mata (agregado, prorrogação e pênaltis incluídos).
  // Ausente em jogo de ida e fase de liga. Ver qualified_side no coletor.
  qualified?: Side;
  // Basquete: placar regulamentar (sem prorrogação) e se houve prorrogação.
  // O placar principal (score) é o do jogo inteiro, com scoreScope FULL_GAME.
  regulation?: FinalScore;
  overtime?: boolean;
  // Hóquei/handebol: decidido nos pênaltis. No hóquei o score já traz +1 pro vencedor.
  shootout?: boolean;
  // Placar de cada quarto (futebol americano), games de cada set (tênis) ou 1x0
  // pra quem ganhou cada mapa (e-sports). rounds: rounds de cada mapa, só no CS.
  parts?: FinalScore[];
  rounds?: FinalScore[];
  // Luta: round em que acabou e se foi à decisão dos juízes.
  fight?: { round: number; decision: boolean };
  // Tênis, e-sports e lutas: terminou por abandono ou W.O.
  interrupted?: boolean;
}
export interface SettlementContext extends Facts {
  sport: string | null;
  scoreScope: 'REGULATION' | 'FULL_GAME' | 'EXTRA_TIME' | 'UNKNOWN';
  // Regra da casa resolvida externamente; nunca inferida do placar/provedor.
  // RED_COUNTS_TWO: amarelo 1, vermelho 2 — regra da casa informada pelo usuário.
  cardCounting?: 'RED_COUNTS_TWO';
}
export interface EvaluationContext extends SettlementContext { score: FinalScore | null; teams: Teams }
// HALF_*: linha asiatica de quarto (1.25, -0.75), metade da aposta em cada linha vizinha.
// value/values: os números que decidiram, só pra Conferência desenhar (legs.ts).
export type Decided = { outcome: 'WON' | 'LOST' | 'VOID' | 'HALF_WON' | 'HALF_LOST'; text: string; value?: number; values?: { unit: string; value: number }[] };
export type Evaluation = Decided | { outcome: 'UNKNOWN'; reason: Reason; text: string };
export interface MarketDefinition {
  normalizedMarket: string;
  aliases: readonly string[];
  requiredData: readonly Capability[];
  confidence: 'HIGH';
  unsupportedReason: Reason;
  status: 'SUPORTADO' | 'PARCIAL' | 'INDEFINIDO';
  parser: (text: string, teams: Teams) => Condition | null;
  evaluator: (condition: Condition, context: EvaluationContext) => Evaluation;
}
