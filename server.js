require("dotenv").config();

const path = require("node:path");
const crypto = require("node:crypto");
const express = require("express");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mysql = require("mysql2/promise");
const { databaseOptions } = require("./lib/db-options");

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
const publicDir = path.join(__dirname, "public");
const isVercel = Boolean(process.env.VERCEL);
// Pix automatico: sem o token do Mercado Pago, o Pix continua sendo combinado pelo WhatsApp.
const mercadoPagoToken = process.env.MP_ACCESS_TOKEN || "";
const pixAutomatic = Boolean(mercadoPagoToken);
const PIX_MINUTES = 30;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Na Vercel cada instancia da funcao abre poucas conexoes para nao esgotar o banco.
const pool = mysql.createPool(databaseOptions(isVercel ? { connectionLimit: 3 } : {}));

app.disable("x-powered-by");
// Na Vercel o pedido passa por um proxy: confia nele para obter o IP real do visitante
// (usado pelos limitadores de tentativas de login e pedidos).
if (isVercel) app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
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

const MAX_PRODUCT_IMAGES = 8;
const UPLOADED_IMAGE = /^\/api\/images\/(\d{1,18})$/;

// Nome de foto da pasta public, URL HTTPS ou foto enviada pelo painel (/api/images/N).
function isSafeImage(image) {
  if (typeof image !== "string" || !image || image.length > 1000) return false;
  const relative = /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(image) && !image.includes("..");
  return relative || /^https:\/\/[^\s]+$/i.test(image) || UPLOADED_IMAGE.test(image);
}

function parseImages(row) {
  let images = [];
  if (Array.isArray(row.images)) images = row.images;
  else if (typeof row.images === "string") {
    try { images = JSON.parse(row.images); } catch { images = []; }
  }
  images = Array.isArray(images) ? images.filter(isSafeImage) : [];
  return images.length ? images : [row.image_url];
}

function uploadedImageIds(images) {
  return images.map(image => UPLOADED_IMAGE.exec(image)).filter(Boolean).map(match => match[1]);
}

// Apaga do banco as fotos enviadas que deixaram de ser usadas pelo produto.
async function deleteUploadedImages(connection, images) {
  const ids = uploadedImageIds(images);
  if (ids.length) {
    await connection.query("DELETE FROM images WHERE id IN (?)", [ids]);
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
    images: parseImages(row),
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
  const rawImages = Array.isArray(body.images) && body.images.length
    ? body.images
    : [body.image];
  const images = [...new Set(rawImages.map(image => typeof image === "string" ? image.trim() : ""))];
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

  if (!name || name.length > 120) throw httpError(400, "Informe um nome com ate 120 caracteres.");
  if (!categories.has(category)) throw httpError(400, "Selecione uma categoria valida.");
  if (!Number.isFinite(price) || price < 0 || price > 99999999) {
    throw httpError(400, "Informe um preco valido.");
  }
  if (!Number.isInteger(stock) || stock < 0 || stock > 2147483647) {
    throw httpError(400, "O estoque deve ser um numero inteiro igual ou maior que zero.");
  }
  if (images.length > MAX_PRODUCT_IMAGES) {
    throw httpError(400, `Um produto pode ter no maximo ${MAX_PRODUCT_IMAGES} fotos.`);
  }
  if (!images.every(isSafeImage)) {
    throw httpError(400, "Envie fotos validas para o produto.");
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
    image: images[0],
    images,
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

async function mercadoPago(method, apiPath, body) {
  let response;
  try {
    response = await fetch(`https://api.mercadopago.com${apiPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${mercadoPagoToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(method === "POST" ? { "X-Idempotency-Key": crypto.randomUUID() } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000)
    });
  } catch (error) {
    console.error("Mercado Pago indisponivel:", error.name);
    throw httpError(502, "Nao foi possivel falar com o Mercado Pago agora.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    // Registra so o codigo e a descricao do erro, nunca o token.
    console.error("Mercado Pago respondeu", response.status, JSON.stringify(data?.errors || data?.message || ""));
    throw httpError(502, "Nao foi possivel falar com o Mercado Pago agora.");
  }
  return data;
}

async function createPixCharge(orderId, total, customerName, email) {
  const amount = total.toFixed(2);
  const mpOrder = await mercadoPago("POST", "/v1/orders", {
    type: "online",
    processing_mode: "automatic",
    external_reference: `fj-${orderId}`,
    total_amount: amount,
    payer: { email, first_name: customerName.split(/\s+/)[0].slice(0, 60) },
    transactions: {
      payments: [{
        amount,
        payment_method: { id: "pix", type: "bank_transfer" },
        expiration_time: `PT${PIX_MINUTES}M`
      }]
    }
  });
  const method = mpOrder?.transactions?.payments?.[0]?.payment_method || {};
  if (!mpOrder?.id || !method.qr_code) {
    console.error("Resposta do Mercado Pago sem QR code para o pedido", orderId);
    throw httpError(502, "O Mercado Pago nao devolveu o QR code do Pix.");
  }
  return {
    mpOrderId: String(mpOrder.id),
    qrCode: method.qr_code,
    qrCodeBase64: method.qr_code_base64 || "",
    ticketUrl: method.ticket_url || ""
  };
}

// Pago o Pix, o pedido e confirmado e o estoque baixado sozinho. Se faltar estoque
// (outra venda no meio do caminho), o pedido fica pago e pendente para a loja resolver.
async function confirmPaidOrder(orderId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.execute("SELECT status FROM orders WHERE id = ? FOR UPDATE", [orderId]);
    if (orders[0]?.status !== "pending") {
      await connection.rollback();
      return;
    }
    const [items] = await connection.execute(
      "SELECT product_id, product_name, variant_size, variant_color, quantity FROM order_items WHERE order_id = ?",
      [orderId]
    );
    for (const item of items) {
      await changeProductStock(connection, item, -Number(item.quantity), orderId, null);
    }
    await connection.execute("UPDATE orders SET status = 'confirmed' WHERE id = ?", [orderId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    console.error(`Pedido #${orderId} pago, mas nao confirmado automaticamente:`, error.message);
  } finally {
    connection.release();
  }
}

// O estado do pagamento vem sempre da API do Mercado Pago, consultada com o token da loja.
// Por isso um aviso falso no webhook nao consegue marcar um pedido como pago.
async function syncPixPayment(order) {
  if (!pixAutomatic || !order.mp_order_id || !["waiting", "expired"].includes(order.payment_status)) {
    return order.payment_status;
  }
  const mpOrder = await mercadoPago("GET", `/v1/orders/${encodeURIComponent(order.mp_order_id)}`);
  const matches = mpOrder.external_reference === `fj-${order.id}` &&
    Math.round(Number(mpOrder.total_amount) * 100) === Math.round(Number(order.total) * 100);
  if (!matches) {
    console.error(`Pedido #${order.id}: dados do Mercado Pago nao conferem.`);
    return order.payment_status;
  }
  let next = order.payment_status;
  if (mpOrder.status === "processed") next = "paid";
  else if (["expired", "canceled", "cancelled", "failed"].includes(mpOrder.status)) next = "expired";
  if (next === order.payment_status) return next;

  const [result] = await pool.execute(
    `UPDATE orders SET payment_status = ?, paid_at = IF(? = 'paid', UTC_TIMESTAMP(), paid_at)
     WHERE id = ? AND payment_status IN ('waiting', 'expired')`,
    [next, next, order.id]
  );
  if (next === "paid" && result.affectedRows) await confirmPaidOrder(order.id);
  return next;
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
    `SELECT id, name, category, price, stock, image_url, images, sizes, variants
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
  const customerEmail = typeof body.customerEmail === "string" ? body.customerEmail.trim() : "";
  const usePix = pixAutomatic && paymentMethod === "Pix";
  if (customerEmail && (customerEmail.length > 254 || !EMAIL_PATTERN.test(customerEmail))) {
    throw httpError(400, "Informe um e-mail valido.");
  }
  if (usePix && !customerEmail) throw httpError(400, "Informe seu e-mail para gerar o Pix.");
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

  let orderId;
  let orderToken;
  let totalCents = 0;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const items = [];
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

    const publicToken = crypto.randomBytes(16).toString("hex");
    const [orderResult] = await connection.execute(
      `INSERT INTO orders (customer_name, customer_email, payment_method, status, total, public_token)
       VALUES (?, ?, ?, 'pending', ?, ?)`,
      [customerName, customerEmail || null, paymentMethod, (totalCents / 100).toFixed(2), publicToken]
    );
    orderId = Number(orderResult.insertId);
    orderToken = publicToken;
    for (const item of items) {
      await connection.execute(
        `INSERT INTO order_items
          (order_id, product_id, product_name, variant_size, variant_color, quantity, unit_price, subtotal)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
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
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  const total = totalCents / 100;
  let pix = null;
  if (usePix) {
    try {
      const charge = await createPixCharge(orderId, total, customerName, customerEmail);
      await pool.execute(
        `UPDATE orders SET payment_status = 'waiting', mp_order_id = ?, pix_qr_code = ?,
           pix_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)
         WHERE id = ?`,
        [charge.mpOrderId, charge.qrCode, PIX_MINUTES, orderId]
      );
      pix = {
        qrCode: charge.qrCode,
        qrCodeBase64: charge.qrCodeBase64,
        ticketUrl: charge.ticketUrl,
        expiresInSeconds: PIX_MINUTES * 60
      };
    } catch (error) {
      // Sem Pix gerado o pedido nao serve: cancela para nao ficar pendente no painel.
      await pool.execute("UPDATE orders SET status = 'cancelled' WHERE id = ?", [orderId]);
      throw httpError(502, "Nao foi possivel gerar o Pix agora. Tente de novo ou escolha outra forma de pagamento.");
    }
  }
  res.status(201).json({ id: orderId, token: orderToken, status: "pending", total, paymentMethod, pix });
});

const paymentStatusLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Muitas consultas. Aguarde alguns minutos." }
});

// Consultado pela tela do Pix a cada poucos segundos. O token aleatorio do pedido
// impede que alguem consulte pedidos de outras pessoas trocando o numero.
app.get("/api/orders/:id/payment", paymentStatusLimiter, async (req, res) => {
  const id = Number(req.params.id);
  const token = typeof req.query.token === "string" ? req.query.token : "";
  if (!Number.isSafeInteger(id) || id < 1 || !/^[a-f0-9]{32}$/.test(token)) {
    throw httpError(404, "Pedido nao encontrado.");
  }
  const [rows] = await pool.execute(
    `SELECT id, status, total, payment_status, mp_order_id,
       GREATEST(TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), pix_expires_at), 0) AS expires_in
     FROM orders WHERE id = ? AND public_token = ? LIMIT 1`,
    [id, token]
  );
  const order = rows[0];
  if (!order) throw httpError(404, "Pedido nao encontrado.");
  let paymentStatus = order.payment_status;
  try {
    paymentStatus = await syncPixPayment(order);
  } catch (error) {
    // Falha momentanea do Mercado Pago: a tela tenta de novo na proxima consulta.
  }
  res.json({ id, paymentStatus, expiresInSeconds: Number(order.expires_in) || 0 });
});

// Configure esta URL no painel do Mercado Pago (Webhooks, evento "Order").
app.post("/api/webhooks/mercadopago", async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const mpOrderId = String(req.query["data.id"] || body.data?.id || "");
  if (pixAutomatic && /^[A-Za-z0-9_-]{6,64}$/.test(mpOrderId)) {
    const [rows] = await pool.execute(
      "SELECT id, status, total, payment_status, mp_order_id FROM orders WHERE mp_order_id = ? LIMIT 1",
      [mpOrderId]
    );
    // Se a consulta ao Mercado Pago falhar, o erro gera 500 e o Mercado Pago reenvia o aviso.
    if (rows[0]) await syncPixPayment(rows[0]);
  }
  res.status(200).json({ received: true });
});

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Muitas fotos enviadas. Aguarde alguns minutos." }
});

// O tipo vem dos primeiros bytes do arquivo, nao do que o navegador declara.
function detectImageType(buffer) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer.length > 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

// Fotos enviadas pelo painel. O navegador ja reduz a foto antes de enviar.
app.post(
  "/api/admin/images",
  requireAdmin,
  uploadLimiter,
  express.raw({ type: () => true, limit: "2mb" }),
  async (req, res) => {
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const mime = detectImageType(data);
    if (!mime) throw httpError(400, "Envie uma foto em JPG, PNG ou WebP.");
    const [result] = await pool.execute("INSERT INTO images (mime, data) VALUES (?, ?)", [mime, data]);
    res.status(201).json({ url: `/api/images/${Number(result.insertId)}` });
  }
);

app.get("/api/images/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw httpError(404, "Foto nao encontrada.");
  const [rows] = await pool.execute("SELECT mime, data FROM images WHERE id = ? LIMIT 1", [id]);
  if (!rows.length) throw httpError(404, "Foto nao encontrada.");
  // Cada foto tem um numero proprio e nunca muda: a CDN da Vercel e o navegador guardam por 1 ano.
  res.set("Cache-Control", "public, max-age=31536000, s-maxage=31536000, immutable");
  res.type(rows[0].mime).send(rows[0].data);
});

app.get("/api/store-config", (req, res) => {
  res.json({ pixAutomatic });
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
    `SELECT id, name, category, price, stock, image_url, images, sizes, variants
     FROM products
     ORDER BY created_at DESC, id DESC`
  );
  res.json(rows.map(serializeProduct));
});

app.get("/api/admin/orders", requireAdmin, async (req, res) => {
  const [orders] = await pool.execute(
    `SELECT id, customer_name, customer_email, payment_method, status, total, payment_status, created_at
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
      customerEmail: order.customer_email,
      paymentMethod: order.payment_method,
      paymentStatus: order.payment_status,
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
        `INSERT INTO products (name, category, price, stock, image_url, images, sizes, variants)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [product.name, product.category, product.price, product.stock, product.image, JSON.stringify(product.images), JSON.stringify(product.sizes), JSON.stringify(product.variants)]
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
      `INSERT INTO products (name, category, price, stock, image_url, images, sizes, variants)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [product.name, product.category, product.price, product.stock, product.image, JSON.stringify(product.images), JSON.stringify(product.sizes), JSON.stringify(product.variants)]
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
      "SELECT stock, variants, image_url, images FROM products WHERE id = ? FOR UPDATE",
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
       SET name = ?, category = ?, price = ?, stock = ?, image_url = ?, images = ?, sizes = ?, variants = ?
       WHERE id = ?`,
      [product.name, product.category, product.price, product.stock, product.image, JSON.stringify(product.images), JSON.stringify(product.sizes), JSON.stringify(product.variants), id]
    );
    await recordStockChanges(connection, id, previousStock, previousVariants, product, req.admin.id);
    await deleteUploadedImages(
      connection,
      parseImages(rows[0]).filter(image => !product.images.includes(image))
    );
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
      "SELECT name, stock, variants, image_url, images FROM products WHERE id = ? FOR UPDATE",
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
    await deleteUploadedImages(connection, parseImages(rows[0]));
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

// Localmente o Express serve o site; na Vercel a pasta public e servida pela CDN.
app.use(express.static(publicDir));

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

// Executado com "node server.js": sobe o servidor local. Na Vercel o app e importado
// por api/index.js e roda como funcao, sem app.listen.
if (require.main === module) {
  start().catch(error => {
    console.error("Nao foi possivel iniciar. Verifique a configuracao e a conexao com o MySQL.", error);
    process.exitCode = 1;
  });
}

module.exports = app;
