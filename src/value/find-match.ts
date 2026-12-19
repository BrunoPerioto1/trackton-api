import {
  isBase,
  isFeminino,
  matchEvents,
  normalizeTeamName,
  similarity,
  splitCandidatos,
  type CandidateEvent,
} from '../bet/event-matching';
import type { Teams } from '../settlement/settlement.types';
import type { PinnacleMatch } from './pinnacle-price';

export interface FoundMatch {
  match: PinnacleMatch;
  /** Os nomes do print, na ordem de mando da Pinnacle. */
  printed: Teams;
  /** O print traz o visitante da Pinnacle na frente. */
  inverted: boolean;
}

/** O jogo da Pinnacle de cada confronto do print, ou null quando há dúvida. */
export function findMatches(
  confrontos: readonly string[],
  matches: readonly PinnacleMatch[],
  now: Date,
): (FoundMatch | null)[] {
  const candidates = matches.map(asCandidate);
  return confrontos.map((confronto) => {
    const [found] = matchEvents(
      confronto,
      '',
      candidates,
      undefined,
      undefined,
      { hora: now },
    );
    const match = found?.match
      ? matches.find((m) => String(m.event_id) === found.match!.externalId)
      : byNickname(confronto, matches);
    return match ? { match, ...orient(confronto, match) } : null;
  });
}

// O matcher das apostas conta com o apelido que o SofaScore traz ("West Brom",
// "LA Lakers"); a Pinnacle só manda o nome inteiro. Aqui TODA palavra do print
// tem que ser começo de uma palavra do time ou sigla dela: "Sheffield Utd" não
// pode virar Sheffield Wednesday. E isso nos dois lados, num jogo só.
const SHORT_WORDS: Record<string, string> = { utd: 'united', st: 'saint' };

const words = (name: string) =>
  normalizeTeamName(name)
    .split(' ')
    .filter(Boolean)
    .map((w) => SHORT_WORDS[w] ?? w);

function sameTeam(printed: string, team: string): boolean {
  if (isBase(printed) !== isBase(team)) return false;
  if (isFeminino(printed) !== isFeminino(team)) return false;
  const full = words(team);
  const initials = full.map((w) => w[0]).join('');
  const own = words(printed);
  return (
    own.some((p) => p.length >= 4) &&
    own.every(
      (p) =>
        full.some((w) => w === p || (p.length >= 4 && w.startsWith(p))) ||
        (p.length >= 2 && p.length <= 3 && initials.includes(p)),
    )
  );
}

function byNickname(confronto: string, matches: readonly PinnacleMatch[]) {
  const sides = splitCandidatos(confronto);
  const found = matches.filter((m) =>
    sides.some(
      (s) =>
        (sameTeam(s.home, m.home) && sameTeam(s.away, m.away)) ||
        (sameTeam(s.home, m.away) && sameTeam(s.away, m.home)),
    ),
  );
  return found.length === 1 ? found[0] : undefined;
}

function orient(
  confronto: string,
  match: PinnacleMatch,
): Omit<FoundMatch, 'match'> {
  const near = (a: string, b: string) =>
    similarity(normalizeTeamName(a), normalizeTeamName(b)) +
    (sameTeam(a, b) ? 1 : 0);
  const options = splitCandidatos(confronto).flatMap((s) => [
    { printed: { home: s.home, away: s.away }, inverted: false },
    { printed: { home: s.away, away: s.home }, inverted: true },
  ]);
  const score = ({ printed }: { printed: Teams }) =>
    near(printed.home, match.home) + near(printed.away, match.away);
  return options.reduce((a, b) => (score(b) > score(a) ? b : a));
}

const asCandidate = (m: PinnacleMatch): CandidateEvent => ({
  externalId: String(m.event_id),
  provider: 'pinnacle',
  startAt: new Date(m.starts),
  sport: '',
  homeName: m.home,
  homeShort: null,
  homeCode: null,
  awayName: m.away,
  awayShort: null,
  awayCode: null,
});
