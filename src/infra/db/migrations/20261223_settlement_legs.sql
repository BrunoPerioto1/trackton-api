-- Aplicar antes do deploy da API. Não modifica linhas.
--
-- Seleções avaliadas de cada proposta (resultado, texto e números), pra
-- Conferência desenhar. Formato: SettlementLeg em src/settlement/legs.ts.
-- NULL nas propostas de motor antigo, que são recalculadas sozinhas.
BEGIN;
ALTER TABLE bet_settlement_suggestions ADD COLUMN IF NOT EXISTS legs JSONB;
COMMIT;
