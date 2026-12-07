"""Traz pra sport_events os jogos que JA' aconteceram nos ultimos N dias.

O collect.py so' busca os proximos jogos (events/next). Aposta criada quando a
coleta estava parada (out-dez/2026) ficou sem vinculo, e o jogo dela nunca
entrou no cache. Este job busca events/last por competicao e grava no mesmo
sport_events; depois o workflow chama POST /settlement/rematch-cron, que refaz
o casamento das pendentes sem vinculo.

Nao apaga nada (o LIMPA fica com o collect.py). Rodar na mao, pelo workflow
sofascore-backfill.yml, quando a coleta tiver ficado parada.

    DIAS=30 DATABASE_URL=postgres://... python backfill.py
"""

from __future__ import annotations

import asyncio
import os
import time
from datetime import datetime, timedelta, timezone

import psycopg

import collect
from collect import Falha, fetch, linha, log, pausa

# NBA tem ~8 jogos por dia e 30 por pagina: 10 paginas cobrem uns 35 dias.
MAX_PAGINAS_PASSADO = 10


async def coleta_passado(client, ligas: dict[int, str], desde_ts: int) -> list[tuple]:
    linhas: dict[str, tuple] = {}
    for tid, nome in ligas.items():
        try:
            seasons = await fetch(client, f"/unique-tournament/{tid}/seasons")
            await pausa()
            if not seasons or not seasons.get("seasons"):
                continue
            # A temporada atual pode ter comecado ha poucos dias: olha tambem a
            # anterior quando a atual nao alcanca a janela.
            for season in seasons["seasons"][:2]:
                sid = season["id"]
                alcancou = False
                for page in range(MAX_PAGINAS_PASSADO):
                    data = await fetch(
                        client, f"/unique-tournament/{tid}/season/{sid}/events/last/{page}"
                    )
                    await pausa()
                    if not data or not data.get("events"):
                        break
                    evs = data["events"]
                    for ev in evs:
                        if ev.get("startTimestamp", 0) >= desde_ts:
                            linhas[str(ev["id"])] = linha(ev, nome)
                    if min(ev.get("startTimestamp", 0) for ev in evs) < desde_ts:
                        alcancou = True
                        break
                    if not data.get("hasNextPage"):
                        break
                if alcancou:
                    break
        except Falha as exc:
            collect.erros.append(f"liga {tid} ({nome}): {exc}")
        except Exception as exc:  # noqa: BLE001
            collect.erros.append(f"liga {tid} ({nome}): {exc}")
    return list(linhas.values())


async def main() -> None:
    inicio = time.time()
    dias = int(os.environ.get("DIAS") or 30)
    ligas = collect.ligas_ativas()
    if not ligas:
        log("nenhuma competicao ativa em scanner_tournaments")
        return
    desde_ts = int((datetime.now(timezone.utc) - timedelta(days=dias)).timestamp())
    client = collect.novo_client()
    linhas = await coleta_passado(client, ligas, desde_ts)
    log(
        f"{len(linhas)} jogos passados ({dias} dias) de {len(ligas)} competicoes "
        f"em {collect.requests_feitos} requests"
    )
    if linhas:
        with psycopg.connect(collect.database_url()) as conn, conn.cursor() as cur:
            cur.executemany(collect.UPSERT, linhas)
            conn.commit()
    m, s = divmod(int(time.time() - inicio), 60)
    log(f"fim em {m}m{s:02d}s, {len(collect.erros)} erros")
    for e in collect.erros:
        log(f"ERRO: {e}")


if __name__ == "__main__":
    asyncio.run(main())
