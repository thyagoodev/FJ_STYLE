// Ponto de entrada da Vercel: todas as rotas /api/* sao encaminhadas para o app Express.
let handler;
try {
  handler = require("../server");
} catch (error) {
  // Sem isso a Vercel so mostra FUNCTION_INVOCATION_FAILED. Os erros de configuracao
  // (variaveis ausentes) citam apenas nomes de variaveis, nunca valores.
  console.error("Falha ao iniciar a API:", error);
  const isConfigError = /^(Configure as variaveis|JWT_SECRET deve)/.test(error.message);
  const detail = isConfigError ? error.message : `Erro ao iniciar (${error.code || error.name}). Veja os logs da Vercel.`;
  handler = (req, res) => {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: detail }));
  };
}

module.exports = handler;
