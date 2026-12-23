import asyncio
import itertools
import unittest
from settlement_adapter import (
    normalize_basketball_lineups,
    FactsConfig,
    contar_gols_contra,
    corrigir_amarelos,
    normalize_card_points,
    player_card_points,
    SofascoreFactsCollector,
    UnverifiedFactsCollector,
    normalize_event,
    normalize_incidents,
    normalize_lineups,
    normalize_statistics,
)


def event(home=None, away=None, sport='Football', status='finished'):
    return {'status': {'type': status}, 'tournament': {'category': {'sport': {'name': sport}}},
            'homeScore': home or {}, 'awayScore': away or {}}


def stats(period='ALL', items=None):
    return {'statistics': [{'period': period, 'groups': [{'statisticsItems': items or []}]}]}


def item(key, home, away, name=None):
    return {'key': key, 'name': name or key, 'home': home, 'away': away}


def gol(time, is_home=True, classe='regular'):
    return {'incidentType': 'goal', 'incidentClass': classe, 'time': time, 'isHome': is_home}


def jogador(nome, ident, minutos=90, **estatisticas):
    return {'player': {'name': nome, 'id': ident},
            'statistics': {'minutesPlayed': minutos, **estatisticas}}


class AdapterTests(unittest.TestCase):
    def test_regulation_and_periods(self):
        r = normalize_event(event({'normaltime': 2, 'current': 3, 'period1': 1, 'period2': 1},
                                  {'normaltime': 1, 'current': 2, 'period1': 0, 'period2': 1}))
        self.assertEqual((r['home'], r['away']), (2, 1))
        self.assertEqual(r['facts']['periods']['FIRST_HALF'], {'home': 1, 'away': 0})

    def test_current_is_never_regulation(self):
        r = normalize_event(event({'current': 3}, {'current': 2}))
        self.assertIsNone(r['home'])
        self.assertEqual(r['score_scope'], 'UNKNOWN')

    def test_missing_invalid_and_other_sport(self):
        for value in [None, True, -1, 1.5, '2']:
            self.assertIsNone(normalize_event(event({'normaltime': value}, {'normaltime': 1}))['home'])
        self.assertIsNone(normalize_event(event({'normaltime': 2}, {'normaltime': 1}, 'Basketball'))['home'])

    def test_qualified_side_uses_aggregate_or_single_match(self):
        volta = {**event({'normaltime': 3, 'penalties': 3}, {'normaltime': 2, 'penalties': 4}),
                 'winnerCode': 1, 'aggregatedWinnerCode': 2, 'cupMatchesInRound': 2}
        self.assertEqual(normalize_event(volta)['facts']['qualified'], 'AWAY')  # ganhou o jogo e caiu
        unico_penaltis = {**event({'normaltime': 1, 'penalties': 5}, {'normaltime': 1, 'penalties': 4}),
                          'winnerCode': 1, 'cupMatchesInRound': 1}
        self.assertEqual(normalize_event(unico_penaltis)['facts']['qualified'], 'HOME')
        ida = {**event({'normaltime': 2}, {'normaltime': 0}), 'winnerCode': 1, 'cupMatchesInRound': 2}
        self.assertNotIn('qualified', normalize_event(ida)['facts'])
        liga = {**event({'normaltime': 2}, {'normaltime': 0}), 'winnerCode': 1}
        self.assertNotIn('qualified', normalize_event(liga)['facts'])

    def test_zero_is_valid_but_periods_must_reconcile(self):
        r = normalize_event(event({'normaltime': 0, 'period1': 1, 'period2': 0}, {'normaltime': 0, 'period1': 0, 'period2': 0}))
        self.assertEqual(r['home'], 0)
        self.assertEqual(r['facts'], {})

    def test_partial_unfinished_and_cancelled(self):
        self.assertIsNone(normalize_event(event(status='inprogress')))
        self.assertIsNone(normalize_event(event(status='canceled'))['home'])
        self.assertEqual(normalize_event(event({'normaltime': 1, 'period1': 1}, {'normaltime': 0}))['facts'], {})

    def test_unverified_collectors_do_not_invent_data(self):
        self.assertEqual(asyncio.run(UnverifiedFactsCollector().collect('123')), {})


class StatisticsTests(unittest.TestCase):
    def test_maps_known_keys_and_scopes(self):
        linhas = normalize_statistics({'statistics': [
            {'period': 'ALL', 'groups': [{'statisticsItems': [
                item('cornerKicks', 6, 3), item('shotsOnGoal', '4', '2'), item('totalShotsOnGoal', 12, 9)]}]},
            {'period': '1ST', 'groups': [{'statisticsItems': [item('cornerKicks', 2, 1)]}]},
        ]})
        self.assertIn({'scope': 'REGULATION', 'metric': 'corners', 'home': 6, 'away': 3}, linhas)
        self.assertIn({'scope': 'REGULATION', 'metric': 'shotsOnTarget', 'home': 4, 'away': 2}, linhas)
        self.assertIn({'scope': 'REGULATION', 'metric': 'shots', 'home': 12, 'away': 9}, linhas)
        self.assertIn({'scope': 'FIRST_HALF', 'metric': 'corners', 'home': 2, 'away': 1}, linhas)

    def test_falls_back_to_the_label_when_there_is_no_key(self):
        linhas = normalize_statistics(stats(items=[{'name': 'Corner kicks', 'home': 5, 'away': 5}]))
        self.assertEqual(linhas, [{'scope': 'REGULATION', 'metric': 'corners', 'home': 5, 'away': 5}])

    def test_unknown_metric_and_non_integer_values_are_dropped(self):
        # Posse ("55%"), precisão ("12/20 (60%)") e chave desconhecida não viram
        # número: adivinhar aqui liquidaria aposta com o dado errado.
        linhas = normalize_statistics(stats(items=[
            item('ballPossession', '55%', '45%'), item('cornerKicks', '6', 'n/d'),
            item('chaveNovaDoProvider', 3, 1)]))
        self.assertEqual(linhas, [])

    def test_conflicting_duplicate_drops_the_metric(self):
        linhas = normalize_statistics({'statistics': [{'period': 'ALL', 'groups': [
            {'statisticsItems': [item('cornerKicks', 6, 3)]},
            {'statisticsItems': [item('cornerKicks', 7, 3)]}]}]})
        self.assertEqual(linhas, [])

    def test_statistics_never_emit_total_cards(self):
        # redCards some do payload quando é zero; total de cartões vem do feed
        # de incidentes (normalize_card_points), nunca daqui.
        linhas = normalize_statistics(stats(items=[item('yellowCards', 3, 2), item('redCards', 1, 0)]))
        self.assertEqual([l['metric'] for l in linhas], ['yellowCards'])

    def test_garbage_payload(self):
        for payload in [None, {}, {'statistics': 'x'}, {'statistics': [{'period': 'AET'}]}]:
            self.assertEqual(normalize_statistics(payload), [])


class IncidentsTests(unittest.TestCase):
    def test_chronological_sequence_from_the_reversed_feed(self):
        # O provider devolve do mais recente pro mais antigo.
        feed = normalize_incidents({'incidents': [gol(70, False), gol(30), gol(12)]})
        regulacao = [i for i in feed['items'] if i['scope'] == 'REGULATION']
        self.assertEqual([(i['side'], i['sequence']) for i in regulacao],
                         [('HOME', 1), ('HOME', 2), ('AWAY', 3)])

    def test_each_goal_also_lands_on_its_half(self):
        feed = normalize_incidents({'incidents': [gol(70, False), gol(12)]})
        por_escopo = {(i['scope'], i['side']) for i in feed['items']}
        self.assertEqual(por_escopo, {('REGULATION', 'HOME'), ('FIRST_HALF', 'HOME'),
                                      ('REGULATION', 'AWAY'), ('SECOND_HALF', 'AWAY')})

    def test_penalty_goal_counts_as_goal_and_as_penalty(self):
        feed = normalize_incidents({'incidents': [gol(55, True, 'penalty')]})
        tipos = {i['type'] for i in feed['items']}
        self.assertEqual(tipos, {'GOAL', 'PENALTY_AWARDED'})

    def test_missed_penalty_and_red_card(self):
        feed = normalize_incidents({'incidents': [
            {'incidentType': 'inGamePenalty', 'incidentClass': 'missed', 'time': 20, 'isHome': True},
            {'incidentType': 'card', 'incidentClass': 'yellowRed', 'time': 80, 'isHome': False},
            {'incidentType': 'card', 'incidentClass': 'yellow', 'time': 10, 'isHome': True}]})
        self.assertEqual({i['type'] for i in feed['items']}, {'PENALTY_AWARDED', 'RED_CARD'})

    def test_extra_time_goal_is_left_out_of_regulation(self):
        # O placar que temos é o de 90 minutos; incluir gol da prorrogação
        # quebraria a reconciliação e nenhum mercado de gol liquidaria.
        feed = normalize_incidents({'incidents': [gol(103), gol(30)]})
        self.assertEqual(len([i for i in feed['items'] if i['scope'] == 'REGULATION']), 1)

    def test_unknown_type_marks_the_feed_incomplete(self):
        feed = normalize_incidents({'incidents': [gol(30), {'incidentType': 'lanceNovo', 'time': 40, 'isHome': True}]})
        self.assertFalse(feed['complete'])
        self.assertEqual(feed['items'], [])

    def test_known_noise_keeps_the_feed_complete(self):
        feed = normalize_incidents({'incidents': [
            {'incidentType': 'period', 'text': 'HT', 'time': 45},
            {'incidentType': 'substitution', 'time': 60, 'isHome': True}, gol(30)]})
        self.assertTrue(feed['complete'])
        self.assertEqual(len([i for i in feed['items'] if i['type'] == 'GOAL']), 2)

    def test_garbage_payload(self):
        for payload in [None, {}, {'incidents': 'x'}]:
            self.assertEqual(normalize_incidents(payload), {'complete': False, 'items': []})


class LineupsTests(unittest.TestCase):
    def base(self, **kwargs):
        return {'confirmed': True,
                'home': {'players': [jogador('Pedro', 7, goals=1, goalAssist=1,
                                             totalShots=4, onTargetScoringAttempt=2)]},
                'away': {'players': [jogador('Rony', 11, goals=0, goalAssist=0,
                                             totalShots=0, onTargetScoringAttempt=0)]}, **kwargs}

    def test_metrics_of_a_player_who_played(self):
        items = normalize_lineups(self.base())['items']
        pedro = {i['metric']: i['value'] for i in items if i['name'] == 'Pedro'}
        self.assertEqual(pedro, {'goals': 1, 'assists': 1, 'shots': 4, 'shotsOnTarget': 2})
        self.assertTrue(all(i['played'] and i['scope'] == 'REGULATION' for i in items))
        self.assertEqual({i['participantId'] for i in items if i['name'] == 'Pedro'}, {'7'})

    def test_absent_stat_is_zero_only_because_the_snapshot_is_complete(self):
        rony = {i['metric']: i['value'] for i in normalize_lineups(self.base())['items'] if i['name'] == 'Rony'}
        self.assertEqual(rony, {'goals': 0, 'assists': 0, 'shots': 0, 'shotsOnTarget': 0})

    def test_fouls_saves_and_tackles(self):
        payload = self.base()
        payload['home']['players'][0]['statistics'].update(fouls=2, wasFouled=3, totalTackle=1)
        payload['away']['players'][0]['statistics'].update(saves=4)
        items = normalize_lineups(payload)['items']
        pedro = {i['metric']: i['value'] for i in items if i['name'] == 'Pedro'}
        rony = {i['metric']: i['value'] for i in items if i['name'] == 'Rony'}
        self.assertEqual((pedro['fouls'], pedro['foulsSuffered'], pedro['tackles'], pedro['saves']), (2, 3, 1, 0))
        self.assertEqual((rony['fouls'], rony['saves']), (0, 4))

    def test_unconfirmed_lineup_proves_nothing(self):
        feed = normalize_lineups(self.base(confirmed=False))
        self.assertEqual(feed, {'complete': False, 'items': []})

    def test_bench_player_is_not_counted_as_zero(self):
        payload = self.base()
        payload['home']['players'].append({'player': {'name': 'Reserva', 'id': 99}, 'statistics': {}})
        nomes = {i['name'] for i in normalize_lineups(payload)['items']}
        self.assertNotIn('Reserva', nomes)

    def test_broken_entry_invalidates_the_snapshot(self):
        payload = self.base()
        payload['away']['players'].append({'player': {'name': '', 'id': None}})
        self.assertEqual(normalize_lineups(payload), {'complete': False, 'items': []})

    def test_garbage_payload(self):
        for payload in [None, {}, {'confirmed': True, 'home': {}}]:
            self.assertEqual(normalize_lineups(payload), {'complete': False, 'items': []})


class CollectorTests(unittest.TestCase):
    def test_collects_the_three_capabilities(self):
        respostas = {
            '/event/1/statistics': stats(items=[item('cornerKicks', 6, 3)]),
            '/event/1/incidents': {'incidents': [gol(30)]},
            '/event/1/lineups': {'confirmed': True, 'home': {'players': [jogador('Pedro', 7, goals=1)]},
                                 'away': {'players': []}},
        }
        chamadas: list[str] = []

        async def fetch(path):
            chamadas.append(path)
            return respostas.get(path)

        facts = asyncio.run(SofascoreFactsCollector(fetch).collect('1'))
        self.assertEqual(sorted(facts), ['incidents', 'playerStats', 'teamStats'])
        self.assertEqual(len(chamadas), 3)

    def test_one_capability_failing_does_not_take_the_others(self):
        async def fetch(path):
            return {'incidents': [gol(30)]} if path.endswith('/incidents') else None

        facts = asyncio.run(SofascoreFactsCollector(fetch).collect('1'))
        # teamStats aqui é só o cardPoints zerado: o feed completo prova que não
        # houve cartão, mesmo com statistics e escalação fora do ar.
        self.assertEqual(sorted(facts), ['incidents', 'teamStats'])
        self.assertEqual({s['metric'] for s in facts['teamStats']}, {'cardPoints'})

    def test_config_decides_exactly_which_gets_happen(self):
        # As 8 combinações da tela /admin/scanner: GET desligado não sai.
        for flags in itertools.product((True, False), repeat=3):
            with self.subTest(flags=flags):
                chamadas: list[str] = []

                async def fetch(path):
                    chamadas.append(path)
                    return None

                asyncio.run(SofascoreFactsCollector(fetch).collect('1', 0, FactsConfig(*flags)))
                esperadas = [f'/event/1/{nome}' for nome, ligado in
                             zip(('statistics', 'incidents', 'lineups'), flags) if ligado]
                self.assertEqual(chamadas, esperadas)

    def test_incidents_off_refuses_lineups_with_own_goal(self):
        # Regra de segurança: sem lances não há como descontar o gol contra, e
        # a escalação (1 gol de jogador, placar 2) tem que ser recusada.
        async def fetch(path):
            if path.endswith('/lineups'):
                return {'confirmed': True, 'away': {'players': []},
                        'home': {'players': [jogador('Mbappe', 7, goals=1)]}}
            return {'incidents': [gol(25, False, 'ownGoal'), gol(33, False)]}

        facts = asyncio.run(SofascoreFactsCollector(fetch).collect(
            '1', 2, FactsConfig(incidents=False)))
        self.assertNotIn('playerStats', facts)

    def test_incidents_off_has_no_card_points(self):
        async def fetch(path):
            if path.endswith('/statistics'):
                return stats(items=[item('cornerKicks', 6, 3)])
            return {'incidents': [gol(30), cartao(40, 'red', False, 2)]}

        facts = asyncio.run(SofascoreFactsCollector(fetch).collect(
            '1', None, FactsConfig(incidents=False)))
        self.assertNotIn('incidents', facts)
        self.assertEqual({s['metric'] for s in facts['teamStats']}, {'corners'})


if __name__ == '__main__':
    unittest.main()


class MapaDeChavesTests(unittest.TestCase):
    """As travas contra o provider renomear campo sem ninguém perceber."""

    def test_reports_unmapped_statistic_keys(self):
        desconhecidas: set = set()
        normalize_statistics(stats(items=[
            item('cornerKicks', 6, 3), item('expectedGoals', 2, 1), item('bigChances', 4, 2)]), desconhecidas)
        self.assertEqual(desconhecidas, {'expectedGoals', 'bigChances'})

    def test_reports_unknown_incident_types(self):
        desconhecidos: set = set()
        normalize_incidents({'incidents': [gol(30), {'incidentType': 'lanceNovo', 'time': 40, 'isHome': True}]},
                            desconhecidos)
        self.assertEqual(desconhecidos, {'lancenovo'})

    def test_renamed_player_keys_do_not_settle_as_zero(self):
        # O caso perigoso: escalação confirmada, jogadores em campo, e o mapa
        # inteiro errado. Sem a trava, todo mundo sairia com 0 assistência e
        # "jogador dar assistência" viraria aposta PERDIDA.
        payload = {'confirmed': True, 'away': {'players': []},
                   'home': {'players': [{'player': {'name': 'Pedro', 'id': 7},
                                         'statistics': {'minutesPlayed': 90, 'chaveNova': 2}}]}}
        self.assertEqual(normalize_lineups(payload), {'complete': False, 'items': []})

    def test_player_goals_must_reconcile_with_the_score(self):
        um_gol = {'confirmed': True, 'away': {'players': []},
                  'home': {'players': [jogador('Pedro', 7, goals=1)]}}
        self.assertTrue(normalize_lineups(um_gol, 1)['complete'])
        # Placar diz 3 gols e a súmula só credita 1 (gol contra, por exemplo):
        # o snapshot não prova nada sobre quem marcou.
        self.assertFalse(normalize_lineups(um_gol, 3)['complete'])

    def test_own_goals_are_discounted_from_the_expected_total(self):
        # Elche 2x3 Real Madrid (evento 16416342): 5 gols no placar, 4 creditados
        # a jogadores — o quinto foi contra. Sem descontar, a escalação inteira
        # era recusada e "Mbappé marcar gol" ficava sem proposta.
        self.assertEqual(contar_gols_contra({'incidents': [gol(25, False, 'ownGoal'), gol(33, False)]}), 1)
        # Gol contra na prorrogação não conta: o placar de referência é o tempo normal.
        self.assertEqual(contar_gols_contra({'incidents': [gol(105, True, 'ownGoal')]}), 0)
        self.assertEqual(contar_gols_contra(None), 0)

    def test_collector_reconciles_lineups_using_own_goals(self):
        async def fetch(path):
            if path.endswith('/incidents'):
                return {'incidents': [gol(25, False, 'ownGoal'), gol(33, False)]}
            if path.endswith('/lineups'):
                return {'confirmed': True, 'away': {'players': []},
                        'home': {'players': [jogador('Mbappe', 7, goals=1)]}}
            return None

        facts = asyncio.run(SofascoreFactsCollector(fetch).collect('1', 2))
        self.assertTrue(facts['playerStats']['complete'])

    def test_collector_accumulates_unknown_fields_across_events(self):
        async def fetch(path):
            if path.endswith('/statistics'):
                return stats(items=[item('expectedGoals', 2, 1)])
            return None

        coletor = SofascoreFactsCollector(fetch)
        asyncio.run(coletor.collect('1'))
        asyncio.run(coletor.collect('2'))
        self.assertEqual(coletor.desconhecidas, {'expectedGoals'})


class MetricaAusenteTests(unittest.TestCase):
    """O bug que passou: 3 chaves certas e uma errada davam zero silencioso."""

    def test_metric_absent_from_every_player_is_not_emitted(self):
        # Foi exatamente isto com totalShots: as outras chaves existiam, o
        # snapshot era aceito, e "total de chutes do jogador" saía zerado —
        # liquidando como PERDIDA uma aposta que o jogador tinha ganho.
        payload = {'confirmed': True, 'away': {'players': []},
                   'home': {'players': [jogador('Pedro', 7, goals=1, goalAssist=1,
                                                onTargetScoringAttempt=2)]}}
        feed = normalize_lineups(payload, 1)
        self.assertTrue(feed['complete'])
        self.assertEqual(sorted({i['metric'] for i in feed['items']}),
                         ['assists', 'goals', 'shotsOnTarget'])

    def test_zero_from_the_provider_is_not_absence(self):
        # Chave presente com 0 conta como vista: o provider manda goalAssist: 0
        # explicitamente, e aí "não deu assistência" é fato, não silêncio.
        payload = {'confirmed': True, 'away': {'players': []},
                   'home': {'players': [jogador('Pedro', 7, goals=1, goalAssist=0)]}}
        feed = normalize_lineups(payload, 1)
        assists = [i for i in feed['items'] if i['metric'] == 'assists']
        self.assertEqual([i['value'] for i in assists], [0])

    def test_old_and_new_shot_keys_do_not_add_up(self):
        payload = {'confirmed': True, 'away': {'players': []},
                   'home': {'players': [jogador('Pedro', 7, goals=1, totalShots=4,
                                                totalScoringAttempt=4)]}}
        chutes = [i for i in normalize_lineups(payload, 1)['items'] if i['metric'] == 'shots']
        self.assertEqual([i['value'] for i in chutes], [4])


def cartao(time, classe, is_home=True, player_id=1, **extra):
    return {'incidentType': 'card', 'incidentClass': classe, 'time': time, 'isHome': is_home,
            'player': {'id': player_id, 'name': f'jogador {player_id}'}, 'rescinded': False, **extra}


class CardPointsTests(unittest.TestCase):
    """Regra da casa: amarelo 1, vermelho 2."""

    def pontos(self, lances, escopo='REGULATION'):
        linhas = normalize_card_points({'incidents': lances})
        return next(((l['home'], l['away']) for l in linhas if l['scope'] == escopo), None)

    def test_red_counts_two(self):
        # Coritiba x Athletico (15235476): 3 amarelos + 1 vermelho em casa,
        # 4 amarelos fora -> 5 x 4.
        lances = [cartao(28, 'yellow', True, 1), cartao(45, 'yellow', True, 2), cartao(45, 'yellow', True, 3),
                  cartao(45, 'red', True, 4), cartao(34, 'yellow', False, 5), cartao(43, 'yellow', False, 6),
                  cartao(45, 'yellow', False, 7), cartao(90, 'yellow', False, 8)]
        self.assertEqual(self.pontos(lances), (5, 4))
        self.assertEqual(self.pontos(lances, 'FIRST_HALF'), (5, 3))
        self.assertEqual(self.pontos(lances, 'SECOND_HALF'), (0, 1))

    def test_second_yellow_is_one_plus_two(self):
        self.assertEqual(self.pontos([cartao(30, 'yellow', True, 9), cartao(70, 'yellowRed', True, 9)]), (3, 0))

    def test_zero_is_proven_by_the_feed(self):
        self.assertEqual(self.pontos([gol(30)]), (0, 0))

    def test_rescinded_card_does_not_count(self):
        self.assertEqual(self.pontos([cartao(30, 'red', True, 1, rescinded=True), cartao(50, 'yellow', False, 2)]), (0, 1))

    def test_extra_time_card_does_not_count(self):
        self.assertEqual(self.pontos([cartao(105, 'red', True, 1), cartao(50, 'yellow', True, 2)]), (1, 0))

    def test_card_without_owner_makes_count_unknown(self):
        sem_dono = {'incidentType': 'card', 'incidentClass': 'yellow', 'time': 60, 'isHome': True}
        self.assertEqual(normalize_card_points({'incidents': [cartao(30, 'yellow'), sem_dono]}), [])

    def test_manager_card_never_counts(self):
        for minuto in (-5, 60):
            tecnico = {'incidentType': 'card', 'incidentClass': 'yellow', 'time': minuto, 'benchTime': 60,
                       'isHome': True, 'manager': {'id': 3}}
            self.assertEqual(self.pontos([cartao(30, 'yellow'), tecnico]), (1, 0))

    def test_bench_card_does_not_count(self):
        # Inter x Lazio (17267085): Floriani Mussolini saiu aos 85 e levou o
        # amarelo no banco aos 88. Quem levou em campo e saiu depois conta.
        lances = [cartao(88, 'yellow', True, 1), cartao(70, 'yellow', False, 2), cartao(27, 'yellow', True, 3),
                  cartao(-5, 'yellow', False, 4, benchTime=88),
                  {'incidentType': 'substitution', 'time': 75, 'isHome': False, 'playerOut': {'id': 2}}]
        self.assertEqual(self.pontos(lances), (2, 1))
        self.assertEqual(player_card_points({'incidents': lances}), {'1': 1, '2': 1, '3': 1})

    def test_negative_minute_without_bench_mark_is_unknown(self):
        self.assertEqual(normalize_card_points({'incidents': [cartao(-5, 'yellow')]}), [])

    def test_bench_red_keeps_the_feed_complete_and_is_not_a_red_card(self):
        feed = normalize_incidents({'incidents': [gol(30), cartao(-5, 'red', benchTime=80)]})
        self.assertTrue(feed['complete'])
        self.assertEqual({i['type'] for i in feed['items']}, {'GOAL'})

    def test_yellow_cards_drop_the_bench_one(self):
        linhas = [{'scope': 'REGULATION', 'metric': 'yellowCards', 'home': 1, 'away': 1},
                  {'scope': 'REGULATION', 'metric': 'corners', 'home': 7, 'away': 4}]
        em_campo, banco = cartao(20, 'yellow', True, 1), cartao(-5, 'yellow', False, 2, benchTime=88)
        self.assertEqual(corrigir_amarelos(linhas, {'incidents': [em_campo]}), linhas)
        novas = {(l['scope'], l['metric']): (l['home'], l['away'])
                 for l in corrigir_amarelos(linhas, {'incidents': [em_campo, banco]})}
        self.assertEqual(novas, {('REGULATION', 'corners'): (7, 4), ('REGULATION', 'yellowCards'): (1, 0),
                                 ('FIRST_HALF', 'yellowCards'): (1, 0), ('SECOND_HALF', 'yellowCards'): (0, 0)})
        segundo = cartao(70, 'yellowRed', True, 1)
        self.assertEqual(corrigir_amarelos(linhas, {'incidents': [em_campo, segundo, banco]}), linhas[1:])

    def test_unknown_class_makes_count_unknown(self):
        self.assertEqual(normalize_card_points({'incidents': [cartao(30, 'orange')]}), [])

    def test_second_yellow_registered_twice_is_ambiguous(self):
        lances = [cartao(20, 'yellow', True, 9), cartao(60, 'yellow', True, 9), cartao(60, 'yellowRed', True, 9)]
        self.assertEqual(normalize_card_points({'incidents': lances}), [])

    def test_player_card_points_follow_the_house_rule(self):
        lances = [cartao(20, 'yellow', True, 9), cartao(70, 'yellowRed', True, 9),
                  cartao(55, 'red', False, 4), cartao(30, 'yellow', False, 5, rescinded=True),
                  cartao(100, 'yellow', False, 6)]  # prorrogação: fora
        self.assertEqual(player_card_points({'incidents': lances}), {'9': 3, '4': 2})
        self.assertIsNone(player_card_points({'incidents': [cartao(20, 'yellow', True, None)]}))

    def test_collector_gives_every_player_who_played_a_card_count(self):
        async def fetch(path):
            if path.endswith('/incidents'):
                return {'incidents': [gol(30), cartao(40, 'red', False, 2)]}
            if path.endswith('/lineups'):
                return {'confirmed': True,
                        'home': {'players': [jogador('Pedro', 7, goals=1)]},
                        'away': {'players': [jogador('Ze', 2)]}}
            return None

        facts = asyncio.run(SofascoreFactsCollector(fetch).collect('1', 1))
        cards = {i['name']: i['value'] for i in facts['playerStats']['items'] if i['metric'] == 'cards'}
        # Zero do Pedro é afirmado porque o feed de lances está completo.
        self.assertEqual(cards, {'Pedro': 0, 'Ze': 2})

        sem_lances = asyncio.run(SofascoreFactsCollector(fetch).collect('1', 1, FactsConfig(incidents=False)))
        self.assertNotIn('cards', {i['metric'] for i in sem_lances.get('playerStats', {}).get('items', [])})

    def test_collector_adds_card_points_only_with_complete_feed(self):
        async def completo(path):
            return {'incidents': [gol(30), cartao(40, 'red', False, 2)]} if path.endswith('/incidents') else None

        async def incompleto(path):
            if path.endswith('/incidents'):
                return {'incidents': [cartao(40, 'red', False, 2), {'incidentType': 'lanceNovo', 'time': 50, 'isHome': True}]}
            return None

        facts = asyncio.run(SofascoreFactsCollector(completo).collect('1'))
        self.assertIn({'scope': 'REGULATION', 'metric': 'cardPoints', 'home': 0, 'away': 2}, facts['teamStats'])
        self.assertNotIn('teamStats', asyncio.run(SofascoreFactsCollector(incompleto).collect('1')))


def quartos(q, ot=None):
    placar = {f'period{i + 1}': v for i, v in enumerate(q)}
    placar['normaltime'] = sum(q)
    placar['current'] = sum(q) + (ot or 0)
    if ot is not None:
        placar['overtime'] = ot
    return placar


def cestinha(nome, ident, segundos=1500, **estatisticas):
    return {'player': {'name': nome, 'id': ident},
            'statistics': {'secondsPlayed': segundos, **estatisticas}}


class BasketballTests(unittest.TestCase):
    # Formato conferido em 2026-12-07 contra Knicks x Wizards e Raptors x Knicks (OT).
    def test_placar_do_jogo_inteiro_com_prorrogacao(self):
        r = normalize_event(event(quartos([17, 26, 31, 21], 13), quartos([23, 24, 20, 28], 17), 'Basketball'))
        self.assertEqual((r['home'], r['away'], r['score_scope']), (108, 112, 'FULL_GAME'))
        self.assertEqual(r['facts']['regulation'], {'home': 95, 'away': 95})
        self.assertTrue(r['facts']['overtime'])
        self.assertEqual(r['facts']['periods']['FIRST_HALF'], {'home': 43, 'away': 47})

    def test_sem_prorrogacao_e_ncaa_em_dois_tempos(self):
        r = normalize_event(event(quartos([25, 31, 27, 29]), quartos([29, 26, 32, 28]), 'Basketball'))
        self.assertEqual((r['home'], r['away']), (112, 115))
        self.assertFalse(r['facts']['overtime'])
        ncaa = normalize_event(event(quartos([35, 40]), quartos([30, 33]), 'Basketball'))
        self.assertEqual(ncaa['facts']['periods']['SECOND_HALF'], {'home': 40, 'away': 33})

    def test_placar_que_nao_fecha_fica_sem_placar(self):
        torto = quartos([25, 31, 27, 29]); torto['current'] = 120  # sem overtime e current != normaltime
        r = normalize_event(event(torto, quartos([29, 26, 32, 28]), 'Basketball'))
        self.assertEqual((r['home'], r['score_scope']), (None, 'UNKNOWN'))
        sem_q4 = quartos([25, 31, 27, 29]); del sem_q4['period4']
        r = normalize_event(event(sem_q4, quartos([29, 26, 32, 28]), 'Basketball'))
        self.assertEqual(r['home'], 112)
        self.assertNotIn('periods', r['facts'])  # tempos que nao fecham nao entram

    def test_escalacao_reconcilia_pontos_e_ignora_quem_nao_jogou(self):
        payload = {'confirmed': True,
                   'home': {'players': [cestinha('A', 1, points=10, rebounds=5, assists=2, threePointsMade=1),
                                        cestinha('Banco', 2, segundos=0)]},
                   'away': {'players': [cestinha('B', 3, points=8, rebounds=1, assists=0, threePointsMade=0)]}}
        r = normalize_basketball_lineups(payload, 18)
        self.assertTrue(r['complete'])
        self.assertEqual({(i['name'], i['played']) for i in r['items'] if i['name'] == 'Banco'}, {('Banco', False)})
        self.assertNotIn('steals', {i['metric'] for i in r['items']})  # chave que ninguem trouxe
        self.assertFalse(normalize_basketball_lineups(payload, 19)['complete'])
        self.assertFalse(normalize_basketball_lineups({**payload, 'confirmed': False}, 18)['complete'])

    def test_coletor_de_basquete_faz_um_get(self):
        chamadas = []

        async def fetch(path):
            chamadas.append(path)
            return {'confirmed': True, 'home': {'players': [cestinha('A', 1, points=3)]}, 'away': {'players': []}}

        facts = asyncio.run(SofascoreFactsCollector(fetch).collect_basketball('9', 3))
        self.assertEqual(chamadas, ['/event/9/lineups'])
        self.assertTrue(facts['playerStats']['complete'])
        self.assertEqual(asyncio.run(SofascoreFactsCollector(fetch).collect_basketball(
            '9', 3, FactsConfig(lineups=False))), {})

    def test_ausente_da_lista_de_desfalques_sai_como_nao_jogou(self):
        payload = {'confirmed': True,
                   'home': {'players': [cestinha('A', 1, points=4)],
                            'missingPlayers': [{'player': {'name': 'OG Anunoby', 'id': 9}, 'type': 'doubtful'}]},
                   'away': {'players': []}}
        r = normalize_basketball_lineups(payload, 4)
        self.assertIn({'scope': 'FULL_GAME', 'name': 'OG Anunoby', 'participantId': '9', 'played': False,
                       'metric': 'played', 'value': 0}, r['items'])


def periodos(pontos, overtime=None, penalties=None, normaltime=True):
    """Placar no formato do SofaScore: periodN, normaltime, overtime, penalties e current."""
    s = {f'period{i}': p for i, p in enumerate(pontos, 1)}
    if normaltime:
        s['normaltime'] = sum(pontos)
    if overtime is not None:
        s['overtime'] = overtime
    if penalties is not None:
        s['penalties'] = penalties
    s['current'] = sum(pontos) + (overtime or 0)
    return s


class HockeyHandballVolleyballTests(unittest.TestCase):
    # Formato do SofaScore (current, normaltime, periodN, overtime, penalties),
    # o mesmo do basquete. Os test_real_* copiam payloads conferidos em 2026-12-12.
    def test_real_hoquei_nos_penaltis(self):
        # NYI x COL (16550924): na NHL `penalties` e' so' o gol extra (0/1) e o current ja' soma ele.
        r = normalize_event(event(
            {'current': 1, 'display': 1, 'period1': 0, 'period2': 1, 'period3': 0, 'normaltime': 1, 'overtime': 0, 'penalties': 0},
            {'current': 2, 'display': 2, 'period1': 0, 'period2': 1, 'period3': 0, 'normaltime': 1, 'overtime': 0, 'penalties': 1},
            'Hockey'))
        self.assertEqual((r['home'], r['away']), (1, 2))
        self.assertEqual(r['facts'], {'regulation': {'home': 1, 'away': 1}, 'overtime': False, 'shootout': True})

    def test_real_hoquei_prorrogacao_e_tempo_normal(self):
        # PIT x SJS (16550917, AET) e SJS x LAK (16550950).
        r = normalize_event(event(
            {'current': 3, 'display': 3, 'period1': 1, 'period2': 0, 'period3': 1, 'normaltime': 2, 'overtime': 1},
            {'current': 2, 'display': 2, 'period1': 1, 'period2': 1, 'period3': 0, 'normaltime': 2, 'overtime': 0}, 'Hockey'))
        self.assertEqual((r['home'], r['away'], r['facts']['overtime']), (3, 2, True))
        r = normalize_event(event(
            {'current': 5, 'display': 5, 'period1': 1, 'period2': 2, 'period3': 2, 'normaltime': 5},
            {'current': 2, 'display': 2, 'period1': 1, 'period2': 1, 'period3': 0, 'normaltime': 2}, 'Hockey'))
        self.assertEqual((r['home'], r['away'], r['facts']['overtime']), (5, 2, False))

    def test_real_handebol_e_volei(self):
        # SKKP Handball Brno x HCB Karviná (16499428) e Al Ahly x VC Zhetysu (17238533).
        r = normalize_event(event({'current': 28, 'display': 28, 'period1': 12, 'period2': 16, 'normaltime': 28},
                                  {'current': 30, 'display': 30, 'period1': 15, 'period2': 15, 'normaltime': 30}, 'Handball'))
        self.assertEqual((r['home'], r['away'], r['facts']['regulation']), (28, 30, {'home': 28, 'away': 30}))
        r = normalize_event(event({'current': 1, 'display': 1, 'period1': 19, 'period2': 19, 'period3': 25, 'period4': 18, 'normaltime': 1},
                                  {'current': 3, 'display': 3, 'period1': 25, 'period2': 25, 'period3': 18, 'period4': 25, 'normaltime': 3},
                                  'Volleyball'))
        self.assertEqual((r['home'], r['away'], r['score_scope']), (1, 3, 'FULL_GAME'))

    def test_hoquei_com_prorrogacao(self):
        # San Jose Sharks 3 x 2 Los Angeles Kings: 2x2 nos 60 min, gol na prorrogacao.
        r = normalize_event(event(periodos([1, 0, 1], overtime=1), periodos([0, 2, 0], overtime=0), 'Ice Hockey'))
        self.assertEqual((r['home'], r['away'], r['score_scope']), (3, 2, 'FULL_GAME'))
        self.assertEqual(r['facts'], {'regulation': {'home': 2, 'away': 2}, 'overtime': True, 'shootout': False})

    def test_hoquei_nos_penaltis_soma_um_ao_vencedor(self):
        # Com ou sem o gol dos penaltis no current: o placar gravado e' a regra das casas.
        for extra in (0, 1):
            casa = periodos([1, 1, 0], overtime=0, penalties=2); casa['current'] += extra
            r = normalize_event(event(casa, periodos([0, 1, 1], overtime=0, penalties=1), 'Hockey'))
            self.assertEqual((r['home'], r['away']), (3, 2))
            self.assertTrue(r['facts']['shootout'])
            self.assertEqual(r['facts']['regulation'], {'home': 2, 'away': 2})

    def test_hoquei_sem_normaltime_usa_os_periodos(self):
        r = normalize_event(event(periodos([2, 1, 0], normaltime=False), periodos([0, 0, 1], normaltime=False), 'Ice Hockey'))
        self.assertEqual((r['home'], r['away']), (3, 1))
        self.assertFalse(r['facts']['overtime'])

    def test_placar_de_gols_que_nao_fecha_fica_sem_placar(self):
        torto = periodos([1, 1, 1]); torto['normaltime'] = 4
        self.assertEqual(normalize_event(event(torto, periodos([0, 0, 0]), 'Ice Hockey'))['score_scope'], 'UNKNOWN')
        current = periodos([1, 1, 1]); current['current'] = 5
        self.assertIsNone(normalize_event(event(current, periodos([0, 0, 0]), 'Ice Hockey'))['home'])
        empate = periodos([1, 1, 0], overtime=0, penalties=1)
        self.assertIsNone(normalize_event(event(empate, periodos([1, 1, 0], overtime=0, penalties=1), 'Ice Hockey'))['home'])
        self.assertIsNone(normalize_event(event(periodos([2, 1]), periodos([1, 1]), 'Ice Hockey', 'canceled'))['home'])

    def test_handebol(self):
        # Skkp Handball Brno 30 x 29 HCB Karvina.
        r = normalize_event(event(periodos([14, 16]), periodos([15, 14]), 'Handball'))
        self.assertEqual((r['home'], r['away'], r['score_scope']), (30, 29, 'FULL_GAME'))
        self.assertEqual(r['facts']['regulation'], {'home': 30, 'away': 29})
        # 7 metros: sem o +1 do hoquei; o motor deixa o "com prorrogacao" pra conferencia.
        r = normalize_event(event(periodos([15, 15], overtime=5, penalties=4), periodos([16, 14], overtime=5, penalties=3), 'Handball'))
        self.assertEqual((r['home'], r['away']), (35, 35))
        self.assertTrue(r['facts']['shootout'])

    def test_volei_grava_sets_vencidos(self):
        # Al Ahly (F) 1 x 3 Zhetysu (F).
        casa = {'current': 1, 'period1': 25, 'period2': 20, 'period3': 22, 'period4': 19}
        fora = {'current': 3, 'period1': 21, 'period2': 25, 'period3': 25, 'period4': 25}
        r = normalize_event(event(casa, fora, 'Volleyball'))
        self.assertEqual((r['home'], r['away'], r['score_scope'], r['facts']), (1, 3, 'FULL_GAME', {}))

    def test_volei_que_nao_fecha_fica_sem_placar(self):
        casa = {'current': 2, 'period1': 25, 'period2': 20, 'period3': 22, 'period4': 19}
        fora = {'current': 3, 'period1': 21, 'period2': 25, 'period3': 25, 'period4': 25}
        self.assertIsNone(normalize_event(event(casa, fora, 'Volleyball'))['home'])  # sets nao batem
        self.assertIsNone(normalize_event(event({'current': 2}, {'current': 2}, 'Volleyball'))['home'])
        self.assertEqual(normalize_event(event({'current': 3}, {'current': 0}, 'Volleyball'))['home'], 3)
