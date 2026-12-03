-- Clones da 99play (mesma plataforma, mesmo shareCode), vistos na página
-- "Mesma aposta, em todas as casas" do Peixe Esperto. Todas offshore.
-- A 99play já está cadastrada; entram só as 3 que faltam.
--
-- Não duplica: pula a casa se já existir uma com o mesmo nome normalizado
-- (sem acento, espaço ou pontuação, igual ao `normalizeName` da API), ou com
-- esse nome entre os apelidos de outra casa.
-- VPN/PIX/cripto ficam NULL (não informado); preencher pelo admin.
BEGIN;
INSERT INTO betting_houses (name, aliases, website_url, regulation)
SELECT v.name, v.aliases, v.website_url, 'offshore'
FROM (VALUES
  ('Playzilla',   ARRAY[]::TEXT[],                  'https://playzilla-9335.com'),
  ('Cassinado',   ARRAY['Casinado']::TEXT[],        'https://casinado1.com'),
  ('Gran Madrid', ARRAY['Casino Gran Madrid']::TEXT[], 'https://casinogranmadridonline.es')
) AS v(name, aliases, website_url)
WHERE NOT EXISTS (
  SELECT 1
  FROM betting_houses h
  LEFT JOIN LATERAL unnest(h.aliases) AS a(alias) ON TRUE
  WHERE upper(regexp_replace(h.name, '[^a-zA-Z0-9]', '', 'g'))
          = upper(regexp_replace(v.name, '[^a-zA-Z0-9]', '', 'g'))
     OR upper(regexp_replace(a.alias, '[^a-zA-Z0-9]', '', 'g'))
          = upper(regexp_replace(v.name, '[^a-zA-Z0-9]', '', 'g'))
);
COMMIT;
