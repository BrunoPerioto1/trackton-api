-- Casa recusada com ação por casa: as que estão em refused_house_skip_ids
-- (subconjunto de refused_house_ids) nem chegam; as outras chegam com aviso.
-- Quem usava o modo global 'skip' herda todas as recusadas como "não enviar".
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS refused_house_skip_ids INTEGER[] NOT NULL DEFAULT '{}';
UPDATE users SET refused_house_skip_ids = refused_house_ids
 WHERE refused_house_mode = 'skip' AND refused_house_skip_ids = '{}';
COMMIT;
