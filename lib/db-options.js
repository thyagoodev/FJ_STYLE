// Opcoes de conexao com o MySQL, compartilhadas entre o servidor e os scripts.
const localHosts = ["127.0.0.1", "localhost", "::1"];

function databaseOptions(overrides = {}) {
  const host = process.env.DB_HOST;
  const isLocal = localHosts.includes(host);
  // Bancos na nuvem (TiDB Cloud, Aiven...) exigem TLS. DB_SSL=false desliga, DB_SSL_CA
  // aceita um certificado proprio (PEM) quando o provedor nao usa uma CA publica.
  const useSsl = process.env.DB_SSL ? process.env.DB_SSL === "true" : !isLocal;
  const ca = process.env.DB_SSL_CA ? process.env.DB_SSL_CA.replace(/\\n/g, "\n") : undefined;

  return {
    host,
    port: Number(process.env.DB_PORT) || (isLocal ? 3306 : 4000),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: Number(process.env.DB_CONNECTION_LIMIT) || 10,
    queueLimit: 0,
    charset: "utf8mb4",
    // Apenas em conexoes locais (loopback): a chave RSA nao trafega por nenhuma rede.
    allowPublicKeyRetrieval: isLocal,
    ...(useSsl ? { ssl: { minVersion: "TLSv1.2", rejectUnauthorized: true, ...(ca ? { ca } : {}) } } : {}),
    ...overrides
  };
}

module.exports = { databaseOptions };
