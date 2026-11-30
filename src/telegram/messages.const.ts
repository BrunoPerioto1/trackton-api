import { frontUrl } from '../common/utils/front-url';

// Cabeçalho do prompt de "Editar" — carrega o messageId + tipo (texto/mídia)
// direto no texto da mensagem, sem precisar de estado em memória (o processo
// roda em serverless, então nada garante que a mesma instância trate o clique
// em Editar e a resposta com a nova odd). O texto original vem embutido logo
// depois da primeira linha em branco — mandado num <blockquote expandable>
// pra não poluir a tela, mas o conteúdo puro continua ali pra reconstruir.
export const EDIT_PROMPT_HEADER_RE = /^✏️ Editar aposta #(\d+)\|(t|p)\|(\d*)\n/;
export const EDIT_PROMPT_INSTRUCTIONS =
  'Responda só com o que mudou:\n' +
  '3.50 → odd  ·  3.50 60 → odd e limite\n' +
  'limite 60  ·  casa Superbet';

// Função, não constante: o endereço do front vem de env (FRONT_URL), lida
// na hora de responder e não no import do arquivo.
export const unlinkedInstructions = () =>
  '❌ Sua conta não está vinculada.\n\n' +
  'Pra vincular:\n' +
  `1️⃣ Entre em ${frontUrl('/login')} e faça login\n` +
  '2️⃣ Vá em Perfil → Telegram → "Gerar código de vinculação"\n' +
  '3️⃣ Copie os seis dígitos (valem 5 minutos)\n' +
  '4️⃣ Volte aqui e envie: /vincular 123456';
