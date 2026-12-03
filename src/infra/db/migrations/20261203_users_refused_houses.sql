-- Casas que o usuário recusou (não aposta nelas), marcadas no Perfil do app.
--   refused_house_ids   ids de betting_houses; vazio = nenhuma recusada
--   refused_house_mode  'warn' = a tip chega com "🚫 Você recusou a X";
--                       'skip' = a tip dessa casa nem chega pra ele
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS refused_house_ids INTEGER[] NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS refused_house_mode TEXT NOT NULL DEFAULT 'warn';
COMMIT;
