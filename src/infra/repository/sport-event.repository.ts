import { Inject, Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';

import { DATABASE_READ_CONNECTION } from '../db/db.module';
import type { Database } from '../db/database.types';
import {
  SQL_SEM_ACENTO,
  PREFIXO_BUSCA,
  type ParDeBusca,
  semAdiadosRemarcados,
  type CandidateEvent,
} from '../../bet/event-matching';

// Janela de busca em volta da aposta. O job so guarda 30 dias pra frente, e
// aposta em jogo de ontem nao existe — 1 dia pra tras cobre fuso e jogo que
// ja comecou.
const DIAS_ANTES = 1;
const DIAS_DEPOIS = 30;

// A LISTA de tips quer o contrario da criacao de aposta: mostrar tambem o
// horario de jogo que ja aconteceu. O teto e' o proprio job, que apaga o evento
// 5 dias depois do apito (RETENCAO_DIAS em jobs/sofascore/collect.py) — olhar
// mais pra tras nao acha nada, porque a linha nao existe mais. Tip mais velha
// que isso fica sem horario, e so persistindo na tip pra resolver.
export const DIAS_ANTES_RETIDOS = 5;

const DIA_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class SportEventRepository {
  constructor(
    @Inject(DATABASE_READ_CONNECTION)
    private readonly dbRead: Kysely<Database>,
  ) {}

  // Traz a janela inteira (algumas centenas de linhas) e deixa a comparacao de
  // nome pro matcher em memoria. Similaridade de string em SQL exigiria
  // pg_trgm e um indice a mais pra ganhar nada nesse volume.
  //
  // Sem filtro por esporte de proposito: a extracao escreve em portugues
  // ("Futebol") e o provider grava em ingles ("Football"). Hoje o cache so tem
  // futebol; quando tiver outro esporte, aqui entra um mapa dos dois nomes.
  //
  // pares (de paresDeBusca): so' os jogos em que um lado bate com um time do
  // confronto e o outro com o outro. Sem pares vem a janela inteira, e com a
  // agenda por pais sao ~20 mil linhas (~6 MB de trafego do Supabase), por
  // isso quem chama sempre manda. Lista vazia (texto sem time) volta vazio sem
  // ir ao banco.
  async findCandidates(
    referencia: Date,
    diasAntes: number = DIAS_ANTES,
    pares?: ParDeBusca[],
  ): Promise<CandidateEvent[]> {
    if (pares && !pares.length) return [];
    const colunas = [
      'externalId',
      'provider',
      'startAt',
      'sport',
      'homeName',
      'homeShort',
      'homeCode',
      'awayName',
      'awayShort',
      'awayCode',
      'status',
    ] as const;
    const janela = this.dbRead
      .selectFrom('sportEvents')
      .where(
        'startAt',
        '>=',
        new Date(referencia.getTime() - diasAntes * DIA_MS),
      )
      .where(
        'startAt',
        '<=',
        new Date(referencia.getTime() + DIAS_DEPOIS * DIA_MS),
      );

    if (pares) {
      // Cada lado vira a lista dos inicios de palavra (PREFIXO_BUSCA letras)
      // de nome + apelido, sem acento, calculada uma vez por linha na
      // subconsulta. O par compara listas (&&, "tem algum em comum"): com uma
      // regex por par o Postgres recompilava a cada linha (~2 s com 1.600
      // jogos). lower() antes de translate(): "Ç" e "İ" maiusculos tambem
      // perdem o acento.
      const lado = (nome: 'homeName' | 'awayName', apelido: 'homeShort' | 'awayShort') =>
        sql<string[]>`array(
          select left(palavra, ${PREFIXO_BUSCA})
            from regexp_split_to_table(
              translate(lower(coalesce(${sql.ref(nome)}, '') || ' ' || coalesce(${sql.ref(apelido)}, '')), ${SQL_SEM_ACENTO.de}, ${SQL_SEM_ACENTO.para}),
              '[^a-z0-9]+'
            ) as palavra
           where length(palavra) >= ${PREFIXO_BUSCA}
        )`;
      const casa = sql.ref('s.ladoCasa');
      const fora = sql.ref('s.ladoFora');
      const lista = (termos: string[]) => sql`${termos}::text[]`;
      const condicoes = pares.map(([a, b]) => {
        // Lado sem termo (nome so' de sigla curta): basta o outro.
        if (!a.length || !b.length) {
          const t = lista(a.length ? a : b);
          return sql`(${casa} && ${t} or ${fora} && ${t})`;
        }
        const ta = lista(a);
        const tb = lista(b);
        return sql`((${casa} && ${ta} and ${fora} && ${tb}) or (${casa} && ${tb} and ${fora} && ${ta}))`;
      });
      const rows = await this.dbRead
        .selectFrom(
          janela
            .select([
              ...colunas,
              lado('homeName', 'homeShort').as('ladoCasa'),
              lado('awayName', 'awayShort').as('ladoFora'),
            ])
            // offset 0 impede o Postgres de achatar a subconsulta e repetir o
            // array(...) em cada uma das centenas de comparacoes por linha.
            .offset(0)
            .as('s'),
        )
        .select(colunas.map((c) => `s.${c}` as const))
        .where(sql<boolean>`(${sql.join(condicoes, sql` or `)})`)
        .execute();
      return semAdiadosRemarcados(rows);
    }

    const rows = await janela
      .select([
        'externalId',
        'provider',
        'startAt',
        'sport',
        'homeName',
        'homeShort',
        'homeCode',
        'awayName',
        'awayShort',
        'awayCode',
        'status',
      ])
      .execute();

    return semAdiadosRemarcados(rows);
  }

  // Ultima vez que o coletor gravou alguma coisa. E' o sinal de que a coleta
  // parou: sem jogo novo, aposta nova fica sem vinculo e sem liquidacao.
  async lastFetchedAt(): Promise<Date | null> {
    const row = await this.dbRead
      .selectFrom('sportEvents')
      .select((eb) => eb.fn.max('fetchedAt').as('last'))
      .executeTakeFirst();
    return row?.last ? new Date(row.last as unknown as string) : null;
  }
}
