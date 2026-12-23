"""Normaliza os payloads do Sofascore para os `facts` que o motor de liquidação lê.

Endpoints usados, um por capacidade:

    GET /api/v1/event/{id}              -> placar e tempos   (SCORE_*)
    GET /api/v1/event/{id}/statistics   -> teamStats         (TEAM_STATS)
    GET /api/v1/event/{id}/incidents    -> incidents         (INCIDENTS)
    GET /api/v1/event/{id}/lineups      -> playerStats       (PLAYER_STATS)

Fixtures de teste são sintéticas: as chaves de cada payload precisam ser
conferidas contra uma resposta real. Chave fora do mapa é recolhida e logada
pelo job (SofascoreFactsCollector.desconhecidas), e o efeito dela é o mercado
ficar sem proposta — nunca uma liquidação errada. A exceção é normalize_lineups,
onde ausência significa zero: lá o mapa quebrado tem trava própria.

REGRA QUE VALE PRA TUDO: ausência, campo inválido e formato inesperado nunca
viram zero. Zero só é afirmado onde o snapshot é comprovadamente completo — é
pra isso que `incidents` e `playerStats` carregam `complete`.
"""
from dataclasses import dataclass
from typing import Any, Protocol


def count(value: Any) -> int | None:
    return value if type(value) is int and value >= 0 else None


def block(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def qualified_side(event: dict) -> str | None:
    """Quem avançou no mata-mata ('HOME'/'AWAY'), pro mercado "Time X classifica".

    Conferido em 2026-10-03 contra jogos reais:
    - ida e volta: só o jogo de volta traz `aggregatedWinnerCode`, e ele já
      conta os pênaltis (LDU 3x2 Palmeiras, agregado 3x3, pênaltis 3x4 -> 2);
    - jogo único (copa inglesa): `cupMatchesInRound` = 1, sem agregado.
    `winnerCode` sozinho NÃO serve: é quem ganhou o jogo, não quem avançou (a
    LDU ganhou o jogo e caiu). Jogo de ida e fase de liga ficam None.
    """
    lados = {1: 'HOME', 2: 'AWAY'}
    if event.get('aggregatedWinnerCode') in lados:
        return lados[event['aggregatedWinnerCode']]
    if event.get('cupMatchesInRound') == 1:
        casa = count(block(event.get('homeScore')).get('penalties'))
        fora = count(block(event.get('awayScore')).get('penalties'))
        if casa is not None and fora is not None and casa != fora:
            return 'HOME' if casa > fora else 'AWAY'
        return lados.get(event.get('winnerCode'))
    return None


def _basketball_score(h: dict, a: dict) -> dict | None:
    """Placar de basquete conferido contra a soma dos períodos, ou None.

    Conferido em 2026-12-07 contra jogos reais da NBA: `normaltime` é o tempo
    regulamentar, `overtime` é a soma das prorrogações (ausente quando não
    houve) e `current` = normaltime + overtime. A NBA vem em 4 quartos; o NCAA
    joga 2 tempos de 20 minutos e traz só period1 e period2.

    Diferente do futebol, o placar principal é o do jogo inteiro: vencedor,
    total, handicap e props de jogador das casas contam a prorrogação. O
    regulamentar vai em `regulation` pro "Resultado final" (1X2).
    """
    total = (count(h.get('current')), count(a.get('current')))
    reg = (count(h.get('normaltime')), count(a.get('normaltime')))
    if None in (*total, *reg):
        return None
    ot = (count(h.get('overtime')), count(a.get('overtime')))
    if ot == (None, None):
        ot = (0, 0)
    if None in ot or reg[0] + ot[0] != total[0] or reg[1] + ot[1] != total[1]:
        return None
    periodos = [(count(h.get(f'period{i}')), count(a.get(f'period{i}'))) for i in range(1, 5)]
    presentes = [p for p in periodos if p != (None, None)]
    if len(presentes) == 4:
        tempos = [(periodos[0][0] + periodos[1][0], periodos[0][1] + periodos[1][1]),
                  (periodos[2][0] + periodos[3][0], periodos[2][1] + periodos[3][1])] \
            if all(None not in p for p in periodos) else None
    elif len(presentes) == 2 and None not in periodos[0] and None not in periodos[1]:
        tempos = periodos[:2]
    else:
        tempos = None
    facts: dict = {'regulation': {'home': reg[0], 'away': reg[1]}, 'overtime': ot != (0, 0)}
    # Tempos só entram se fecharem com o regulamentar: período faltando ou
    # corrigido depois deixaria o "1º tempo" com número errado.
    if tempos and tempos[0][0] + tempos[1][0] == reg[0] and tempos[0][1] + tempos[1][1] == reg[1]:
        facts['periods'] = {
            'FIRST_HALF': {'home': tempos[0][0], 'away': tempos[0][1]},
            'SECOND_HALF': {'home': tempos[1][0], 'away': tempos[1][1]},
        }
    return {'home': total[0], 'away': total[1], 'facts': facts}


HOQUEI = {'ice hockey', 'hockey'}


def _goals_score(h: dict, a: dict, hoquei: bool) -> dict | None:
    """Hóquei (3 períodos) e handebol (2 tempos): placar do jogo inteiro, ou None.

    Mesmo formato do basquete: `normaltime` é o tempo regulamentar, `overtime`
    a prorrogação (ausente quando não houve), `penalties` os gols da disputa de
    pênaltis/7 metros e `current` o placar final. Regulamentar conferido contra
    a soma dos períodos; sem `normaltime`, vale a soma.

    O placar gravado é o das casas no "(c/ prorrog.)": regulamentar mais
    prorrogação e, no hóquei, +1 pro vencedor dos pênaltis (é assim que a NHL
    e as casas contam). Conferido em 2026-12-12 na NHL: `penalties` vem 1x0 (só
    o gol extra) e o `current` já soma ele. Liga que grave os gols da disputa
    em `penalties` sem somar no `current` também passa; outro valor = sem placar.
    No handebol os 7 metros não entram e `shootout` avisa o motor.
    """
    n = 3 if hoquei else 2
    periodos = [(count(h.get(f'period{i}')), count(a.get(f'period{i}'))) for i in range(1, n + 1)]
    soma = (sum(p[0] for p in periodos), sum(p[1] for p in periodos)) \
        if all(None not in p for p in periodos) else None
    reg = (count(h.get('normaltime')), count(a.get('normaltime')))
    if None in reg:
        reg = soma
    elif soma is not None and soma != reg:
        return None
    if reg is None:
        return None
    ot = (count(h.get('overtime')), count(a.get('overtime')))
    if ot == (None, None):
        ot = (0, 0)
    if None in ot:
        return None
    base = (reg[0] + ot[0], reg[1] + ot[1])
    pen = (count(h.get('penalties')), count(a.get('penalties')))
    shootout = pen != (None, None)
    total = base
    if shootout:
        if None in pen or pen[0] == pen[1] or base[0] != base[1]:
            return None
        if hoquei:
            total = (base[0] + 1, base[1]) if pen[0] > pen[1] else (base[0], base[1] + 1)
    current = (count(h.get('current')), count(a.get('current')))
    if current not in {base, total}:
        return None
    facts = {'regulation': {'home': reg[0], 'away': reg[1]}, 'overtime': ot != (0, 0), 'shootout': shootout}
    return {'home': total[0], 'away': total[1], 'facts': facts}


def _volleyball_score(h: dict, a: dict) -> dict | None:
    """Vôlei: sets vencidos (`current`), conferidos contra os pontos de cada set
    (period1..5) quando vierem. Melhor de 5 ou de 3: o vencedor tem 3 ou 2."""
    sets = (count(h.get('current')), count(a.get('current')))
    if None in sets or sets[0] == sets[1] or max(sets) not in (2, 3):
        return None
    pontos = [(count(h.get(f'period{i}')), count(a.get(f'period{i}'))) for i in range(1, 6)]
    jogados = [p for p in pontos if p != (None, None)]
    if jogados:
        if any(None in p or p[0] == p[1] for p in jogados) or pontos[:len(jogados)] != jogados:
            return None
        if (sum(p[0] > p[1] for p in jogados), sum(p[1] > p[0] for p in jogados)) != sets:
            return None
    return {'home': sets[0], 'away': sets[1], 'facts': {}}


def _american_football_score(h: dict, a: dict) -> dict | None:
    """Futebol americano: mesmo formato do basquete (4 quartos, `normaltime` e
    `overtime`), com o placar do jogo inteiro. Os quartos vão em `parts`, que é
    o que os mercados "1º quarto" leem. Conferido em 2026-12-17 em 13 jogos da
    NFL, um deles com prorrogação (Commanders 22 x 19 Texans)."""
    placar = _basketball_score(h, a)
    if placar is None:
        return None
    quartos = [(count(h.get(f'period{i}')), count(a.get(f'period{i}'))) for i in range(1, 5)]
    reg = placar['facts']['regulation']
    if all(None not in q for q in quartos) \
            and (sum(q[0] for q in quartos), sum(q[1] for q in quartos)) == (reg['home'], reg['away']):
        placar['facts']['parts'] = [{'home': c, 'away': f} for c, f in quartos]
    return placar


def _tennis_score(h: dict, a: dict) -> dict | None:
    """Tênis: sets vencidos (`current`), com os games de cada set em `parts`."""
    sets = (count(h.get('current')), count(a.get('current')))
    if None in sets or sets[0] == sets[1] or max(sets) not in (2, 3):
        return None
    games = [(count(h.get(f'period{i}')), count(a.get(f'period{i}'))) for i in range(1, sum(sets) + 1)]
    if any(None in g or g[0] == g[1] for g in games):
        return None
    if (sum(g[0] > g[1] for g in games), sum(g[1] > g[0] for g in games)) != sets:
        return None
    return {'home': sets[0], 'away': sets[1], 'facts': {'parts': [{'home': c, 'away': f} for c, f in games]}}


def _esports_score(h: dict, a: dict) -> dict | None:
    """E-sports: mapas vencidos. `periodN` é 1 pra quem ganhou o mapa N e vem 0x0
    nos mapas não jogados. Placar em que os mapas não somam o `current` (rounds
    no lugar de mapas, por exemplo) é recusado."""
    mapas = (count(h.get('current')), count(a.get('current')))
    if None in mapas or not sum(mapas) or sum(mapas) > 7:
        return None
    partes = [(count(h.get(f'period{i}')), count(a.get(f'period{i}'))) for i in range(1, sum(mapas) + 1)]
    if any(p not in {(1, 0), (0, 1)} for p in partes):
        return None
    if (sum(p[0] for p in partes), sum(p[1] for p in partes)) != mapas:
        return None
    return {'home': mapas[0], 'away': mapas[1], 'facts': {'parts': [{'home': c, 'away': f} for c, f in partes]}}


DECISAO_DOS_JUIZES = {'UD', 'SD', 'MD'}


def _fight_score(event: dict) -> dict | None:
    """Luta: 1x0 pro vencedor (`winnerCode` 1 ou 2). Empate e luta sem resultado
    (NC, código 4) ficam sem placar: a casa decide caso a caso."""
    lado = {1: (1, 0), 2: (0, 1)}.get(event.get('winnerCode'))
    if lado is None:
        return None
    facts: dict = {}
    rounds = count(event.get('finalRound'))
    if rounds:
        facts['fight'] = {'round': rounds, 'decision': event.get('winType') in DECISAO_DOS_JUIZES}
    return {'home': lado[0], 'away': lado[1], 'facts': facts}


# Esportes em que abandono e W.O. também saem como "finished": 91 é Walkover e
# 92 é Retired. Só 100 (Ended) tem placar; o resto avisa o motor, porque a regra
# de abandono muda de casa pra casa.
INDIVIDUAIS = {'tennis', 'e-sports', 'mixed martial arts'}


def _individual_score(nome: str, event: dict, h: dict, a: dict) -> dict | None:
    if block(event.get('status')).get('code') != 100:
        return {'home': None, 'away': None, 'facts': {'interrupted': True}}
    if nome == 'mixed martial arts':
        return _fight_score(event)
    placar = _tennis_score(h, a) if nome == 'tennis' else _esports_score(h, a)
    vencedor = {1: 'home', 2: 'away'}.get(event.get('winnerCode'))
    if placar and vencedor and placar[vencedor] != max(placar['home'], placar['away']):
        return None  # placar e vencedor do provider se contradizem
    return placar


def normalize_event(event: dict) -> dict | None:
    status = str(block(event.get('status')).get('type', '')).lower()
    if status not in {'finished', 'canceled', 'postponed'}:
        return None
    sport = block(block(block(event.get('tournament')).get('category')).get('sport')).get('name')
    nome = sport.lower() if isinstance(sport, str) else ''
    if nome in {'basketball', 'handball', 'volleyball', 'american football'} | HOQUEI | INDIVIDUAIS:
        h, a = block(event.get('homeScore')), block(event.get('awayScore'))
        placar = None
        if status == 'finished':
            placar = _basketball_score(h, a) if nome == 'basketball' \
                else _american_football_score(h, a) if nome == 'american football' \
                else _individual_score(nome, event, h, a) if nome in INDIVIDUAIS \
                else _volleyball_score(h, a) if nome == 'volleyball' \
                else _goals_score(h, a, nome in HOQUEI)
        return {
            'home': placar['home'] if placar else None,
            'away': placar['away'] if placar else None,
            'status': status,
            'score_scope': 'FULL_GAME' if placar and placar['home'] is not None else 'UNKNOWN',
            'sport': sport,
            'home_name': block(event.get('homeTeam')).get('name'),
            'away_name': block(event.get('awayTeam')).get('name'),
            'facts': placar['facts'] if placar else {},
        }
    h, a = block(event.get('homeScore')), block(event.get('awayScore'))
    home, away = count(h.get('normaltime')), count(a.get('normaltime'))
    football = isinstance(sport, str) and sport.lower() in {'football', 'soccer', 'futebol'}
    verified = football and home is not None and away is not None
    facts: dict = {}
    # Dois períodos completos, reconciliados com os 90 minutos; nunca current.
    first = (count(h.get('period1')), count(a.get('period1')))
    second = (count(h.get('period2')), count(a.get('period2')))
    if verified and all(v is not None for v in (*first, *second)):
        if first[0] + second[0] == home and first[1] + second[1] == away:
            facts['periods'] = {
                'FIRST_HALF': {'home': first[0], 'away': first[1]},
                'SECOND_HALF': {'home': second[0], 'away': second[1]},
            }
    if football and status == 'finished':
        avancou = qualified_side(event)
        if avancou:
            facts['qualified'] = avancou
    return {
        'home': home if verified else None,
        'away': away if verified else None,
        'status': status,
        'score_scope': 'REGULATION' if verified else 'UNKNOWN',
        'sport': sport if isinstance(sport, str) else None,
        'home_name': block(event.get('homeTeam')).get('name'),
        'away_name': block(event.get('awayTeam')).get('name'),
        'facts': facts,
    }


# ---------------------------------------------------------------- team stats

# Métrica do motor por chave do provider (src/settlement/market-parser.ts,
# statMetrics). Só o que está mapeado aqui é lido: chave desconhecida é
# ignorada em vez de adivinhada, porque confundir "chutes" com "chutes a gol"
# liquidaria errado sem nenhum sinal.
STAT_KEYS: dict[str, str] = {
    'cornerKicks': 'corners',
    'yellowCards': 'yellowCards',
    'totalShotsOnGoal': 'shots',
    'shotsOnGoal': 'shotsOnTarget',
    'fouls': 'fouls',
    'offsides': 'offsides',
    'goalkeeperSaves': 'saves',
}

# Fallback pelo rótulo em inglês, para o caso de o payload não trazer `key`.
STAT_NAMES: dict[str, str] = {
    'corner kicks': 'corners',
    'corners': 'corners',
    'yellow cards': 'yellowCards',
    'total shots': 'shots',
    'shots on goal': 'shotsOnTarget',
    'shots on target': 'shotsOnTarget',
    'fouls': 'fouls',
    'offsides': 'offsides',
    'goalkeeper saves': 'saves',
}

PERIOD_SCOPES = {'ALL': 'REGULATION', '1ST': 'FIRST_HALF', '2ND': 'SECOND_HALF'}

_RED_KEY, _RED_NAME = 'redCards', 'red cards'


def _stat_value(value: Any) -> int | None:
    """Aceita 5 e "5"; recusa "55%", "12/20 (60%)" e negativos."""
    if type(value) is int:
        return value if value >= 0 else None
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def _stat_metric(item: dict) -> str | None:
    key = item.get('key')
    if isinstance(key, str):
        if key == _RED_KEY:
            return _RED_KEY
        if key in STAT_KEYS:
            return STAT_KEYS[key]
    name = item.get('name')
    if isinstance(name, str):
        rotulo = name.strip().lower()
        if rotulo == _RED_NAME:
            return _RED_KEY
        if rotulo in STAT_NAMES:
            return STAT_NAMES[rotulo]
    return None


def normalize_statistics(payload: Any, desconhecidas: set | None = None) -> list[dict]:
    """-> [{'scope','metric','home','away'}], uma linha por métrica e escopo.

    O avaliador recusa métrica duplicada no mesmo escopo, então divergência
    entre dois grupos do payload derruba a métrica inteira em vez de escolher
    uma das duas.

    `desconhecidas` recolhe as chaves que não estão no mapa. O job loga isso na
    primeira rodada: é assim que se descobre que o provider renomeou um campo,
    em vez de ficar procurando por que o mercado não liquida.
    """
    periodos = block(payload).get('statistics')
    if not isinstance(periodos, list):
        return []

    coletado: dict[tuple[str, str], tuple[int, int] | None] = {}
    for periodo in periodos:
        scope = PERIOD_SCOPES.get(str(block(periodo).get('period', '')))
        if not scope:
            continue
        for grupo in block(periodo).get('groups') or []:
            for item in block(grupo).get('statisticsItems') or []:
                if not isinstance(item, dict):
                    continue
                metric = _stat_metric(item)
                home, away = _stat_value(item.get('home')), _stat_value(item.get('away'))
                if metric is None and desconhecidas is not None:
                    rotulo = item.get('key') or item.get('name')
                    if isinstance(rotulo, str) and rotulo:
                        desconhecidas.add(rotulo)
                if not metric or home is None or away is None:
                    continue
                chave = (scope, metric)
                if chave in coletado and coletado[chave] != (home, away):
                    coletado[chave] = None  # conflito: ninguém usa
                else:
                    coletado.setdefault(chave, (home, away))

    linhas = [
        {'scope': scope, 'metric': metric, 'home': valores[0], 'away': valores[1]}
        for (scope, metric), valores in coletado.items()
        if valores is not None and metric != _RED_KEY
    ]

    # "Total de cartões" NÃO sai daqui: statistics omite redCards quando é zero,
    # e só o feed completo de incidentes prova que não houve vermelho. Ver
    # normalize_card_points.
    return linhas


# ----------------------------------------------------------------- incidents

# Tipos que existem no feed e não descrevem gol, pênalti nem vermelho. Tipo
# fora desta lista e fora dos reconhecidos marca o feed como incompleto: pode
# ser justamente o pênalti que a aposta pergunta, e preferimos "sem proposta" a
# uma resposta inventada.
IGNORED_INCIDENTS = {
    'period', 'injurytime', 'substitution', 'vardecision', 'penaltyshootout',
}
RED_CLASSES = {'red', 'yellowred'}


def _incident_scope(minuto: int) -> str | None:
    if minuto <= 45:
        return 'FIRST_HALF'
    if minuto <= 90:
        return 'SECOND_HALF'
    return None  # prorrogação: fora do tempo normal, que é o placar que temos


# Regra da casa, informada pelo usuário em 2026-09-15: vermelho vale 2 amarelos.
# Expulsão por segundo amarelo conta o primeiro amarelo (1) e a expulsão (2).
CARD_POINTS = {'yellow': 1, 'red': 2, 'yellowred': 2}


def cartao_fora_de_campo(lance: dict) -> bool:
    """Cartão de técnico, ou de jogador que já não estava em campo (banco).

    Regra da casa, informada pelo usuário em 2026-12-23: esses NUNCA contam. O
    jogador que levou o cartão em campo e saiu depois conta normalmente. O
    provider marca o caso com `time` -5 e põe o minuto real em `benchTime`
    (conferido em 7 jogos, ex.: Inter x Lazio, 17267085). Minuto ausente sem
    essa marca continua sendo dado ruim, não cartão de banco.
    """
    if block(lance.get('manager')) and not block(lance.get('player')):
        return True
    minuto = lance.get('time')
    return type(minuto) is int and minuto < 0 and count(lance.get('benchTime')) is not None


def _cartoes_do_tempo_normal(payload: Any) -> list[tuple[str, str, str, bool]] | None:
    """-> (jogador, classe, escopo, é da casa) de cada cartão do tempo normal,
    ou None quando a contagem fica ambígua. Mesmas travas pro time e pro jogador.

    Só é chamada com feed de incidentes completo — é o que autoriza zero.
    Cartão anulado pelo VAR (`rescinded`) ou fora de campo (técnico, banco) não
    conta. Cartão sem dono, classe desconhecida, ou jogador com dois amarelos E
    expulsão por segundo amarelo (o provider teria registrado o segundo amarelo
    duas vezes) deixam a contagem ambígua, e o mercado fica sem proposta.
    """
    lances = block(payload).get('incidents')
    if not isinstance(lances, list):
        return None
    cartoes: list[tuple[str, str, str, bool]] = []
    amarelos: dict[str, int] = {}
    expulsos_por_amarelo: set[str] = set()
    for lance in lances:
        if not isinstance(lance, dict) or str(lance.get('incidentType', '')).lower() != 'card':
            continue
        if lance.get('rescinded') is True or cartao_fora_de_campo(lance):
            continue
        classe = str(lance.get('incidentClass', '')).lower()
        ident = block(lance.get('player')).get('id')
        minuto, lado = count(lance.get('time')), lance.get('isHome')
        if classe not in CARD_POINTS or ident in (None, '') or minuto is None or not isinstance(lado, bool):
            return None
        escopo = _incident_scope(minuto)
        if escopo is None:
            continue  # prorrogação não entra no tempo normal
        if classe == 'yellow':
            amarelos[str(ident)] = amarelos.get(str(ident), 0) + 1
        elif classe == 'yellowred':
            expulsos_por_amarelo.add(str(ident))
        cartoes.append((str(ident), classe, escopo, lado))
    if any(amarelos.get(jogador, 0) > 1 for jogador in expulsos_por_amarelo):
        return None
    return cartoes


def normalize_card_points(payload: Any) -> list[dict]:
    """-> linhas 'cardPoints' por escopo (amarelo 1, vermelho 2), ou [] se não der pra provar.

    A métrica tem nome próprio, e não 'cards', porque event_facts de produção
    já guarda 'cards' na contagem antiga (amarelo + vermelho valendo 1): ler
    aquilo com a regra nova daria número errado até o job regravar o evento.
    """
    cartoes = _cartoes_do_tempo_normal(payload)
    if cartoes is None:
        return []
    pontos = {escopo: [0, 0] for escopo in ('REGULATION', 'FIRST_HALF', 'SECOND_HALF')}
    for _, classe, escopo, lado in cartoes:
        coluna = 0 if lado else 1
        for alvo in ('REGULATION', escopo):
            pontos[alvo][coluna] += CARD_POINTS[classe]
    return [{'scope': escopo, 'metric': 'cardPoints', 'home': casa, 'away': fora}
            for escopo, (casa, fora) in pontos.items()]


def corrigir_amarelos(linhas: list[dict], payload: Any) -> list[dict]:
    """Tira de 'yellowCards' o amarelo levado fora de campo.

    O /statistics conta o do jogador no banco (Inter x Lazio: 2x2, um deles no
    banco) e a regra da casa não. Só nesses jogos a contagem passa a sair dos
    lances. Com segundo amarelo no jogo não dá pra saber se ele entraria na
    conta de amarelos: fica sem a métrica, e o mercado sem proposta.
    """
    lances = block(payload).get('incidents')
    if not isinstance(lances, list) or not any(
            isinstance(i, dict) and str(i.get('incidentType', '')).lower() == 'card'
            and i.get('rescinded') is not True and cartao_fora_de_campo(i) for i in lances):
        return linhas
    outras = [linha for linha in linhas if linha['metric'] != 'yellowCards']
    cartoes = _cartoes_do_tempo_normal(payload)
    if cartoes is None or any(classe == 'yellowred' for _, classe, _, _ in cartoes):
        return outras
    for alvo in ('REGULATION', 'FIRST_HALF', 'SECOND_HALF'):
        lados = [lado for _, classe, escopo, lado in cartoes
                 if classe == 'yellow' and alvo in ('REGULATION', escopo)]
        outras.append({'scope': alvo, 'metric': 'yellowCards',
                       'home': lados.count(True), 'away': lados.count(False)})
    return outras


def player_card_points(payload: Any) -> dict[str, int] | None:
    """-> pontos de cartão por id de jogador no tempo normal (amarelo 1,
    vermelho 2), ou None se ambíguo. Jogador fora do dicionário levou zero.

    Cartão de jogador não vem no /lineups: vem nos lances, com o mesmo id de
    jogador da escalação. É o que alimenta o mercado "cartões do jogador"
    (CARTAO_JOGADOR, métrica 'cards' no motor, com a regra RED_COUNTS_TWO).
    Nunca houve 'cards' de jogador em event_facts, então o nome não colide
    com dado antigo como colidiria no time.
    """
    cartoes = _cartoes_do_tempo_normal(payload)
    if cartoes is None:
        return None
    pontos: dict[str, int] = {}
    for jogador, classe, _, _ in cartoes:
        pontos[jogador] = pontos.get(jogador, 0) + CARD_POINTS[classe]
    return pontos


def contar_gols_contra(payload: Any) -> int:
    """Gols contra do tempo normal, pra reconciliar escalação com o placar.

    Gol contra entra no placar mas não é creditado a nenhum jogador na súmula,
    então sem descontá-lo a trava de reconciliação do normalize_lineups recusa
    o jogo inteiro (visto em Elche 2x3 Real Madrid: 5 no placar, 4 na súmula).
    """
    lances = block(payload).get('incidents')
    if not isinstance(lances, list):
        return 0
    total = 0
    for lance in lances:
        if not isinstance(lance, dict) or str(lance.get('incidentType', '')).lower() != 'goal':
            continue
        if str(lance.get('incidentClass', '')).lower() != 'owngoal':
            continue
        minuto = count(lance.get('time'))
        if minuto is not None and _incident_scope(minuto) is not None:
            total += 1
    return total


def normalize_incidents(payload: Any, desconhecidos: set | None = None) -> dict:
    """-> {'complete': bool, 'items': [...]}.

    Cada lance entra DUAS vezes quando está no tempo normal: uma com
    scope REGULATION e outra com o tempo em que aconteceu. O avaliador filtra
    por escopo exato (`i.scope === c.scope`), então sem a duplicata "primeiro
    gol do 1º tempo" e "primeiro gol do jogo" não poderiam coexistir. A
    `sequence` é o índice cronológico global, igual nas duas cópias — dentro de
    um escopo ela continua única, que é o que o avaliador exige.
    """
    lances = block(payload).get('incidents')
    if not isinstance(lances, list):
        return {'complete': False, 'items': []}

    # O provider devolve do mais recente pro mais antigo. Ordenar por
    # (minuto, acréscimo) com sort estável sobre a lista invertida recupera a
    # ordem do jogo sem depender de campo de ordenação que pode não existir.
    ordenados = sorted(
        reversed(lances),
        key=lambda i: (count(block(i).get('time')) or 0, count(block(i).get('addedTime')) or 0),
    )

    items: list[dict] = []
    completo = True
    sequence = 0
    for lance in ordenados:
        if not isinstance(lance, dict):
            completo = False
            continue
        tipo = str(lance.get('incidentType', '')).lower()
        classe = str(lance.get('incidentClass', '')).lower()
        if tipo in IGNORED_INCIDENTS or (tipo == 'card' and classe not in RED_CLASSES):
            continue

        marcados: list[str] = []
        if tipo == 'goal':
            marcados.append('GOAL')
            if classe == 'penalty':
                marcados.append('PENALTY_AWARDED')
        elif tipo == 'ingamepenalty':
            marcados.append('PENALTY_AWARDED')  # pênalti batido e perdido
        elif tipo == 'card':
            if cartao_fora_de_campo(lance):
                continue  # expulsão de técnico ou de quem está no banco
            marcados.append('RED_CARD')
        else:
            completo = False  # tipo desconhecido: não dá pra garantir o feed
            if desconhecidos is not None and tipo:
                desconhecidos.add(tipo)
            continue

        minuto = count(lance.get('time'))
        lado = lance.get('isHome')
        if minuto is None or not isinstance(lado, bool):
            completo = False
            continue
        scope = _incident_scope(minuto)
        if scope is None:
            continue  # prorrogação não conta no tempo normal

        sequence += 1
        side = 'HOME' if lado else 'AWAY'
        for tipo_motor in marcados:
            for escopo in ('REGULATION', scope):
                items.append({'type': tipo_motor, 'scope': escopo, 'side': side,
                              'sequence': sequence, 'elapsedSeconds': minuto * 60})

    return {'complete': completo, 'items': items if completo else []}


# --------------------------------------------------------------- player stats

# Métrica do motor por chave de `statistics` do jogador. Cartão do jogador não
# entra: no feed ele é incidente, não estatística, e sem a regra de contagem da
# casa o mercado não liquidaria de qualquer forma.
PLAYER_KEYS = {
    'goals': 'goals',
    'goalAssist': 'assists',
    'totalShots': 'shots',
    'totalScoringAttempt': 'shots',  # nome antigo, visto em payloads mais velhos
    'onTargetScoringAttempt': 'shotsOnTarget',
    # Mercados de jogador do grupo: "comete 2+ faltas", "sofre 3+ faltas",
    # "goleiro 3+ defesas", "1+ desarmes". Chaves conferidas no /lineups real
    # em 2026-09-16; jogador sem a chave vale zero só se ela apareceu em alguém.
    'fouls': 'fouls',
    'wasFouled': 'foulsSuffered',
    'saves': 'saves',
    'totalTackle': 'tackles',
}


def normalize_lineups(payload: Any, gols_esperados: int | None = None) -> dict:
    """-> {'complete': bool, 'items': [...]}.

    `complete` exige escalação confirmada pelo provider. É o que autoriza
    afirmar zero: sem confirmação, estatística ausente pode ser dado que ainda
    não chegou, e "não marcou" viraria uma aposta perdida sem prova.

    Aqui está o único ponto do adaptador em que uma chave errada liquidaria
    ERRADO em vez de deixar sem proposta: se `goalAssist` mudasse de nome, todo
    mundo sairia com zero assistência num snapshot marcado como completo, e
    "jogador dar assistência" viraria aposta perdida. Duas travas contra isso:

    1. métrica que não apareceu em NENHUM jogador do jogo não é emitida. A
       trava é por métrica, e não global, porque foi assim que `totalShots`
       passou despercebido: as outras três chaves existiam, o snapshot era
       aceito, e só "total de chutes do jogador" saía zerado;
    2. a soma dos gols dos jogadores tem que bater com o placar (quando ele é
       informado). Jogo com gol contra não fecha essa conta e fica de fora —
       perder a liquidação de um jogo é barato, liquidar errado não é.
    """
    dados = block(payload)
    confirmado = dados.get('confirmed') is True
    items: list[dict] = []
    vistas: set[str] = set()
    gols_somados = 0

    for lado in ('home', 'away'):
        jogadores = block(dados.get(lado)).get('players')
        if not isinstance(jogadores, list):
            return {'complete': False, 'items': []}
        for entrada in jogadores:
            jogador = block(block(entrada).get('player'))
            nome, identificador = jogador.get('name'), jogador.get('id')
            if not isinstance(nome, str) or not nome.strip() or identificador in (None, ''):
                return {'complete': False, 'items': []}
            estatisticas = block(block(entrada).get('statistics'))
            # Reserva que não entrou não tem minuto; o motor exige played=true,
            # então ela some da avaliação em vez de contar zero.
            minutos = count(estatisticas.get('minutesPlayed'))
            if not minutos:
                continue
            # Duas chaves podem apontar pra mesma métrica (nome novo e antigo do
            # provider): vale a primeira que existir, nunca a soma das duas.
            valores: dict[str, int] = {}
            for chave, metric in PLAYER_KEYS.items():
                valor = count(estatisticas.get(chave))
                if valor is not None and metric not in valores:
                    valores[metric] = valor
                    vistas.add(metric)
            gols_somados += valores.get('goals', 0)

            for metric in dict.fromkeys(PLAYER_KEYS.values()):
                items.append({
                    'scope': 'REGULATION', 'name': nome.strip(),
                    'participantId': str(identificador), 'played': True,
                    'metric': metric, 'value': valores.get(metric, 0),
                })

    gols_batem = gols_esperados is None or gols_somados == gols_esperados
    completo = confirmado and bool(vistas) and gols_batem
    # Métrica nunca vista sai: zero em cima de chave que não existe é o que
    # transformaria "jogador deu assistência" em aposta perdida.
    return {'complete': completo,
            'items': [i for i in items if i['metric'] in vistas] if completo else []}


# Basquete: chaves do /lineups conferidas em 2026-12-07 (NBA). Os números do
# jogador INCLUEM a prorrogação (soma dos pontos = `current`, visto em Raptors
# x Knicks com OT), que é como as casas liquidam props. Escopo FULL_GAME.
BASKETBALL_PLAYER_KEYS = {
    'points': 'points',
    'rebounds': 'rebounds',
    'assists': 'assists',
    'threePointsMade': 'threes',
    'steals': 'steals',
    'blocks': 'blocks',
}


def normalize_basketball_lineups(payload: Any, pontos_esperados: int | None = None) -> dict:
    """-> {'complete': bool, 'items': [...]}, mesmas travas do normalize_lineups.

    Escalação confirmada, métrica que não apareceu em ninguém não sai, e a soma
    dos pontos dos jogadores tem que bater com o placar do jogo inteiro. Quem
    não entrou (sem `secondsPlayed`) fica de fora: prop de jogador que não
    jogou é anulada pela casa, não perdida.
    """
    dados = block(payload)
    items: list[dict] = []
    vistas: set[str] = set()
    pontos = 0
    # Quem não entrou em quadra: no banco sem minuto, ou em `missingPlayers`
    # (lesionado/dúvida, visto em 2026-12-08: OG Anunoby). Sai com played=false
    # pro motor anular a prop, que é como a casa liquida jogador que não jogou.
    fora: list[tuple[str, str]] = []
    for lado in ('home', 'away'):
        for ausente in block(dados.get(lado)).get('missingPlayers') or []:
            jogador = block(block(ausente).get('player'))
            if isinstance(jogador.get('name'), str) and jogador.get('name').strip() and jogador.get('id') not in (None, ''):
                fora.append((jogador['name'].strip(), str(jogador['id'])))
    for lado in ('home', 'away'):
        jogadores = block(dados.get(lado)).get('players')
        if not isinstance(jogadores, list):
            return {'complete': False, 'items': []}
        for entrada in jogadores:
            jogador = block(block(entrada).get('player'))
            nome, identificador = jogador.get('name'), jogador.get('id')
            if not isinstance(nome, str) or not nome.strip() or identificador in (None, ''):
                return {'complete': False, 'items': []}
            estatisticas = block(block(entrada).get('statistics'))
            if not count(estatisticas.get('secondsPlayed')):
                fora.append((nome.strip(), str(identificador)))
                continue
            valores: dict[str, int] = {}
            for chave, metric in BASKETBALL_PLAYER_KEYS.items():
                valor = count(estatisticas.get(chave))
                if valor is not None:
                    valores[metric] = valor
                    vistas.add(metric)
            pontos += valores.get('points', 0)
            for metric in BASKETBALL_PLAYER_KEYS.values():
                items.append({
                    'scope': 'FULL_GAME', 'name': nome.strip(),
                    'participantId': str(identificador), 'played': True,
                    'metric': metric, 'value': valores.get(metric, 0),
                })
    completo = (dados.get('confirmed') is True and 'points' in vistas
                and (pontos_esperados is None or pontos == pontos_esperados))
    if not completo:
        return {'complete': False, 'items': []}
    jogaram = {i['participantId'] for i in items}
    nao_jogaram = {pid: nome for nome, pid in fora if pid not in jogaram}
    return {'complete': True,
            'items': [i for i in items if i['metric'] in vistas] + [
                {'scope': 'FULL_GAME', 'name': nome, 'participantId': pid, 'played': False,
                 'metric': 'played', 'value': 0}
                for pid, nome in nao_jogaram.items()]}


# Futebol americano: chaves do /lineups da NFL conferidas em 2026-12-17. Jardas e
# maior jogada podem ser negativas (corrida pra trás), por isso não passam por
# count(). `defensiveCombineTackles` já é solo + assistência.
AF_PLAYER_KEYS = {
    'receivingReceptions': 'receptions',
    'receivingYards': 'receivingYards',
    'receivingLongest': 'longestReception',
    'rushingAttempts': 'rushingAttempts',
    'rushingYards': 'rushingYards',
    'rushingLongest': 'longestRush',
    'passingAttempts': 'passingAttempts',
    'passingCompletions': 'passingCompletions',
    'passingYards': 'passingYards',
    'passingTouchdowns': 'passingTouchdowns',
    'passingLongest': 'longestPass',
    'kickingFgMade': 'fieldGoals',
    'defensiveCombineTackles': 'tackles',
}
# "Touchdowns" do jogador é o que ele marcou; o passe pra touchdown é à parte.
AF_TOUCHDOWN_KEYS = (
    'rushingTouchdowns', 'receivingTouchdowns', 'kickReturnsTouchdowns',
    'puntReturnsTouchdowns', 'defensiveInterceptionsTouchdowns', 'fumbleTouchdownReturns',
)
AF_PASSE = {'receptions', 'receivingYards', 'longestReception', 'passingAttempts',
            'passingCompletions', 'passingYards', 'passingTouchdowns', 'longestPass'}
AF_FORA = {'out', 'injuredReserve', 'physicallyUnableToPerform', 'nonFootballInjury'}


def normalize_american_football_lineups(payload: Any, placar: tuple[int, int] | None = None) -> dict:
    """-> {'complete', 'metrics', 'items'}.

    Só o que é diferente de zero vira item; `metrics` lista o que foi conferido,
    e é ele que autoriza o motor a ler "não apareceu" como zero. Uma família de
    estatística só entra ali se os números fecham dos dois lados:

    - passe: completos = recepções, jardas passadas = recebidas e touchdowns de
      passe = de recepção, por time;
    - touchdowns e field goals: 6 por touchdown + extras + 3 por field goal tem
      que dar o placar, sobrando só conversões de 2 pontos que caibam;
    - corrida e tackles: aparecem nos dois times.

    Quem jogou sem registrar nada não vem com estatística, igual a quem não
    entrou: esse fica de fora e o motor não propõe resultado. Só conta como fora
    do jogo (played=false) quem está em `missingPlayers` como cortado.
    """
    vazio = {'complete': False, 'metrics': [], 'items': []}
    dados = block(payload)
    if dados.get('confirmed') is not True:
        return vazio
    items: list[dict] = []
    somas: list[dict[str, int]] = []
    vistas: list[set[str]] = []
    escalados: set[str] = set()
    for lado in ('home', 'away'):
        jogadores = block(dados.get(lado)).get('players')
        if not isinstance(jogadores, list):
            return vazio
        soma: dict[str, int] = {}
        visto: set[str] = set()
        for entrada in jogadores:
            jogador = block(block(entrada).get('player'))
            nome, identificador = jogador.get('name'), jogador.get('id')
            if not isinstance(nome, str) or not nome.strip() or identificador in (None, ''):
                return vazio
            escalados.add(str(identificador))
            brutas = {k: v for k, v in block(block(entrada).get('statistics')).items() if type(v) is int}
            if not brutas:
                continue
            for chave, valor in brutas.items():
                soma[chave] = soma.get(chave, 0) + valor
            valores = {metric: brutas[chave] for chave, metric in AF_PLAYER_KEYS.items() if chave in brutas}
            visto |= set(valores)
            valores['touchdowns'] = sum(brutas.get(chave, 0) for chave in AF_TOUCHDOWN_KEYS)
            base = {'scope': 'FULL_GAME', 'name': nome.strip(), 'participantId': str(identificador)}
            items.append({**base, 'played': True, 'metric': 'played', 'value': 1})
            items += [{**base, 'played': True, 'metric': m, 'value': v} for m, v in valores.items() if v]
        somas.append(soma)
        vistas.append(visto)

    metrics = {m for m in vistas[0] & vistas[1] if m not in AF_PASSE and m != 'fieldGoals'}
    if AF_PASSE <= vistas[0] & vistas[1] and all(
            s.get('passingCompletions') == s.get('receivingReceptions')
            and s.get('passingYards') == s.get('receivingYards')
            and s.get('passingTouchdowns') == s.get('receivingTouchdowns') for s in somas):
        metrics |= AF_PASSE
    if placar is not None and all(_af_pontos_fecham(s, p) for s, p in zip(somas, placar)):
        metrics |= {'touchdowns', 'fieldGoals'}
    if not metrics:
        return vazio

    for lado in ('home', 'away'):
        for ausente in block(dados.get(lado)).get('missingPlayers') or []:
            jogador = block(block(ausente).get('player'))
            nome, identificador = jogador.get('name'), jogador.get('id')
            if block(ausente).get('injuryStatus') not in AF_FORA or str(identificador) in escalados:
                continue
            if isinstance(nome, str) and nome.strip() and identificador not in (None, ''):
                items.append({'scope': 'FULL_GAME', 'name': nome.strip(), 'participantId': str(identificador),
                              'played': False, 'metric': 'played', 'value': 0})
    return {'complete': True, 'metrics': sorted(metrics),
            'items': [i for i in items if i['metric'] == 'played' or i['metric'] in metrics]}


def _af_pontos_fecham(soma: dict[str, int], pontos: int) -> bool:
    touchdowns = sum(soma.get(chave, 0) for chave in AF_TOUCHDOWN_KEYS)
    resto = pontos - 6 * touchdowns - soma.get('kickingExtraMade', 0) - 3 * soma.get('kickingFgMade', 0)
    # O que sobra são conversões de 2 pontos, uma por touchdown sem chute extra.
    # Safety também vale 2 e cai aqui: sem touchdown pra explicar, recusa.
    conversoes = touchdowns - soma.get('kickingExtraAttempts', 0)
    return conversoes >= 0 and resto >= 0 and resto % 2 == 0 and resto // 2 <= conversoes


CATEGORIA_CS = 1572


def normalize_cs_rounds(payload: Any, mapas: list[dict]) -> list[dict]:
    """-> rounds de cada mapa ([{'home': 13, 'away': 7}, ...]) ou [] se não
    baterem com os mapas do placar. Só Counter-Strike: no Dota e no LoL o número
    de cada jogo é de abates, não de rounds."""
    jogos = block(payload).get('games')
    if not isinstance(jogos, list):
        return []
    feitos = [j for j in jogos if isinstance(j, dict) and block(j.get('status')).get('type') == 'finished']
    if len(feitos) != len(mapas):
        return []
    feitos.sort(key=lambda j: count(j.get('startTimestamp')) or 0)
    rounds = []
    for jogo, mapa in zip(feitos, mapas):
        casa, fora = count(block(jogo.get('homeScore')).get('display')), count(block(jogo.get('awayScore')).get('display'))
        if casa is None or fora is None or casa == fora or max(casa, fora) < 13 or (casa > fora) != (mapa['home'] > mapa['away']):
            return []
        rounds.append({'home': casa, 'away': fora})
    return rounds


@dataclass(frozen=True)
class FactsConfig:
    """Quais dos 3 GETs extras fazer. Vem de scanner_tournaments (tela
    /admin/scanner); o padrão, tudo ligado, é o comportamento de antes da tela."""
    statistics: bool = True
    incidents: bool = True
    lineups: bool = True


TUDO = FactsConfig()


class AdditionalFactsCollector(Protocol):
    async def collect(self, external_id: str, gols: int | None = None,
                      config: FactsConfig = TUDO) -> dict:
        """Retorna snapshots normalizados por capacidade, com completude explícita."""
        ...


class UnverifiedFactsCollector:
    """Coleta desligada (FATOS=0): nenhuma requisição e nenhuma estatística inventada."""
    async def collect(self, external_id: str, gols: int | None = None,
                      config: FactsConfig = TUDO) -> dict:
        return {}

    async def collect_basketball(self, external_id: str, pontos: int | None = None,
                                 config: FactsConfig = TUDO) -> dict:
        return {}

    async def collect_american_football(self, external_id: str, placar: tuple[int, int] | None = None,
                                        config: FactsConfig = TUDO) -> dict:
        return {}

    async def collect_cs_rounds(self, external_id: str, mapas: list[dict],
                                config: FactsConfig = TUDO) -> dict:
        return {}


class SofascoreFactsCollector:
    """Junta os três payloads extras num único bloco de `facts`.

    Recebe o `fetch` do job (mesmo cliente, mesmo retry, mesmo rate limit) em
    vez de abrir conexão própria, e um `sleep` opcional pra respeitar o
    intervalo entre requests. Custo: 3 GETs por evento além do placar.

    Capacidade que falhar sai de fora do dicionário — o mercado dela fica em
    "sem proposta" e o resto do lote continua liquidando normalmente.
    """

    def __init__(self, fetch, sleep=None, log=None):
        self._fetch = fetch
        self._sleep = sleep
        self._log = log
        # Acumula entre eventos pra virar um resumo no fim da rodada, em vez de
        # repetir a mesma chave desconhecida 300 vezes no log.
        self.desconhecidas: set[str] = set()

    async def _get(self, path: str) -> Any:
        dados = await self._fetch(path)
        if self._sleep is not None:
            await self._sleep()
        return dados

    async def collect(self, external_id: str, gols: int | None = None,
                      config: FactsConfig = TUDO) -> dict:
        facts: dict = {}
        novas: set[str] = set()

        if config.statistics:
            estatisticas = normalize_statistics(
                await self._get(f'/event/{external_id}/statistics'), novas)
            if estatisticas:
                facts['teamStats'] = estatisticas

        # Lances desligado = feed incompleto: sem incidentes, sem cardPoints e
        # sem desconto de gol contra, então escalação com gol contra é recusada.
        # Fica sem proposta; nunca liquida errado.
        feed = await self._get(f'/event/{external_id}/incidents') if config.incidents else None
        incidentes = normalize_incidents(feed, novas)
        if incidentes['complete']:
            facts['incidents'] = incidentes
            if facts.get('teamStats'):
                facts['teamStats'] = corrigir_amarelos(facts['teamStats'], feed)
            pontos = normalize_card_points(feed)
            if pontos:
                facts.setdefault('teamStats', []).extend(pontos)

        # Gol contra não aparece na súmula de nenhum jogador: descontar antes de
        # reconciliar. Só com o feed íntegro — feed suspeito não afrouxa a trava.
        esperados = gols
        if esperados is not None and incidentes['complete']:
            esperados -= contar_gols_contra(feed)
        if config.lineups:
            jogadores = normalize_lineups(await self._get(f'/event/{external_id}/lineups'), esperados)
            if jogadores['complete']:
                # Cartão do jogador vem dos lances: só com o feed completo, que
                # é o que prova o zero de quem não levou cartão.
                pontos = player_card_points(feed) if incidentes['complete'] else None
                if pontos is not None:
                    jogaram = {i['participantId']: i['name'] for i in jogadores['items']}
                    jogadores['items'] += [
                        {'scope': 'REGULATION', 'name': nome, 'participantId': pid, 'played': True,
                         'metric': 'cards', 'value': pontos.get(pid, 0)}
                        for pid, nome in jogaram.items()
                    ]
                facts['playerStats'] = jogadores
            elif self._log is not None and jogadores['items']:
                # Tinha jogador com minuto em campo e ainda assim o snapshot foi
                # recusado: ou o mapa de chaves quebrou, ou os gols não fecharam.
                self._log(f'{external_id}: escalação recusada na reconciliação')

        # Sem log por evento: o provider manda ~40 campos que o motor não usa
        # (passes, xG, duelos), e a primeira rodada real virou uma linha de 40
        # nomes a cada jogo. O resumo único no fim do results.py basta.
        self.desconhecidas |= novas
        return facts

    async def collect_basketball(self, external_id: str, pontos: int | None = None,
                                 config: FactsConfig = TUDO) -> dict:
        """Basquete: só o /lineups (1 GET). Os mercados de time saem do placar;
        estatística de time e lances não têm mercado de basquete que os use."""
        if not config.lineups:
            return {}
        jogadores = normalize_basketball_lineups(
            await self._get(f'/event/{external_id}/lineups'), pontos)
        if jogadores['complete']:
            return {'playerStats': jogadores}
        if self._log is not None and jogadores['items']:
            self._log(f'{external_id}: escalação de basquete recusada na reconciliação')
        return {}

    async def collect_american_football(self, external_id: str, placar: tuple[int, int] | None = None,
                                        config: FactsConfig = TUDO) -> dict:
        """Futebol americano: só o /lineups (1 GET), como no basquete."""
        if not config.lineups:
            return {}
        jogadores = normalize_american_football_lineups(
            await self._get(f'/event/{external_id}/lineups'), placar)
        return {'playerStats': jogadores} if jogadores['complete'] else {}

    async def collect_cs_rounds(self, external_id: str, mapas: list[dict],
                                config: FactsConfig = TUDO) -> dict:
        """Counter-Strike: rounds de cada mapa (1 GET), pros mercados "mapa N"."""
        if not config.statistics:
            return {}
        rounds = normalize_cs_rounds(await self._get(f'/event/{external_id}/esports-games'), mapas)
        return {'rounds': rounds} if rounds else {}
