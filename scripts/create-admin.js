require("dotenv").config();

const bcrypt = require("bcryptjs");
const mysql = require("mysql2/promise");

async function createAdmin() {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) {
    throw new Error("Defina ADMIN_USERNAME e ADMIN_PASSWORD no arquivo .env antes de criar a conta.");
  }
  if (username.length > 80) {
    throw new Error("O nome de usuario deve ter no maximo 80 caracteres.");
  }
  if (password.length < 12) {
    throw new Error("A senha administrativa deve ter pelo menos 12 caracteres.");
  }

  const pool = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 2,
    charset: "utf8mb4",
    // Apenas em conexoes locais (loopback): a chave RSA nao trafega por nenhuma rede.
    allowPublicKeyRetrieval: ["127.0.0.1", "localhost", "::1"].includes(process.env.DB_HOST)
  });

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    await pool.execute(
      "INSERT INTO admins (username, password_hash) VALUES (?, ?)",
      [username, passwordHash]
    );
    console.log(`Conta administrativa criada para "${username}".`);
  } finally {
    await pool.end();
  }
}

createAdmin().catch(error => {
  console.error("Nao foi possivel criar a conta administrativa:", error.message);
  process.exitCode = 1;
});
