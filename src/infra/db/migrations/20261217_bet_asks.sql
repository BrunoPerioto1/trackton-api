-- Aplicar antes do deploy da API. Não modifica linhas.
--
-- "Deseja apostar?" no celular: o computador monta o bilhete, pergunta num bot
-- à parte e só aposta se o dono tocar em Sim. Cada linha é uma mensagem.
--   kind     'apostar' (deseja apostar?) ou 'entrou' (a casa não confirmou)
--   status   aguardando → sim → enviada → encerrada
--            aguardando → nao → encerrada
--   seen_at  última vez que o computador perguntou pela resposta: parado há
--            mais que isso, o Sim nem é aceito
BEGIN;
CREATE TABLE IF NOT EXISTS bet_asks (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tip_id BIGINT NOT NULL REFERENCES tips(id),
    telegram_user_id BIGINT NOT NULL,
    message_id BIGINT,
    kind TEXT NOT NULL CHECK (kind IN ('apostar', 'entrou')),
    status TEXT NOT NULL DEFAULT 'aguardando'
        CHECK (status IN ('aguardando', 'sim', 'nao', 'enviada', 'encerrada')),
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    answered_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS bet_asks_user_tip_idx ON bet_asks (user_id, tip_id);
-- Igual às outras tabelas: a API fala direto com o Postgres, a API REST do
-- Supabase não enxerga nada.
ALTER TABLE bet_asks ENABLE ROW LEVEL SECURITY;
COMMIT;
