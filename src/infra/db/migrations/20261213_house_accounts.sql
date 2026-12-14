-- Aplicar antes do deploy da API. Não modifica linhas.
--
-- Múltiplas contas na mesma casa. Quem tem duas contas na Bet365 pode pegar o
-- limite da tip (🚦) em cada uma: limite R$ 50 com 2 contas ativas vira R$ 100.
-- A aposta continua uma só, com a stake somada; account_stakes guarda quanto
-- foi em cada conta (nome copiado, pra apagar a conta não esvaziar o histórico).
--   house_accounts.is_active  false = pausada (a casa limitou): fica fora da soma
--   bets.account_stakes       [{"accountId":1,"name":"Conta 1","stake":50}] ou null
BEGIN;
CREATE TABLE IF NOT EXISTS house_accounts (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    house_id INTEGER NOT NULL REFERENCES betting_houses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS house_accounts_user_house_idx ON house_accounts (user_id, house_id);
-- Igual às outras tabelas: a API fala direto com o Postgres, a API REST do
-- Supabase não enxerga nada.
ALTER TABLE house_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE bets ADD COLUMN IF NOT EXISTS account_stakes JSONB;
COMMIT;
