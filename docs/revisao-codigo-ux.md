# Revisão de código, UX e telas novas (back + front)

Revisão de 2026-09-24 cobrindo `trackton-api` (API NestJS + jobs Python) e
`trackton` (front React). Caminhos com prefixo `trackton/` são do repositório do front.

Estado no dia: backend com typecheck limpo e 640 testes passando; front com
typecheck limpo, 46 testes passando e 7 warnings de lint.

---

## 1. Bugs que mexem em dinheiro ou dado

- [x] **ROI calculado de dois jeitos.** Dashboard e detalhe da casa dividem o lucro
  por todo o valor apostado, incluindo pendentes e canceladas
  (`src/infra/repository/dashboard.repository.ts:189`,
  `src/dashboard/dashboard.service.ts:57`,
  `trackton/src/components/house/HouseDetailsModal.tsx:41`,
  `trackton/src/components/house/mobile/HouseDetailScreen.tsx:36`). O ranking de casas
  divide só pelo liquidado. Quem tem muita aposta em aberto vê ROI menor.
- [x] **"Saldo real" não desconta apostas em aberto.** A casa mostra o saldo já
  sem o stake das pendentes; o app conta esse stake como saldo (pendente tem
  lucro null). O ajuste sai negativo no valor das pendentes e fica pra sempre
  depois que a aposta liquida (`trackton/src/components/house/NovaTransacaoModal.tsx:49`,
  `betsAggregate` em `src/infra/repository/house.repository.ts`). Agregar o
  stake em aberto por casa e comparar com "saldo − em aberto".
- [x] **Aposta duplicada em clique duplo.** O lock do bot é um `Set` em memória
  (`src/telegram/telegram-callback.service.ts:31`), que não vale entre instâncias
  da Vercel. O Planilhar do site consulta e depois insere sem lock
  (`src/tips/tips.service.ts:82`). Resolver com índice único parcial:
  `CREATE UNIQUE INDEX ON bets (user_id, tip_id) WHERE tip_id IS NOT NULL AND deleted_at IS NULL`.
  *Migration `20260925_bets_unique_tip_per_user.sql` ainda precisa ser aplicada no banco.*
- [x] **Planilhar pelo Telegram recalcula a stake com a banca atual**
  (`src/telegram/bet-text.service.ts:100`) em vez de usar o `🎯 Recomendação de
  aposta` que o card mostrou. Diverge quando a banca muda entre a entrega e o clique.
- [x] **Casa desativada some do saldo do usuário.** `findAllHousesBalance` filtra
  `isActive = true` (`src/infra/repository/house.repository.ts:146`).
- [x] **Exportar apostas no Perfil não funciona.** Pede `perPage: 5000`
  (`trackton/src/lib/bet-exports.ts:33`); o DTO limita em 1000
  (`src/bet/dto/bet-filter.dto.ts:84`) → 400, e o erro não é tratado.
- [x] **`/stake 1500,50` grava 150050** (`src/telegram/bot-commands.service.ts:108`).
  Usar `normalizeBetNumber`.
- [x] **Banca padrão inventada.** Sem `/stake`, `getUserStake` devolve 2000
  (`src/users/users.service.ts:193`) e o bot recomenda stake sobre ela.
- [x] **Editar jogo/mercado não refaz o casamento de evento**
  (`src/bet/bet.service.ts:204`); a liquidação usa o placar do jogo antigo.
- [x] **Retry do Telegram duplica DMs.** `recordTip` é idempotente, mas o loop de
  envio roda de novo (`src/telegram/tip-fanout.service.ts:97`). Pular o fan-out
  quando o insert não foi novo.
- [x] **Admin não consegue desativar conta.** `is_active` é checado em todo lugar,
  mas nenhuma rota grava a coluna (`src/admin/dto/admin.dto.ts`).
- [x] Menores: `UpdateApostaDto.house` não é coluna (`src/bet/dto/bet.dto.ts:135`);
  `GET /house/:id` sem `ParseIntPipe`; username sem `MaxLength` (coluna de 50).

## 2. Fluxos que travam ou confundem

- [ ] **Conferência só calcula quando o usuário clica.** O job traz placar 3x/dia,
  mas o badge conta só sugestões já calculadas
  (`trackton/src/components/layout/BottomNav.tsx:68`). Calcular automaticamente (no fim
  do job ou ao abrir a tela com `settleable > 0`); sugestão não grava resultado.
- [ ] **Cadastro usa "Nome" como username único**
  (`trackton/src/hooks/auth/use-register-form.ts:49`). Dois "Bruno" colidem com
  "Username já cadastrado".
- [ ] **Conta nova cai em "Seu acesso venceu"** com `TRIAL_DAYS=0`
  (`trackton/src/pages/RenovarPage.tsx:35`). Texto certo: "Ative sua conta".
- [ ] **Login revela e-mails cadastrados** (`attemptsLeft` só para conta que
  existe, `src/auth/auth.service.ts:77`). Decidir se é aceitável.
- [ ] **"Esqueci a senha" é um toast** (`trackton/src/components/auth/LoginForm.tsx:67`);
  **"Manter conectado" só lembra o e-mail**.
- [ ] **`/filtro` aceita qualquer valor ≥ 0**
  (`src/telegram/bot-commands.service.ts:81`); o site aceita 0,01–5
  (`src/users/dto/request.dto.ts:76`).

## 3. Segurança


- [ ] **Pool do Postgres sem SSL** (`src/infra/db/db.ts:6`), salvo `PGSSLMODE` na Vercel.
- [ ] **Excluir conta só pede o token** (`src/users/users.service.ts:53`); pedir a senha.
- [ ] **CORS aberto** (`src/create-app.ts:15`); restringir ao domínio do front.
- [ ] **Front sem headers de segurança** (CSP, `X-Frame-Options`) em `trackton/vercel.json`;
  aproveitar e pôr cache `immutable` em `/assets`.
- [ ] Sem limite por usuário no `parse-image` (custo OpenAI) e no `/vincular`.

## 4. Banco e datas

- [ ] **`schema.sql` não sobe o banco atual**: faltam `tips`, `tip_dismissals`,
  `tip_deliveries`, `bets.tip_id` e o índice único de `(chat_id, message_id)`.
  Migrations sem tabela de controle.
- [ ] `bets.odd DECIMAL(5,2)` limita a 999,99 e arredonda odd de 3 casas.

## 5. Desempenho

- [ ] **Fan-out sequencial** (`src/telegram/tip-fanout.service.ts:112`): trazer
  `stake` na query de usuários e enviar em paralelo com teto.
- [ ] **Finalizar em lote faz 2 queries por aposta**
  (`src/infra/repository/bet.repository.ts:194`); usar `UPDATE ... FROM (VALUES ...)`.
- [ ] **Lista de tips pagina em memória sobre o histórico inteiro**
  (`src/tips/tips.service.ts:261`).
- [ ] **Lista de apostas baixa tudo a cada filtro**
  (`trackton/src/hooks/apostas/use-bets-query.ts:57`); paginação virou código morto.
  Totais por mês do `monthly-summary`, linhas só do mês expandido.

## 6. Qualidade de código


- [ ] Tipagem: front com `"strict": false`, back com `noImplicitAny: false` e `ctx: any`.
- [ ] `GrokService` instanciado 3x e derruba a API se faltar `GROQ_API_KEY`
  (`src/telegram/grok.service.ts:15`); mover `resolveHouseId` pro `HouseService`.
- [ ] `dotenv.config()` em 9 arquivos → `@nestjs/config` com validação no boot.
- [ ] 54 `console.*` vs 2 `Logger`; padronizar.
- [ ] Filtros duplicados em `findBets`/`countBets` e no dashboard; 9 instâncias de
  axios com o mesmo interceptor.
- [ ] `TipsPage` (11 `useState`) e `AdminHouses` (14) pedem hooks extraídos.
- [ ] URL `stsfront.vercel.app` fixa em 3 mensagens do bot → env.

## 7. Front: detalhes visuais

- [x] **Tabela do AdminUsers corta colunas** entre 640px e ~1450px: grid de ~1104px
  com `overflow-hidden` no `AdminPanel` (`trackton/src/components/admin/AdminUsers.tsx:19`).
  Usar `overflow-x-auto` ou trocar `sm:` por `xl:`.
- [x] **Sidebar com 256px e margem de 248px**
  (`trackton/src/components/layout/AppSidebar.tsx:100`, `AppShell.tsx:58`); estado
  recolhido não persiste. *Largura numa constante só (`SIDEBAR_WIDTH`) e
  recolhido salvo em `localStorage`.*
- [x] **Dashboard desktop busca o período anterior e não mostra**; filtro por casa
  sem UI e mandando `house_id` (`trackton/src/api/routes/get-dashboard-daily.ts:4`).
  *Régua de KPIs mostra "vs. anterior" (`lib/dashboard-kpi-delta.ts`); filtros
  de casa e esporte no header, enviados como `houseIds`/`sportIds`.*
- [x] Conferência com verde/vermelho fixos (ignora as cores de Preferências).
- [x] CSV "Resumo mensal" promete ROI e não tem. *`/dashboard/monthly-summary`
  devolve `settledStake` e `roi`; o CSV ganhou as colunas.*

---

## 8. UX nas telas existentes

- [x] **Tips** (186 pendentes no print): separar "ainda dá tempo" de "jogo já começou"
  pelo `eventStartAt`; ordenar pelo início ("começa em 40 min"); ação "marcar
  todas as começadas como caiu"; badge de Tips no menu.
  *Fila pendente em três blocos (`lib/tip-schedule.ts`), relógio de 1 min;
  badge via `GET /tips/counts`.*
- [x] **Apostas**: ~~faixa com totais do filtro (apostado, lucro, ROI, acerto)~~; filtro por
  origem e por "sem jogo identificado"; badge só para jogo que acabou e segue pendente.
  *Faixa de totais retirada a pedido. Filtros `origins` (tip, telegram, print, manual) e `unmatched`
  (print x digitada via `fromImage` no POST; apostas antigas do site contam como digitadas);
  badge do menu usa `overdue` do `/settlement/queue` (placar coletado, início
  há mais de 3h, ou sem jogo casado e planilhada há mais de 1 dia).*
- [x] **Casas**: "em aberto" e "disponível" separados; "18 negativas" vira botão pra
  conciliar; editar/excluir movimentação; agrupar com saldo / paradas / sem uso.
  *`PATCH`/`DELETE /transactions/:id` (excluir pede confirmação); "A conferir"
  filtra a lista e cada casa tem "Conciliar" (abre em Saldo real); grupos
  Em uso / Paradas / Sem uso (`lib/house-groups.ts`).*
- [x] **Dashboard**: comparativo no desktop; filtro por casa e esporte; estado vazio
  vira checklist. *Filtros só no desktop; banca acumulada segue o total.*
- [x] **Conferência**: cálculo automático; aviso no bot "N apostas prontas pra conferir".
- [x] **Telegram (Perfil)**: deep link `t.me/betbpbot?start=<código>` vincula com um toque.
- [x] **Login / renovação**: recuperar senha pelo Telegram; PIX copia-e-cola; "Já paguei".
- [x] **Admin Usuários**: ativar/desativar; confirmar promoção a admin; filtro
  "vence em 7 dias".
- [x] **Mobile**: PWA (manifest) para instalar; Web Share Target no Android abre a
  Nova aposta direto do print compartilhado. *`public/manifest.webmanifest` +
  `public/sw.js` (sem cache do app, só recebe o POST do compartilhamento).*

## 9. Telas novas

| Tela | O que resolve | Base existente | Esforço |
|---|---|---|---|
| Primeiros passos | Conta nova sem rumo | Vínculo, banca e casas no `/users/me` | P |
| Agenda | O que rola hoje e o que espera placar | `eventStartAt` + `event_results` | P |
| Conciliação guiada | Casas negativas / saldo divergente | Ajuste "Saldo real" | P/M |
| Análise | Lucro por mercado, esporte, faixa de odd, dia, casa, origem | Parser de mercados da liquidação | M |
| Desempenho do canal | Vale seguir? Qual filtro de %? | `tips.percent`, `bets.tip_id`, motor de liquidação | M/G |
| Banca e limites | Exposição, meta, stop-loss, drawdown | Stakes pendentes + banca | M |
| Admin · Financeiro | Vencimentos, receita, histórico de pagamentos | Falta tabela `payments` | M |
| Avisos do bot | Escolher resumo diário, conferência, vencimento | Bot + cron | P |

## 10. Ordem sugerida

1. Bugs da seção 1 (inclui o índice único).
2. Conferência automática + cadastro/renovação (seção 2).
3. CI rodando os testes.
4. Webhook com `secret_token` + SSL no pool; `TZ=UTC` local; `schema.sql` atualizado.
5. UX de Tips (por horário) e Casas (disponível vs em aberto).
6. Telas novas: Primeiros passos e Agenda → Análise → Desempenho do canal.

## 11. Roteiro de teste visual (seções 7 e 8)

O que conferir no front (`http://localhost:8080` com a API em `:4000`) depois
das seções 7 e 8. PWA e compartilhar print só aparecem em build de produção.

### Menu (sidebar no desktop, barra inferior no mobile)

- [ ] Recolher a sidebar e dar F5: continua recolhida.
- [ ] Sidebar aberta não cobre mais 8px do conteúdo.
- [ ] **Tips** com número cinza de pendentes.
- [ ] **Apostas**: o número conta só pendentes de jogo que já acabou (menor que antes).

### Dashboard

- [ ] Desktop: cada KPI com linha "+2,3 p.p. vs. anterior" (ROI, Unidades e
  Acerto coloridos).
- [ ] Header com **Casas** e **Esportes** ao lado do período; filtrar muda
  lucro, gráfico, KPIs e "Por casa".
- [ ] Com filtro ativo, o painel vira "Banca acumulada · todas as casas".
- [ ] Conta sem apostas: checklist **Primeiros passos · X de 4**, com os
  passos feitos riscados.

### Tips (aba Pendentes)

- [ ] Fila em três blocos: **Ainda dá tempo** (o que começa antes em cima),
  **Sem horário identificado**, **Jogo já começou**.
- [ ] Coluna Início no desktop mostra "em 40 min" / "há 2h"; no mobile o card
  mostra "· começa em 40 min".
- [ ] Bloco "Jogo já começou" com **"Marcar as N como caiu"**; elas vão pra
  aba Caíram.
- [ ] Rótulos atualizam sozinhos a cada minuto.

### Apostas

- [ ] Filtro **Origem** na barra do desktop (Tip do canal, Mensagem no bot,
  Print no site, Digitada no site) com **"Sem jogo identificado"** no fim.
- [ ] Mobile: seção **Origem** no sheet de Filtros.
- [ ] Filtros ativos viram chips removíveis.
- [ ] Registrar uma aposta colando print e outra digitando: cada uma aparece
  só no seu filtro (apostas antigas do site contam como digitadas).

### Casas

- [ ] Valor grande da linha é o **disponível**; com aposta aberta aparece
  "· R$ X em aberto" (desktop) / "+R$ X em aberto" (mobile).
- [ ] "Saldo total" mostra "R$ X em aberto".
- [ ] Bloco **A conferir** é clicável: filtra só as casas no vermelho; clicar
  de novo volta.
- [ ] Casa no vermelho com "a conferir −R$ X · **Conciliar**", que abre a
  movimentação já em **Saldo real**.
- [ ] Lista agrupada em **Em uso**, **Paradas** e **Sem uso**, com contagem.
- [ ] Histórico: **⋯** em cada movimentação com **Corrigir** (tipo e valor,
  prévia "Fica no histórico como +R$ X") e **Excluir** (pede confirmação).

### Perfil → Exportar

- [ ] CSV **Resumo mensal** com Mês, Apostas, Stake liquidado, Lucro e ROI (%).

### Mobile / PWA (build de produção)

- [ ] `npm run build` + `npm run preview`: Chrome oferece **Instalar app**
  (ícone roxo da seta).
- [ ] Android com HTTPS: Compartilhar print → SportsBet abre a Nova aposta
  lendo a imagem.

### Comportamentos (não aparecem só olhando a tela)

- [ ] **Corrigir movimentação respeita o sinal**: saque sempre negativo,
  depósito sempre positivo, ajuste com o sinal digitado. Corrigir um depósito
  de 100 para Saque, sem mexer no valor, vira −R$ 100 no histórico.
- [ ] **Corrigir/excluir movimentação recalcula tudo na hora**: saldo da casa,
  "A conferir" e a banca acumulada do Dashboard mudam sem F5.
- [ ] **Contador de Tips do menu segue o filtro de %** de Preferências: mudar
  o filtro muda o número junto com a aba Pendentes.
- [ ] **Contador de Tips atualiza depois de agir**: planilhar ou marcar como
  caiu faz o número descer.
- [ ] **Contador de Apostas do menu**: pendente só entra quando o jogo acabou
  (placar coletado, início há mais de 3h, ou sem jogo identificado e
  planilhada há mais de 1 dia). Jogo de amanhã não conta; jogo de ontem ainda
  pendente conta.
- [ ] **ROI do CSV mensal** usa só o stake liquidado: bate com o ROI do
  dashboard no mesmo mês.
- [ ] **Movimentação de outro usuário** (`PATCH`/`DELETE /transactions/:id`
  com o token de outra conta) devolve 404 e não altera nada.
- [ ] **Service worker não guarda o app em cache**: com o PWA instalado, um
  deploy novo aparece num F5 normal.

### Já existiam antes desta rodada (só conferir que seguem funcionando)

- [ ] Admin → Usuários: tabela sem cortar colunas, ativar/desativar,
  confirmação de admin, filtro "Vence em 7 dias".
- [ ] Conferência com as cores de Preferências; cálculo automático e aviso no bot.
- [ ] Deep link do Telegram, "Esqueci a senha" pelo Telegram, PIX
  copia-e-cola e "Já paguei".
