-- Aplicar antes do deploy da API: admin e /house/balances leem as colunas.
--
-- Casa offshore costuma ter o site bloqueado no Brasil e aceitar cripto.
--   requires_vpn   = só abre com VPN (o app avisa se a conexão sai pelo BR)
--   accepts_crypto = aceita depósito/saque em criptomoeda
-- Default false: o admin marca casa a casa.
BEGIN;
ALTER TABLE betting_houses ADD COLUMN IF NOT EXISTS requires_vpn BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE betting_houses ADD COLUMN IF NOT EXISTS accepts_crypto BOOLEAN NOT NULL DEFAULT false;
COMMIT;
