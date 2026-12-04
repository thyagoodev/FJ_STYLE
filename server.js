require("dotenv").config();

const path = require("node:path");
const express = require("express");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mysql = require("mysql2/promise");

const requiredEnvironment = ["DB_HOST", "DB_USER", "DB_NAME", "JWT_SECRET"];
const missingEnvironment = requiredEnvironment.filter(key => !process.env[key]);
if (missingEnvironment.length) {
  throw new Error(`Configure as variaveis obrigatorias: ${missingEnvironment.join(", ")}`);
}
if (process.env.JWT_SECRET.length < 32) {
  throw new Error("JWT_SECRET deve conter pelo menos 32 caracteres aleatorios.");
}

const app = express();
const port = Number(process.env.PORT) || 3000;
const jwtSecret = process.env.JWT_SECRET;
const cookieName = "fj_admin";
const cookieOptions = {
  httpOnly: true,
  sameSite: "strict",
  secure: process.env.NODE_ENV === "production",
  path: "/"
};
const categories = new Set([
  "Bones",
  "Camisas",
  "Camisas de time",
  "Short jeans",
  "Calcas",
  "Acessorios"
]);
const paymentMethods = new Set([
  "Pix",
  "Dinheiro",
  "Cartao de debito presencial",
  "Cartao de credito presencial",
  "Cartao por link de pagamento",
  "Boleto bancario"
]);
const publicAssets = new Set([
  "app.js",
  "styles.css",
  "logo.jpeg",
  "IMG_3592.png",
  "IMG_3594.png",
  "IMG_3595.jpeg"
]);

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  charset: "utf8mb4",
  // Apenas em conexoes locais (loopback): a chave RSA nao trafega por nenhuma rede.
  allowPublicKeyRetrieval: ["127.0.0.1", "localhost", "::1"].includes(process.env.DB_HOST)
});

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      upgradeInsecureRequests: null
    }
  }
}));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function parseSizes(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseVariants(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function serializeProduct(row) {
  const variants = parseVariants(row.variants);
  const sizes = variants.length
    ? [...new Set(variants.map(variant => variant.size).filter(Boolean))]
    : parseSizes(row.sizes);
  const totalStock = variants.length
    ? variants.reduce((sum, variant) => sum + Number(variant.stock), 0)
    : Number(row.stock);
  return {
    id: Number(row.id),
    name: row.name,
    category: row.category,
    price: Number(row.price),
    stock: totalStock,
    image: row.image_url,
    sizes,
    colors: [...new Set(variants.map(variant => variant.color).filter(Boolean))],
    variants
  };
}

function validateProduct(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw httpError(400, "Envie os dados do produto em formato valido.");
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const category = typeof body.category === "string" ? body.category : "";
  const price = Number(body.price);
  let stock = Number(body.stock);
  const image = typeof body.image === "string" ? body.image.trim() : "";
  const sizes = Array.isArray(body.sizes) ? body.sizes : [];
  const rawVariants = Array.isArray(body.variants) ? body.variants : [];
  if (rawVariants.length > 100) throw httpError(400, "Um produto pode ter no maximo 100 variacoes.");
  const variants = rawVariants.map(variant => {
    const size = typeof variant.size === "string" ? variant.size.trim() : "";
    const color = typeof variant.color === "string" ? variant.color.trim() : "";
    const quantity = Number(variant.stock);
    if ((!size && !color) || size.length > 30 || color.length > 40) {
      throw httpError(400, "Informe tamanho ou cor validos em cada variacao.");
    }
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 2147483647) {
      throw httpError(400, "O estoque de cada variacao deve ser um inteiro igual ou maior que zero.");
    }
    return { size, color, stock: quantity };
  });
  const variantKeys = variants.map(variant =>
    `${variant.size.toLocaleLowerCase()}|${variant.color.toLocaleLowerCase()}`
  );
  if (new Set(variantKeys).size !== variantKeys.length) {
    throw httpError(400, "Cada combinacao de tamanho e cor deve aparecer apenas uma vez.");
  }
  if (variants.length) stock = variants.reduce((sum, variant) => sum + variant.stock, 0);

  const safeRelativeImage = /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(image) &&
    !image.includes("..") && !image.startsWith("/");
  const safeRemoteImage = /^https:\/\/[^\s]+$/i.test(image);

  if (!name || name.length > 120) throw httpError(400, "Informe um nome com ate 120 caracteres.");
  if (!categories.has(category)) throw httpError(400, "Selecione uma categoria valida.");
  if (!Number.isFinite(price) || price < 0 || price > 99999999) {
    throw httpError(400, "Informe um preco valido.");
  }
  if (!Number.isInteger(stock) || stock < 0 || stock > 2147483647) {
    throw httpError(400, "O estoque deve ser um numero inteiro igual ou maior que zero.");
  }
  if (image.length > 1000 || (!safeRelativeImage && !safeRemoteImage)) {
    throw httpError(400, "Informe o nome de uma imagem local ou uma URL HTTPS valida.");
  }
  if (sizes.length > 20 || sizes.some(size =>
    typeof size !== "string" || !size.trim() || size.length > 30
  )) {
    throw httpError(400, "Informe tamanhos validos.");
  }
  if (stock > 2147483647) throw httpError(400, "O estoque total ultrapassa o limite permitido.");

  return {
    name,
    category,
    price: price.toFixed(2),
    stock,
    image,
    sizes: [...new Set([
      ...sizes.map(size => size.trim()),
      ...variants.map(variant => variant.size).filter(Boolean)
    ])],
    variants
  };
}

async function requireAdmin(req, res, next) {
  const token = req.cookies[cookieName];
  if (!token) return res.status(401).json({ error: "Entre na area administrativa." });
  let payload;
  try {
    payload = jwt.verify(token, jwtSecret, {
      issuer: "fj-style",
      audience: "fj-style-admin"
    });
  } catch {
    res.clearCookie(cookieName, cookieOptions);
    return res.status(401).json({ error: "Sua sessao expirou. Entre novamente." });
  }
  // A conta precisa continuar existindo: administradores removidos perdem o acesso na hora.
  const [rows] = await pool.execute(
    "SELECT id, username FROM admins WHERE id = ? LIMIT 1",
    [Number(payload.sub)]
  );
  if (!rows.length) {
    res.clearCookie(cookieName, cookieOptions);
    return res.status(401).json({ error: "Esta conta administrativa nao existe mais." });
  }
  req.admin = { id: Number(rows[0].id), username: rows[0].username };
  return next();
}

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,80}$/;
const MIN_ADMIN_PASSWORD = 12;

function validateNewPassword(password) {
  if (typeof password !== "string" || password.length < MIN_ADMIN_PASSWORD || password.length > 1024) {
    throw httpError(400, `A senha deve ter pelo menos ${MIN_ADMIN_PASSWORD} caracteres.`);
  }
  return password;
}

async function recordStockMovement(
  connection, productId, productName, quantityChange, reason, adminId, variantSize = null, variantColor = null
) {
  await connection.execute(
    `INSERT INTO stock_movements
      (product_id, product_name, variant_size, variant_color, quantity_change, reason, admin_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [productId, productName, variantSize, variantColor, quantityChange, reason, adminId]
  );
}

async function recordInitialStock(connection, productId, product, adminId, reason) {
  if (product.variants.length) {
    for (const variant of product.variants) {
      if (variant.stock > 0) {
        await recordStockMovement(
          connection, productId, product.name, variant.stock, reason, adminId, variant.size || null, variant.color || null
        );
      }
    }
  } else if (product.stock > 0) {
    await recordStockMovement(connection, productId, product.name, product.stock, reason, adminId);
  }
}

async function recordStockChanges(connection, productId, previousStock, previousVariants, product, adminId) {
  const nextVariants = product.variants;
  if (!previousVariants.length && !nextVariants.length) {
    const difference = product.stock - previousStock;
    if (difference) {
      await recordStockMovement(connection, productId, product.name, difference, "Ajuste de estoque", adminId);
    }
    return;
  }

  if (!previousVariants.length && previousStock > 0) {
    await recordStockMovement(connection, productId, product.name, -previousStock, "Conversao para estoque por variacao", adminId);
  }
  if (!nextVariants.length && product.stock > 0) {
    await recordStockMovement(connection, productId, product.name, product.stock, "Conversao para estoque geral", adminId);
  }

  const previous = new Map(previousVariants.map(variant =>
    [`${variant.size}|${variant.color}`, variant]
  ));
  const next = new Map(nextVariants.map(variant =>
    [`${variant.size}|${variant.color}`, variant]
  ));
  for (const key of new Set([...previous.keys(), ...next.keys()])) {
    const oldVariant = previous.get(key);
    const newVariant = next.get(key);
    const difference = Number(newVariant?.stock || 0) - Number(oldVariant?.stock || 0);
    if (!difference) continue;
    const variant = newVariant || oldVariant;
    await recordStockMovement(
      connection,
      productId,
      product.name,
      difference,
      "Ajuste de estoque por variacao",
      adminId,
      variant.size || null,
      variant.color || null
    );
  }
}

function stockForVariant(row, size, color) {
  const variants = parseVariants(row.variants);
  if (!variants.length) return Number(row.stock);
  const match = variants.find(variant => variant.size === size && variant.color === color);
  return match ? Number(match.stock) : 0;
}

async function changeProductStock(connection, item, amount, orderId, adminId) {
  const [rows] = await connection.execute(
    "SELECT id, name, stock, sizes, variants FROM products WHERE id = ? FOR UPDATE",
    [item.product_id]
  );
  const product = rows[0];
  if (!product) throw httpError(409, `O produto "${item.product_name}" nao existe mais no catalogo.`);

  const variants = parseVariants(product.variants);
  let newStock;
  let newVariants = variants;
  if (variants.length) {
    const index = variants.findIndex(variant =>
      variant.size === (item.variant_size || "") && variant.color === (item.variant_color || "")
    );
    if (index < 0) throw httpError(409, `A variacao de "${item.product_name}" nao esta mais disponivel.`);
    const nextQuantity = Number(variants[index].stock) + amount;
    if (nextQuantity < 0) throw httpError(409, `Estoque insuficiente para "${item.product_name}".`);
    newVariants = variants.map((variant, variantIndex) =>
      variantIndex === index ? { ...variant, stock: nextQuantity } : variant
    );
    newStock = newVariants.reduce((sum, variant) => sum + Number(variant.stock), 0);
    await connection.execute(
      "UPDATE products SET stock = ?, variants = ? WHERE id = ?",
      [newStock, JSON.stringify(newVariants), item.product_id]
    );
  } else {
    newStock = Number(product.stock) + amount;
    if (newStock < 0) throw httpError(409, `Estoque insuficiente para "${item.product_name}".`);
    await connection.execute(
      "UPDATE products SET stock = ? WHERE id = ?",
      [newStock, item.product_id]
    );
  }
  const action = amount < 0 ? "confirmado" : "cancelado e estoque devolvido";
  await recordStockMovement(
    connection,
    item.product_id,
    item.product_name,
    amount,
    `Pedido #${orderId} ${action}`,
    adminId,
    item.variant_size || null,
    item.variant_color || null
  );
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Muitas tentativas de acesso. Aguarde alguns minutos." }
});
const orderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Muitos pedidos enviados. Tente novamente mais tarde." }
});

app.get("/api/health", async (req, res) => {
  await pool.query("SELECT 1");
  res.json({ status: "ok", database: "connected" });
});

app.get("/api/products", async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT id, name, category, price, stock, image_url, sizes, variants
     FROM products
     ORDER BY created_at DESC, id DESC`
  );
  res.json(rows.map(serializeProduct));
});

app.post("/api/orders", orderLimiter, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const customerName = typeof body.customerName === "string" ? body.customerName.trim() : "";
  const paymentMethod = typeof body.paymentMethod === "string" ? body.paymentMethod : "";
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!customerName || customerName.length > 120) {
    throw httpError(400, "Informe seu nome para registrar o pedido.");
  }
  if (!paymentMethods.has(paymentMethod)) throw httpError(400, "Selecione uma forma de pagamento valida.");
  if (!rawItems.length || rawItems.length > 50) throw httpError(400, "O pedido deve conter entre 1 e 50 itens.");

  const mergedItems = new Map();
  for (const rawItem of rawItems) {
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
      throw httpError(400, "Um dos itens do pedido e invalido.");
    }
    const productId = Number(rawItem.productId);
    const size = typeof rawItem.size === "string" ? rawItem.size.trim() : "";
    const color = typeof rawItem.color === "string" ? rawItem.color.trim() : "";
    const quantity = Number(rawItem.quantity);
    if (!Number.isSafeInteger(productId) || productId < 1 ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 99 ||
        size.length > 30 || color.length > 40) {
      throw httpError(400, "Um dos itens do pedido e invalido.");
    }
    const key = `${productId}|${size}|${color}`;
    const existing = mergedItems.get(key);
    const combinedQuantity = quantity + (existing ? existing.quantity : 0);
    if (combinedQuantity > 99) throw httpError(400, "A quantidade de cada variacao nao pode passar de 99.");
    mergedItems.set(key, { productId, size, color, quantity: combinedQuantity });
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const items = [];
    let totalCents = 0;
    for (const requestItem of mergedItems.values()) {
      const [rows] = await connection.execute(
        "SELECT id, name, price, stock, sizes, variants FROM products WHERE id = ? FOR UPDATE",
        [requestItem.productId]
      );
      const product = rows[0];
      if (!product) throw httpError(409, "Um produto do carrinho nao esta mais disponivel.");
      const variants = parseVariants(product.variants);
      if (variants.length) {
        const available = stockForVariant(product, requestItem.size, requestItem.color);
        if (available < requestItem.quantity) {
          throw httpError(409, `Estoque insuficiente para ${product.name} (${requestItem.size} / ${requestItem.color}).`);
        }
      } else {
        const sizes = parseSizes(product.sizes);
        if (sizes.length && !sizes.includes(requestItem.size)) {
          throw httpError(409, `O tamanho selecionado de ${product.name} nao esta disponivel.`);
        }
        if (Number(product.stock) < requestItem.quantity) {
          throw httpError(409, `Estoque insuficiente para ${product.name}.`);
        }
      }

      const unitCents = Math.round(Number(product.price) * 100);
      const subtotalCents = unitCents * requestItem.quantity;
      totalCents += subtotalCents;
      if (subtotalCents > 9999999999 || totalCents > 9999999999) {
        throw httpError(400, "O valor total do pedido ultrapassa o limite permitido.");
      }
      items.push({
        ...requestItem,
        productName: product.name,
        unitPrice: unitCents / 100,
        subtotal: subtotalCents / 100
      });
    }

    const [orderResult] = await connection.execute(
      "INSERT INTO orders (customer_name, payment_method, status, total) VALUES (?, ?, 'pending', ?)",
      [customerName, paymentMethod, (totalCents / 100).toFixed(2)]
    );
    for (const item of items) {
      await connection.execute(
        `INSERT INTO order_items
          (order_id, product_id, product_name, variant_size, variant_color, quantity, unit_price, subtotal)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderResult.insertId,
          item.productId,
          item.productName,
          item.size || null,
          item.color || null,
          item.quantity,
          item.unitPrice.toFixed(2),
          item.subtotal.toFixed(2)
        ]
      );
    }
    await connection.commit();
    res.status(201).json({
      id: Number(orderResult.insertId),
      status: "pending",
      total: totalCents / 100,
      paymentMethod
    });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.post("/api/auth/login", loginLimiter, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (username.length > 80 || password.length > 1024) {
    return res.status(401).json({ error: "Usuario ou senha incorretos." });
  }
  const [rows] = await pool.execute(
    "SELECT id, username, password_hash FROM admins WHERE username = ? LIMIT 1",
    [username]
  );
  const admin = rows[0];
  if (!admin || !(await bcrypt.compare(password, admin.password_hash))) {
    return res.status(401).json({ error: "Usuario ou senha incorretos." });
  }

  const token = jwt.sign(
    { username: admin.username },
    jwtSecret,
    {
      subject: String(admin.id),
      issuer: "fj-style",
      audience: "fj-style-admin",
      expiresIn: "8h"
    }
  );
  res.cookie(cookieName, token, { ...cookieOptions, maxAge: 8 * 60 * 60 * 1000 });
  res.json({ id: Number(admin.id), username: admin.username });
});

app.get("/api/auth/me", requireAdmin, (req, res) => {
  res.json(req.admin);
});

app.post("/api/auth/logout", (req, res) => {
  res.clearCookie(cookieName, cookieOptions);
  res.status(204).end();
});

const adminAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Muitas alteracoes de contas. Aguarde alguns minutos." }
});

app.get("/api/admin/users", requireAdmin, async (req, res) => {
  const [rows] = await pool.execute(
    "SELECT id, username, created_at FROM admins ORDER BY created_at ASC, id ASC"
  );
  res.json(rows.map(row => ({
    id: Number(row.id),
    username: row.username,
    createdAt: row.created_at,
    isCurrent: Number(row.id) === req.admin.id
  })));
});

app.post("/api/admin/users", requireAdmin, adminAccountLimiter, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const username = typeof body.username === "string" ? body.username.trim() : "";
  if (!USERNAME_PATTERN.test(username)) {
    throw httpError(400, "O usuario deve ter de 3 a 80 caracteres: letras, numeros, ponto, hifen ou sublinhado.");
  }
  const password = validateNewPassword(body.password);
  const passwordHash = await bcrypt.hash(password, 12);
  try {
    const [result] = await pool.execute(
      "INSERT INTO admins (username, password_hash) VALUES (?, ?)",
      [username, passwordHash]
    );
    res.status(201).json({ id: Number(result.insertId), username });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") throw httpError(409, "Ja existe um administrador com esse usuario.");
    throw error;
  }
});

app.put("/api/admin/users/me/password", requireAdmin, adminAccountLimiter, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = validateNewPassword(body.newPassword);
  const [rows] = await pool.execute(
    "SELECT password_hash FROM admins WHERE id = ? LIMIT 1",
    [req.admin.id]
  );
  if (!rows.length || !(await bcrypt.compare(currentPassword, rows[0].password_hash))) {
    throw httpError(400, "A senha atual esta incorreta.");
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  await pool.execute("UPDATE admins SET password_hash = ? WHERE id = ?", [passwordHash, req.admin.id]);
  res.status(204).end();
});

app.delete("/api/admin/users/:id", requireAdmin, adminAccountLimiter, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw httpError(400, "Identificador de administrador invalido.");
  if (id === req.admin.id) throw httpError(400, "Voce nao pode remover a propria conta.");
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [admins] = await connection.execute("SELECT id FROM admins FOR UPDATE");
    if (!admins.some(admin => Number(admin.id) === id)) throw httpError(404, "Administrador nao encontrado.");
    if (admins.length <= 1) throw httpError(400, "A loja precisa de pelo menos um administrador.");
    await connection.execute("DELETE FROM admins WHERE id = ?", [id]);
    await connection.commit();
    res.status(204).end();
  } catch (error) {
    await connection.rollback();
    if (error.code === "ER_ROW_IS_REFERENCED" || error.code === "ER_ROW_IS_REFERENCED_2") {
      throw httpError(409, "Execute database/migrate-admin-removal.sql para permitir remover administradores com historico de estoque.");
    }
    throw error;
  } finally {
    connection.release();
  }
});

app.get("/api/admin/products", requireAdmin, async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT id, name, category, price, stock, image_url, sizes, variants
     FROM products
     ORDER BY created_at DESC, id DESC`
  );
  res.json(rows.map(serializeProduct));
});

app.get("/api/admin/orders", requireAdmin, async (req, res) => {
  const [orders] = await pool.execute(
    `SELECT id, customer_name, payment_method, status, total, created_at
     FROM orders
     ORDER BY created_at DESC, id DESC
     LIMIT 200`
  );
  const result = [];
  for (const order of orders) {
    const [items] = await pool.execute(
      `SELECT product_id, product_name, variant_size, variant_color, quantity, unit_price, subtotal
       FROM order_items WHERE order_id = ? ORDER BY id`,
      [order.id]
    );
    result.push({
      id: Number(order.id),
      customerName: order.customer_name,
      paymentMethod: order.payment_method,
      status: order.status,
      total: Number(order.total),
      createdAt: order.created_at,
      items: items.map(item => ({
        productId: item.product_id === null ? null : Number(item.product_id),
        name: item.product_name,
        size: item.variant_size,
        color: item.variant_color,
        quantity: Number(item.quantity),
        unitPrice: Number(item.unit_price),
        subtotal: Number(item.subtotal)
      }))
    });
  }
  res.json(result);
});

app.patch("/api/admin/orders/:id/status", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const nextStatus = req.body && req.body.status;
  if (!Number.isSafeInteger(id) || id < 1) throw httpError(400, "Identificador de pedido invalido.");
  if (!["confirmed", "completed", "cancelled"].includes(nextStatus)) {
    throw httpError(400, "Status de pedido invalido.");
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.execute(
      "SELECT id, status FROM orders WHERE id = ? FOR UPDATE",
      [id]
    );
    const order = orders[0];
    if (!order) throw httpError(404, "Pedido nao encontrado.");

    if (nextStatus === "confirmed" && order.status === "pending") {
      const [items] = await connection.execute(
        "SELECT product_id, product_name, variant_size, variant_color, quantity FROM order_items WHERE order_id = ?",
        [id]
      );
      for (const item of items) {
        await changeProductStock(connection, item, -Number(item.quantity), id, req.admin.id);
      }
    } else if (nextStatus === "cancelled" && order.status === "confirmed") {
      const [items] = await connection.execute(
        "SELECT product_id, product_name, variant_size, variant_color, quantity FROM order_items WHERE order_id = ?",
        [id]
      );
      for (const item of items) {
        await changeProductStock(connection, item, Number(item.quantity), id, req.admin.id);
      }
    } else if (nextStatus === "cancelled" && order.status === "pending") {
      // Pending orders do not reserve or deduct stock.
    } else if (nextStatus === "completed" && order.status !== "confirmed") {
      throw httpError(409, "Somente pedidos confirmados podem ser concluidos.");
    } else {
      throw httpError(409, "Esta mudanca de status nao e permitida.");
    }

    await connection.execute("UPDATE orders SET status = ? WHERE id = ?", [nextStatus, id]);
    await connection.commit();
    res.json({ id, status: nextStatus });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.get("/api/admin/stock-movements", requireAdmin, async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT id, product_name, variant_size, variant_color, quantity_change, reason, created_at
     FROM stock_movements
     ORDER BY created_at DESC, id DESC
     LIMIT 200`
  );
  res.json(rows.map(row => ({
    id: Number(row.id),
    productName: row.product_name,
    size: row.variant_size,
    color: row.variant_color,
    quantityChange: Number(row.quantity_change),
    reason: row.reason,
    createdAt: row.created_at
  })));
});

app.post("/api/admin/products/import-local", requireAdmin, async (req, res) => {
  const legacy = req.body && Array.isArray(req.body.products) ? req.body.products : [];
  if (!legacy.length || legacy.length > 500) {
    throw httpError(400, "A importacao deve conter entre 1 e 500 produtos.");
  }
  const products = legacy.map(validateProduct);
  const mapping = [];
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [existing] = await connection.execute("SELECT id FROM products FOR UPDATE");
    if (existing.length) {
      throw httpError(409, "O catalogo MySQL ja possui produtos; a importacao foi cancelada sem alterar dados.");
    }

    for (const product of products) {
      const [result] = await connection.execute(
        `INSERT INTO products (name, category, price, stock, image_url, sizes, variants)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [product.name, product.category, product.price, product.stock, product.image, JSON.stringify(product.sizes), JSON.stringify(product.variants)]
      );
      mapping.push({ legacyId: legacy[mapping.length].id ?? null, id: Number(result.insertId) });
      await recordInitialStock(connection, result.insertId, product, req.admin.id, "Importacao de catalogo local");
    }
    await connection.commit();
    res.status(201).json({ imported: products.length, mapping });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.post("/api/admin/products", requireAdmin, async (req, res) => {
  const product = validateProduct(req.body);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.execute(
      `INSERT INTO products (name, category, price, stock, image_url, sizes, variants)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [product.name, product.category, product.price, product.stock, product.image, JSON.stringify(product.sizes), JSON.stringify(product.variants)]
    );
    await recordInitialStock(connection, result.insertId, product, req.admin.id, "Cadastro inicial");
    await connection.commit();
    res.status(201).json({ ...product, id: Number(result.insertId) });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.put("/api/admin/products/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw httpError(400, "Identificador de produto invalido.");
  const product = validateProduct(req.body);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      "SELECT stock, variants FROM products WHERE id = ? FOR UPDATE",
      [id]
    );
    if (!rows.length) throw httpError(404, "Produto nao encontrado.");
    const previousStock = Number(rows[0].stock);
    const previousVariants = parseVariants(rows[0].variants);
    const [confirmedItems] = await connection.execute(
      `SELECT oi.variant_size, oi.variant_color
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE oi.product_id = ? AND o.status = 'confirmed'`,
      [id]
    );
    if (confirmedItems.length && Boolean(previousVariants.length) !== Boolean(product.variants.length)) {
      throw httpError(409, "Conclua ou cancele os pedidos confirmados antes de alterar o tipo de estoque.");
    }
    if (product.variants.length && confirmedItems.some(item => !product.variants.some(variant =>
      variant.size === (item.variant_size || "") && variant.color === (item.variant_color || "")
    ))) {
      throw httpError(409, "Nao remova variacoes vinculadas a pedidos confirmados.");
    }
    await connection.execute(
      `UPDATE products
       SET name = ?, category = ?, price = ?, stock = ?, image_url = ?, sizes = ?, variants = ?
       WHERE id = ?`,
      [product.name, product.category, product.price, product.stock, product.image, JSON.stringify(product.sizes), JSON.stringify(product.variants), id]
    );
    await recordStockChanges(connection, id, previousStock, previousVariants, product, req.admin.id);
    await connection.commit();
    res.json({ ...product, id });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.delete("/api/admin/products/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw httpError(400, "Identificador de produto invalido.");
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [activeOrderReferences] = await connection.execute(
      `SELECT COUNT(*) AS count
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE oi.product_id = ? AND o.status IN ('pending', 'confirmed')`,
      [id]
    );
    if (Number(activeOrderReferences[0].count) > 0) {
      throw httpError(409, "Cancele ou conclua os pedidos ativos deste produto antes de exclui-lo.");
    }
    const [rows] = await connection.execute(
      "SELECT name, stock, variants FROM products WHERE id = ? FOR UPDATE",
      [id]
    );
    if (!rows.length) throw httpError(404, "Produto nao encontrado.");
    const removedVariants = parseVariants(rows[0].variants);
    if (removedVariants.length) {
      for (const variant of removedVariants) {
        if (Number(variant.stock) > 0) {
          await recordStockMovement(
            connection,
            null,
            rows[0].name,
            -Number(variant.stock),
            "Produto removido do catalogo",
            req.admin.id,
            variant.size || null,
            variant.color || null
          );
        }
      }
    } else if (Number(rows[0].stock) > 0) {
      await recordStockMovement(connection, null, rows[0].name, -Number(rows[0].stock), "Produto removido do catalogo", req.admin.id);
    }
    await connection.execute("DELETE FROM products WHERE id = ?", [id]);
    await connection.commit();
    res.status(204).end();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.use("/api", (req, res) => {
  res.status(404).json({ error: "Rota da API nao encontrada." });
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/:asset", (req, res, next) => {
  const imageFile = /\.(?:png|jpe?g|webp|gif)$/i.test(req.params.asset);
  if (!publicAssets.has(req.params.asset) && !imageFile) return next();
  res.sendFile(path.join(__dirname, req.params.asset));
});

app.use((req, res) => {
  res.status(404).send("Pagina nao encontrada.");
});

app.use((error, req, res, next) => {
  console.error(error);
  const status = Number.isInteger(error.status) ? error.status : 500;
  const message = status < 500 ? error.message : "Erro interno do servidor.";
  res.status(status).json({ error: message });
});

async function start() {
  await pool.query("SELECT 1");
  app.listen(port, () => {
    console.log(`FJ Style rodando em http://localhost:${port}`);
  });
}

start().catch(error => {
  console.error("Nao foi possivel iniciar. Verifique a configuracao e a conexao com o MySQL.", error);
  process.exitCode = 1;
});
