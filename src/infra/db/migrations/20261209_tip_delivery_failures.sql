-- Cópia de tip que não chegou ao usuário mesmo depois das novas tentativas.
-- Antes a falha só ia pro log da Vercel, que some em ~1h: a tip 6647 não
-- chegou a um usuário e não deu pra saber por quê.
BEGIN;
CREATE TABLE IF NOT EXISTS tip_delivery_failures (
    id BIGSERIAL PRIMARY KEY,
    tip_id BIGINT NOT NULL REFERENCES tips(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    stage TEXT NOT NULL,      -- 'membro' (checagem do grupo) ou 'envio' (DM)
    error TEXT NOT NULL,
    attempts INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tip_delivery_failures_tip_idx ON tip_delivery_failures (tip_id);
COMMIT;
