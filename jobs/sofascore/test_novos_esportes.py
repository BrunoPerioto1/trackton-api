"""Futebol americano, tênis, e-sports e lutas. Números de jogos reais do SofaScore
conferidos em 2026-12-17, com a escalação reduzida ao que cada teste precisa."""
import asyncio
import unittest

from settlement_adapter import (
    SofascoreFactsCollector,
    normalize_american_football_lineups,
    normalize_cs_rounds,
    normalize_event,
)


def event(sport, home, away, code=100, **extra):
    return {'status': {'type': 'finished', 'code': code}, 'homeScore': home, 'awayScore': away,
            'tournament': {'category': {'sport': {'name': sport}}}, **extra}


def score(current, *periodos, **extra):
    return {'current': current, **{f'period{i}': v for i, v in enumerate(periodos, 1)}, **extra}


def jogador(nome, **estatisticas):
    return {'player': {'name': nome, 'id': nome}, 'statistics': estatisticas}


def time_(*jogadores, fora=()):
    return {'players': list(jogadores),
            'missingPlayers': [{'player': {'name': n, 'id': n}, 'injuryStatus': s} for n, s in fora]}


def qb(nome='QB', completos=2, jardas=30, tds=1):
    return jogador(nome, passingAttempts=3, passingCompletions=completos, passingYards=jardas,
                   passingTouchdowns=tds, passingLongest=20, rushingAttempts=1, rushingYards=-6, rushingLongest=-6)


def wr(nome='WR', recepcoes=2, jardas=30, tds=1):
    return jogador(nome, receivingReceptions=recepcoes, receivingYards=jardas, receivingLongest=20,
                   receivingTouchdowns=tds)


def k(nome='K', extras=1, tentados=1, fg=1):
    return jogador(nome, kickingExtraMade=extras, kickingExtraAttempts=tentados, kickingFgMade=fg)


def defensor(nome='DEF', tackles=7):
    return jogador(nome, defensiveCombineTackles=tackles, defensiveAssistTackles=3)


def escalacao(casa=None, fora=None):
    padrao = (qb(), wr(), k(), defensor())
    return {'confirmed': True, 'home': casa or time_(*padrao), 'away': fora or time_(*padrao)}


def valor(r, nome, metric):
    return next((i['value'] for i in r['items'] if i['name'] == nome and i['metric'] == metric), None)


class FutebolAmericanoTests(unittest.TestCase):
    def test_placar_com_prorrogacao_e_quartos(self):
        # Commanders 22 x 19 Texans, 19 x 19 nos quatro quartos.
        r = normalize_event(event('American football', score(22, 3, 3, 7, 6, normaltime=19, overtime=3),
                                  score(19, 7, 6, 3, 3, normaltime=19, overtime=0), code=110))
        self.assertEqual((r['home'], r['away'], r['score_scope']), (22, 19, 'FULL_GAME'))
        self.assertEqual(r['facts']['regulation'], {'home': 19, 'away': 19})
        self.assertEqual(r['facts']['periods']['FIRST_HALF'], {'home': 6, 'away': 13})
        self.assertEqual(r['facts']['parts'][0], {'home': 3, 'away': 7})

    def test_numeros_que_fecham_liberam_as_metricas(self):
        # 6 (TD) + 1 (extra) + 3 (field goal) = 10 de cada lado.
        r = normalize_american_football_lineups(escalacao(), (10, 10))
        self.assertTrue(r['complete'])
        self.assertLessEqual({'receptions', 'passingYards', 'rushingYards', 'touchdowns', 'fieldGoals', 'tackles'}, set(r['metrics']))
        self.assertEqual(valor(r, 'QB', 'rushingYards'), -6)
        self.assertEqual(valor(r, 'WR', 'touchdowns'), 1)
        self.assertIsNone(valor(r, 'QB', 'touchdowns'))  # passe pra touchdown não é touchdown dele

    def test_passe_que_nao_fecha_com_recepcao_sai(self):
        casa = time_(qb(completos=3), wr(recepcoes=2), k(), defensor())
        r = normalize_american_football_lineups(escalacao(casa), (10, 10))
        self.assertNotIn('receptions', r['metrics'])
        self.assertNotIn('passingYards', r['metrics'])
        self.assertIn('touchdowns', r['metrics'])
        self.assertIsNone(valor(r, 'WR', 'receptions'))

    def test_touchdown_so_com_placar_explicado(self):
        # 8 pontos a mais sem touchdown na escalação: falta alguém.
        r = normalize_american_football_lineups(escalacao(), (18, 10))
        self.assertNotIn('touchdowns', r['metrics'])
        self.assertNotIn('fieldGoals', r['metrics'])
        # Conversão de 2 pontos no lugar do chute extra fecha: 6 + 2 + 3.
        casa = time_(qb(), wr(), k(extras=0, tentados=0), defensor())
        self.assertIn('touchdowns', normalize_american_football_lineups(escalacao(casa), (11, 10))['metrics'])

    def test_so_o_cortado_conta_como_fora_do_jogo(self):
        casa = time_(qb(), wr(), k(), defensor(), {'player': {'name': 'Sem Numero', 'id': 'x'}, 'statistics': {}},
                     fora=[('Cortado', 'out'), ('Duvida', 'questionable'), ('WR', 'injuredReserve')])
        r = normalize_american_football_lineups(escalacao(casa), (10, 10))
        self.assertEqual([i['name'] for i in r['items'] if not i['played']], ['Cortado'])
        self.assertNotIn('Sem Numero', {i['name'] for i in r['items']})

    def test_escalacao_nao_confirmada_ou_malformada(self):
        self.assertFalse(normalize_american_football_lineups({**escalacao(), 'confirmed': False}, (10, 10))['complete'])
        self.assertFalse(normalize_american_football_lineups(None, (10, 10))['complete'])


class TenisTests(unittest.TestCase):
    def test_sets_e_games(self):
        r = normalize_event(event('Tennis', score(2, 4, 6, 6), score(1, 6, 3, 4), winnerCode=1))
        self.assertEqual((r['home'], r['away'], r['score_scope']), (2, 1, 'FULL_GAME'))
        self.assertEqual(r['facts']['parts'], [{'home': 4, 'away': 6}, {'home': 6, 'away': 3}, {'home': 6, 'away': 4}])

    def test_abandono_e_wo_nao_tem_placar(self):
        for code in (91, 92):
            r = normalize_event(event('Tennis', score(1, 4, 6, 2), score(1, 6, 4, 1), code=code, winnerCode=1))
            self.assertEqual((r['home'], r['score_scope'], r['facts']), (None, 'UNKNOWN', {'interrupted': True}))

    def test_placar_que_nao_fecha(self):
        self.assertIsNone(normalize_event(event('Tennis', score(2, 4, 3), score(0, 6, 6), winnerCode=1))['home'])
        self.assertIsNone(normalize_event(event('Tennis', score(2, 6, 6), score(0, 1, 1), winnerCode=2))['home'])


class EsportsTests(unittest.TestCase):
    MAPAS = [{'home': 0, 'away': 1}, {'home': 1, 'away': 0}, {'home': 0, 'away': 1}]

    def jogos(self, *placares):
        return {'games': [{'status': {'type': 'finished'}, 'startTimestamp': i, 'homeScore': {'display': c}, 'awayScore': {'display': f}}
                          for i, (c, f) in enumerate(placares)]}

    def test_mapas(self):
        r = normalize_event(event('E-sports', score(1, 0, 1, 0, 0, 0), score(2, 1, 0, 1, 0, 0), winnerCode=2))
        self.assertEqual((r['home'], r['away'], r['facts']['parts']), (1, 2, self.MAPAS))

    def test_rounds_no_lugar_de_mapas_e_recusado(self):
        self.assertIsNone(normalize_event(event('E-sports', score(13, 13), score(7, 7), winnerCode=1))['home'])

    def test_rounds_de_cada_mapa(self):
        jogos = self.jogos((3, 13), (13, 4), (7, 13))
        self.assertEqual(normalize_cs_rounds(jogos, self.MAPAS)[0], {'home': 3, 'away': 13})
        jogos['games'].reverse()  # vale a ordem em que foram jogados
        self.assertEqual(normalize_cs_rounds(jogos, self.MAPAS)[0], {'home': 3, 'away': 13})
        self.assertEqual(normalize_cs_rounds(self.jogos((13, 3), (13, 4), (7, 13)), self.MAPAS), [])  # vencedor trocado
        self.assertEqual(normalize_cs_rounds(self.jogos((3, 13)), self.MAPAS), [])
        self.assertEqual(normalize_cs_rounds(None, self.MAPAS), [])


class LutasTests(unittest.TestCase):
    def test_vencedor_e_round(self):
        r = normalize_event(event('Mixed Martial Arts', {}, {}, winnerCode=2, winType='KO', finalRound=1))
        self.assertEqual((r['home'], r['away'], r['facts']), (0, 1, {'fight': {'round': 1, 'decision': False}}))
        r = normalize_event(event('Mixed Martial Arts', {}, {}, winnerCode=1, winType='UD', finalRound=3))
        self.assertTrue(r['facts']['fight']['decision'])

    def test_sem_resultado_nao_tem_placar(self):
        r = normalize_event(event('Mixed Martial Arts', {}, {}, winnerCode=4, winType='NC', finalRound=2))
        self.assertEqual((r['home'], r['score_scope']), (None, 'UNKNOWN'))


class ColetorTests(unittest.TestCase):
    def test_um_get_por_jogo(self):
        pedidos = []

        async def fetch(path):
            pedidos.append(path)
            return escalacao() if path.endswith('lineups') else EsportsTests().jogos((3, 13), (13, 4), (7, 13))
        coletor = SofascoreFactsCollector(fetch)
        self.assertIn('playerStats', asyncio.run(coletor.collect_american_football('1', (10, 10))))
        self.assertIn('rounds', asyncio.run(coletor.collect_cs_rounds('2', EsportsTests.MAPAS)))
        self.assertEqual(pedidos, ['/event/1/lineups', '/event/2/esports-games'])


if __name__ == '__main__':
    unittest.main()
