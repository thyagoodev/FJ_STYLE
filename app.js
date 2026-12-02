const categories = ["Todos", "Bones", "Camisas", "Camisas de time", "Short jeans", "Calcas", "Acessorios"];
const WHATSAPP_NUMBER = "5579998422565";
const demoProducts = [
  { id: 1, name: "Camiseta Vans Rosa", category: "Camisas", price: 89.90, stock: 8, image: "IMG_3594.png", sizes: ["P", "M", "G", "GG"], variants: [] },
  { id: 2, name: "Short Jeans Branco", category: "Short jeans", price: 119.90, stock: 5, image: "IMG_3594.png", sizes: ["38", "40", "42", "44"], variants: [] },
  { id: 3, name: "Camiseta Nike Green", category: "Camisas", price: 99.90, stock: 11, image: "IMG_3595.jpeg", sizes: ["P", "M", "G", "GG"], variants: [] },
  { id: 4, name: "Short Cargo Branco", category: "Short jeans", price: 129.90, stock: 3, image: "IMG_3595.jpeg", sizes: ["38", "40", "42", "44"], variants: [] },
  { id: 5, name: "Bone Lacoste", category: "Bones", price: 149.90, stock: 6, image: "IMG_3594.png", sizes: ["Unico"], variants: [] },
  { id: 6, name: "Calca Jeans Azul", category: "Calcas", price: 159.90, stock: 7, image: "IMG_3595.jpeg", sizes: ["38", "40", "42", "44"], variants: [] }
];

let products = [];
let adminProducts = [];
let adminOrders = [];
let stockMovements = [];
let legacyProducts = load("fj_products", []);
if (!Array.isArray(legacyProducts)) legacyProducts = [];
let cart = load("fj_cart", []);
let activeCategory = "Todos";
let catalogReady = false;
const LOW_STOCK_THRESHOLD = 3;

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; }
  catch { return fallback; }
}
function save(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers
    }
  });
  if (response.status === 204) return null;
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    const error = new Error(`A API respondeu com formato invalido (HTTP ${response.status}).`);
    error.status = response.status;
    throw error;
  }
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || "Nao foi possivel concluir a operacao.");
    error.status = response.status;
    throw error;
  }
  return result;
}

async function loadProducts() {
  try {
    const databaseProducts = await api("/api/products");
    if (!databaseProducts.length && legacyProducts.length) {
      products = legacyProducts;
      catalogReady = false;
      document.getElementById("catalogStatus").textContent =
        "Seus produtos antigos ainda estao salvos neste navegador. Entre no painel para importa-los para o MySQL.";
      document.getElementById("catalogStatus").hidden = false;
    } else if (!databaseProducts.length) {
      products = demoProducts;
      catalogReady = false;
      document.getElementById("catalogStatus").textContent =
        "Exemplos temporarios: ainda nao ha produtos cadastrados no MySQL. Cadastre seus produtos reais pelo painel.";
      document.getElementById("catalogStatus").hidden = false;
    } else {
      products = databaseProducts;
      catalogReady = true;
      document.getElementById("catalogStatus").hidden = true;
    }
    renderProducts();
    renderCart();
  } catch (error) {
    console.error("Falha ao carregar o catalogo:", error);
    products = legacyProducts.length ? legacyProducts : demoProducts;
    catalogReady = false;
    document.getElementById("catalogStatus").textContent = legacyProducts.length
      ? "Exibindo os produtos salvos neste navegador. Conecte o MySQL e importe-os pelo painel para reativar as compras."
      : "Exemplos temporarios: conecte o servidor e o MySQL para cadastrar e publicar o catalogo real.";
    document.getElementById("catalogStatus").hidden = false;
    renderProducts();
    renderCart();
  }
}

function money(value) {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
function hasLowStock(product) {
  return product.stock > 0 && (
    product.stock <= LOW_STOCK_THRESHOLD ||
    (product.variants || []).some(variant =>
      Number(variant.stock) > 0 && Number(variant.stock) <= LOW_STOCK_THRESHOLD
    )
  );
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}
function toast(message) {
  const element = document.getElementById("toast");
  element.textContent = message;
  element.classList.add("show");
  setTimeout(() => element.classList.remove("show"), 2200);
}

function renderCategories() {
  document.getElementById("categoryNav").innerHTML = categories.map(category =>
    `<button class="category-link ${category === activeCategory ? "active" : ""}" data-category="${category}">
      ${category}
    </button>`
  ).join("");
}

function renderProducts() {
  const search = document.getElementById("searchInput").value.trim().toLowerCase();
  const availability = document.getElementById("availabilityFilter").value;
  const sort = document.getElementById("sortFilter").value;
  const filtered = products.filter(product =>
    (activeCategory === "Todos" || product.category === activeCategory) &&
    (!search || product.name.toLowerCase().includes(search) || product.category.toLowerCase().includes(search)) &&
    (availability !== "available" || product.stock > 0)
  );
  if (sort === "price-asc") filtered.sort((a, b) => a.price - b.price);
  if (sort === "price-desc") filtered.sort((a, b) => b.price - a.price);
  if (sort === "name") filtered.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  document.getElementById("catalogTitle").textContent =
    activeCategory === "Todos" ? "Produtos" : activeCategory;

  document.getElementById("productsGrid").innerHTML = filtered.map(product => `
    <article class="product-card">
      <div class="product-image" data-product="${product.id}">
        <img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}">
        ${product.stock === 0 ? `<span class="product-badge">Esgotado</span>` : hasLowStock(product) ? `<span class="product-badge">Poucas unidades</span>` : ""}
      </div>
      <div class="product-info">
        <span class="product-category">${escapeHtml(product.category)}</span>
        <h3 class="product-name">${escapeHtml(product.name)}</h3>
        <div class="product-bottom">
          <span class="product-price">${money(product.price)}</span>
          <button class="add-button" data-add="${product.id}" ${product.stock === 0 || !catalogReady ? "disabled" : ""} aria-label="Adicionar ${escapeHtml(product.name)}">+</button>
        </div>
      </div>
    </article>
  `).join("") || `<p>Nenhum produto encontrado.</p>`;
}

function openProduct(id) {
  const product = products.find(item => item.id === id);
  if (!product) return;
  const sizes = product.sizes || [];
  const colors = product.colors || [];
  let selectedSize = sizes[0] || "";
  let selectedColor = colors[0] || "";
  document.getElementById("productDetail").innerHTML = `
    <div class="product-detail">
      <div class="product-detail-image"><img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}"></div>
      <div class="product-detail-copy">
        <span class="product-category">${escapeHtml(product.category)}</span>
        <h2>${escapeHtml(product.name)}</h2>
        <div class="detail-price">${money(product.price)}</div>
        ${sizes.length ? `<span class="option-label">Tamanho</span>
          <div class="size-options">${sizes.map((size, index) =>
            `<button class="size-option ${index === 0 ? "active" : ""}" data-size="${escapeHtml(size)}">${escapeHtml(size)}</button>`
          ).join("")}</div>` : ""}
        ${colors.length ? `<span class="option-label">Cor</span>
          <div class="size-options">${colors.map((color, index) =>
            `<button class="size-option color-option ${index === 0 ? "active" : ""}" data-color="${escapeHtml(color)}">${escapeHtml(color)}</button>`
          ).join("")}</div>` : ""}
        <p class="variant-availability" id="variantAvailability"></p>
        <button class="primary-button detail-add" id="detailAdd">Adicionar ao carrinho</button>
      </div>
    </div>
  `;
  document.querySelectorAll("[data-size]").forEach(button => button.onclick = () => {
    document.querySelectorAll("[data-size]").forEach(item => item.classList.remove("active"));
    button.classList.add("active");
    selectedSize = button.dataset.size;
    updateVariantAvailability();
  });
  document.querySelectorAll("[data-color]").forEach(button => button.onclick = () => {
    document.querySelectorAll("[data-color]").forEach(item => item.classList.remove("active"));
    button.classList.add("active");
    selectedColor = button.dataset.color;
    updateVariantAvailability();
  });
  function updateVariantAvailability() {
    const available = variantStock(product, selectedSize, selectedColor);
    document.getElementById("variantAvailability").textContent =
      available > 0 ? `${available} unidade(s) disponivel(is)` : "Esta variacao esta esgotada";
    document.getElementById("detailAdd").disabled = !catalogReady || available < 1;
  }
  document.getElementById("detailAdd").onclick = () => addToCart(product.id, selectedSize, selectedColor);
  updateVariantAvailability();
  document.getElementById("productDialog").showModal();
}

function variantStock(product, size, color) {
  const variants = product.variants || [];
  if (!variants.length) return Number(product.stock);
  const variant = variants.find(item => item.size === size && item.color === color);
  return variant ? Number(variant.stock) : 0;
}

function addToCart(id, size = null, color = null) {
  if (!catalogReady) {
    toast("Importe os produtos para o catalogo antes de comprar.");
    return;
  }
  const product = products.find(item => item.id === id);
  if (!product || variantStock(product, size || "", color || "") === 0) return;
  const key = `${id}::${size || ""}::${color || ""}`;
  const existing = cart.find(item => item.key === key);
  if (existing && existing.quantity >= variantStock(product, size || "", color || "")) {
    toast("Nao ha mais unidades dessa variacao.");
    return;
  }
  if (existing) existing.quantity++;
  else cart.push({ key, id, size, color, quantity: 1 });
  save("fj_cart", cart);
  renderCart();
  toast("Produto adicionado ao carrinho");
  updateCartCount();
}

function updateCartCount() {
  document.getElementById("cartCount").textContent =
    cart.reduce((total, item) => total + item.quantity, 0);
}

function renderCart() {
  if (catalogReady) {
    cart = cart.filter(item => products.some(product => product.id === item.id));
    save("fj_cart", cart);
  }
  updateCartCount();
  if (!cart.length) {
    document.getElementById("cartItems").innerHTML =
      `<div class="empty-cart">Seu carrinho esta vazio</div>`;
    document.getElementById("cartFooter").innerHTML = "";
    return;
  }

  document.getElementById("cartItems").innerHTML = cart.map(item => {
    const product = products.find(productItem => productItem.id === item.id);
    if (!product) return "";
    return `<div class="cart-item">
      <img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}">
      <div>
        <strong>${escapeHtml(product.name)}</strong>
        ${item.size ? `<small>Tamanho: ${escapeHtml(item.size)}</small>` : ""}
        ${item.color ? `<small>Cor: ${escapeHtml(item.color)}</small>` : ""}
        <div class="qty">
          <button data-cart-minus="${escapeHtml(item.key)}">-</button>
          <span>${item.quantity}</span>
          <button data-cart-plus="${escapeHtml(item.key)}">+</button>
        </div>
      </div>
      <button class="remove-item" data-cart-remove="${escapeHtml(item.key)}" aria-label="Remover">&times;</button>
    </div>`;
  }).join("");

  const total = cart.reduce((sum, item) => {
    const product = products.find(productItem => productItem.id === item.id);
    return sum + (product ? product.price * item.quantity : 0);
  }, 0);
  document.getElementById("cartFooter").innerHTML = `
    <div class="cart-total"><span>Total</span><span>${money(total)}</span></div>
    <button class="primary-button checkout-button" id="checkoutButton" ${!catalogReady ? "disabled" : ""}>Finalizar pelo WhatsApp</button>
    <p class="checkout-note">Conclua o pedido e combine a entrega pelo WhatsApp.</p>
  `;

  document.querySelectorAll("[data-cart-minus]").forEach(button => button.onclick = () => changeQuantity(button.dataset.cartMinus, -1));
  document.querySelectorAll("[data-cart-plus]").forEach(button => button.onclick = () => changeQuantity(button.dataset.cartPlus, 1));
  document.querySelectorAll("[data-cart-remove]").forEach(button => button.onclick = () => removeCartItem(button.dataset.cartRemove));
  document.getElementById("checkoutButton").onclick = checkout;
}

function changeQuantity(key, delta) {
  const item = cart.find(cartItem => cartItem.key === key);
  if (!item) return;
  const product = products.find(productItem => productItem.id === item.id);
  if (delta > 0 && product &&
      item.quantity >= variantStock(product, item.size || "", item.color || "")) {
    toast("Nao ha mais unidades dessa variacao.");
    return;
  }
  item.quantity += delta;
  if (item.quantity <= 0) cart = cart.filter(cartItem => cartItem.key !== key);
  save("fj_cart", cart);
  renderCart();
}
function removeCartItem(key) {
  cart = cart.filter(item => item.key !== key);
  save("fj_cart", cart);
  renderCart();
}
function checkout() {
  if (!catalogReady || !cart.length) {
    toast("Seu carrinho esta vazio");
    return;
  }
  document.getElementById("checkoutDialog").showModal();
}

async function submitCheckout(event) {
  event.preventDefault();
  const submitButton = document.getElementById("placeOrderButton");
  const form = new FormData(event.currentTarget);
  const customerName = form.get("customerName").trim();
  const paymentMethod = form.get("paymentMethod");
  const productLines = cart.map(item => {
    const product = products.find(productItem => productItem.id === item.id);
    if (!product) return null;
    return `- ${product.name}${item.size ? ` | Tam.: ${item.size}` : ""}${item.color ? ` | Cor: ${item.color}` : ""} x${item.quantity}`;
  });
  if (productLines.some(line => !line)) {
    toast("Atualize o carrinho: um produto nao esta mais no catalogo.");
    return;
  }
  const items = cart.map(item => ({
    productId: item.id,
    size: item.size || "",
    color: item.color || "",
    quantity: item.quantity
  }));
  submitButton.disabled = true;
  try {
    const order = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({ customerName, paymentMethod, items })
    });
    const message = encodeURIComponent([
      `Ola! Quero concluir o pedido #${order.id} da FJ Style.`,
      `Cliente: ${customerName}`,
      `Pagamento escolhido: ${paymentMethod}`,
      "Entrega: combinar pelo WhatsApp.",
      "",
      ...productLines,
      `Total: ${money(order.total)}`,
      "",
      "Por favor, confirme a disponibilidade e combine a entrega."
    ].join("\n"));
    cart = [];
    save("fj_cart", cart);
    renderCart();
    document.getElementById("checkoutDialog").close();
    document.getElementById("cartDialog").close();
    window.location.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${message}`;
  } catch (error) {
    toast(error.message);
    submitButton.disabled = false;
  }
}

async function openAdmin() {
  document.getElementById("adminContent").innerHTML = `
    <div class="login-panel">
      <form class="login-box" id="loginForm">
        <p class="eyebrow">FJ Style</p>
        <h2>Area administrativa</h2>
        <input id="adminUser" placeholder="Usuario" autocomplete="username" required>
        <input id="adminPassword" type="password" placeholder="Senha" autocomplete="current-password" required>
        <p class="login-error" id="loginError" role="alert"></p>
        <button class="primary-button" type="submit">Entrar</button>
      </form>
    </div>
  `;
  const dialog = document.getElementById("adminDialog");
  if (!dialog.open) dialog.showModal();
  document.getElementById("loginForm").onsubmit = async event => {
    event.preventDefault();
    const user = document.getElementById("adminUser").value.trim();
    const password = document.getElementById("adminPassword").value;
    const errorElement = document.getElementById("loginError");
    errorElement.textContent = "";
    try {
      await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: user, password })
      });
      await renderAdmin();
    } catch (error) {
      errorElement.textContent = error.message;
    }
  };
  try {
    await api("/api/auth/me");
    await renderAdmin();
  } catch (error) {
    if (error.status !== 401) {
      document.getElementById("loginError").textContent =
        "Nao foi possivel conectar ao servidor administrativo.";
    }
  }
}

async function renderAdmin(view = "dashboard") {
  try {
    await api("/api/auth/me");
    const requests = [];
    if (view !== "new") requests.push(api("/api/admin/products").then(result => { adminProducts = result; }));
    if (view === "dashboard" || view === "orders") {
      requests.push(api("/api/admin/orders").then(result => { adminOrders = result; }));
    }
    if (view === "stock") {
      requests.push(api("/api/admin/stock-movements").then(result => { stockMovements = result; }));
    }
    await Promise.all(requests);
  } catch (error) {
    toast(error.message);
    if (error.status === 401) await openAdmin();
    return;
  }

  document.getElementById("adminContent").innerHTML = `
    <div class="admin-panel">
      <aside class="admin-nav">
        <div class="admin-brand"><img src="logo.jpeg" alt="FJ Style"></div>
        <button class="${view === "dashboard" ? "active" : ""}" data-admin-view="dashboard">Dashboard</button>
        <button class="${view === "products" ? "active" : ""}" data-admin-view="products">Produtos</button>
        <button class="${view === "orders" ? "active" : ""}" data-admin-view="orders">Pedidos</button>
        <button class="${view === "stock" ? "active" : ""}" data-admin-view="stock">Estoque</button>
        <button class="${view === "new" ? "active" : ""}" data-admin-view="new">Novo produto</button>
        <button id="adminLogout">Sair</button>
      </aside>
      <main class="admin-main" id="adminMain"></main>
    </div>
  `;
  document.querySelectorAll("[data-admin-view]").forEach(button =>
    button.onclick = () => renderAdmin(button.dataset.adminView)
  );
  document.getElementById("adminLogout").onclick = async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
      await openAdmin();
    } catch (error) {
      toast(error.message);
    }
  };
  if (view === "new") renderProductForm();
  else if (view === "products") renderAdminProducts();
  else if (view === "orders") renderAdminOrders();
  else if (view === "stock") renderStockMovements();
  else renderDashboard();
}

function renderDashboard() {
  const totalStock = adminProducts.reduce((sum, product) => sum + Number(product.stock), 0);
  const value = adminProducts.reduce((sum, product) => sum + product.price * Number(product.stock), 0);
  const lowStock = adminProducts.filter(hasLowStock).length;
  const pendingOrders = adminOrders.filter(order => order.status === "pending").length;
  document.getElementById("adminMain").innerHTML = `
    <div class="admin-header"><h2>Dashboard</h2>${legacyImportButton()}</div>
    <div class="stats">
      <div class="stat"><span>Produtos</span><strong>${adminProducts.length}</strong></div>
      <div class="stat"><span>Itens em estoque</span><strong>${totalStock}</strong></div>
      <div class="stat"><span>Valor em estoque</span><strong>${money(value)}</strong></div>
      <div class="stat"><span>Estoque baixo</span><strong>${lowStock}</strong></div>
      <div class="stat"><span>Pedidos pendentes</span><strong>${pendingOrders}</strong></div>
    </div>
    ${adminProductTable()}
  `;
  bindLegacyImport();
  bindAdminTable();
}

function renderAdminProducts() {
  document.getElementById("adminMain").innerHTML = `
    <div class="admin-header"><h2>Produtos</h2><div class="admin-header-actions">${legacyImportButton()}<button class="outline-button" id="exportProductsButton">Exportar CSV</button><button class="primary-button" id="newProductButton">Novo produto</button></div></div>
    ${adminProductTable()}
  `;
  document.getElementById("newProductButton").onclick = () => renderAdmin("new");
  document.getElementById("exportProductsButton").onclick = exportProductsCsv;
  bindLegacyImport();
  bindAdminTable();
}

function renderAdminOrders() {
  const statusLabels = {
    pending: "Pendente",
    confirmed: "Confirmado",
    completed: "Concluido",
    cancelled: "Cancelado"
  };
  document.getElementById("adminMain").innerHTML = `
    <div class="admin-header"><h2>Pedidos</h2></div>
    <div class="admin-table-wrap"><table class="admin-table">
      <thead><tr><th>Pedido</th><th>Cliente</th><th>Itens</th><th>Pagamento</th><th>Total</th><th>Status</th><th>Data</th><th>Acoes</th></tr></thead>
      <tbody>${adminOrders.map(order => `
        <tr>
          <td>#${order.id}</td>
          <td>${escapeHtml(order.customerName)}</td>
          <td class="order-items">${order.items.map(item =>
            `${escapeHtml(item.name)}${item.size ? ` (${escapeHtml(item.size)})` : ""}${item.color ? ` / ${escapeHtml(item.color)}` : ""} x${item.quantity}`
          ).join("<br>")}</td>
          <td>${escapeHtml(order.paymentMethod)}</td>
          <td>${money(order.total)}</td>
          <td><span class="order-status ${order.status}">${statusLabels[order.status] || escapeHtml(order.status)}</span></td>
          <td>${new Date(order.createdAt).toLocaleString("pt-BR")}</td>
          <td><div class="table-actions">
            ${order.status === "pending" ? `<button data-order-id="${order.id}" data-order-status="confirmed">Confirmar</button><button data-order-id="${order.id}" data-order-status="cancelled">Cancelar</button>` : ""}
            ${order.status === "confirmed" ? `<button data-order-id="${order.id}" data-order-status="completed">Concluir</button><button data-order-id="${order.id}" data-order-status="cancelled">Cancelar</button>` : ""}
          </div></td>
        </tr>
      `).join("") || `<tr><td colspan="8">Ainda nao ha pedidos.</td></tr>`}</tbody>
    </table></div>
    <p class="checkout-note">Ao confirmar, o estoque das variacoes e baixado. Ao cancelar um pedido confirmado, as unidades retornam ao estoque.</p>
  `;
  document.querySelectorAll("[data-order-id]").forEach(button => {
    button.onclick = async () => {
      button.disabled = true;
      try {
        await api(`/api/admin/orders/${button.dataset.orderId}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status: button.dataset.orderStatus })
        });
        await renderAdmin("orders");
        await loadProducts();
        toast("Status do pedido atualizado.");
      } catch (error) {
        button.disabled = false;
        toast(error.message);
      }
    };
  });
}

function renderStockMovements() {
  document.getElementById("adminMain").innerHTML = `
    <div class="admin-header"><h2>Historico de estoque</h2></div>
    <div class="admin-table-wrap"><table class="admin-table">
      <thead><tr><th>Data</th><th>Produto</th><th>Movimento</th><th>Motivo</th></tr></thead>
      <tbody>${stockMovements.map(movement => `
        <tr>
          <td>${new Date(movement.createdAt).toLocaleString("pt-BR")}</td>
          <td>${escapeHtml(movement.productName)}${movement.size ? ` (${escapeHtml(movement.size)})` : ""}${movement.color ? ` / ${escapeHtml(movement.color)}` : ""}</td>
          <td>${movement.quantityChange > 0 ? "+" : ""}${movement.quantityChange}</td>
          <td>${escapeHtml(movement.reason)}</td>
        </tr>
      `).join("") || `<tr><td colspan="4">Ainda nao ha movimentacoes.</td></tr>`}</tbody>
    </table></div>
  `;
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function exportProductsCsv() {
  const rows = [
    ["Produto", "Categoria", "Preco", "Estoque", "Tamanhos", "Variacoes"],
    ...adminProducts.map(product => [
      product.name,
      product.category,
      product.price.toFixed(2),
      product.stock,
      product.sizes.join(", "),
      (product.variants || []).map(variant =>
        `${variant.size};${variant.color};${variant.stock}`
      ).join(" | ")
    ])
  ];
  const csv = "\uFEFF" + rows.map(row => row.map(csvCell).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "fj-style-estoque.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function legacyImportButton() {
  return adminProducts.length === 0 && legacyProducts.length
    ? `<button class="outline-button" id="importLegacyButton">Importar produtos antigos (${legacyProducts.length})</button>`
    : "";
}

function bindLegacyImport() {
  const button = document.getElementById("importLegacyButton");
  if (!button) return;
  button.onclick = async () => {
    button.disabled = true;
    try {
      const imported = await api("/api/admin/products/import-local", {
        method: "POST",
        body: JSON.stringify({ products: legacyProducts })
      });
      const importedIds = new Map(imported.mapping.map(item => [String(item.legacyId), item.id]));
      cart = cart.map(item => {
        const newId = importedIds.get(String(item.id));
        if (!newId) return item;
        return {
          ...item,
          id: newId,
          key: `${newId}::${item.size || ""}::${item.color || ""}`
        };
      });
      save("fj_cart", cart);
      localStorage.removeItem("fj_products");
      legacyProducts = [];
      await loadProducts();
      await renderAdmin("products");
      toast("Produtos antigos importados para o MySQL.");
    } catch (error) {
      button.disabled = false;
      toast(error.message);
    }
  };
}

function adminProductTable() {
  return `<div class="admin-table-wrap"><table class="admin-table">
    <thead><tr><th>Foto</th><th>Produto</th><th>Categoria</th><th>Preco</th><th>Estoque</th><th>Status</th><th>Acoes</th></tr></thead>
    <tbody>${adminProducts.map(product => `
      <tr>
        <td><img class="table-thumb" src="${escapeHtml(product.image)}" alt=""></td>
        <td><strong>${escapeHtml(product.name)}</strong></td>
        <td>${escapeHtml(product.category)}</td>
        <td>${money(product.price)}</td>
        <td>${product.stock}</td>
        <td><span class="stock-level ${product.stock === 0 ? "out" : hasLowStock(product) ? "low" : ""}">${product.stock === 0 ? "Esgotado" : hasLowStock(product) ? "Repor" : "Disponivel"}</span></td>
        <td><div class="table-actions">
          <button data-edit="${product.id}">Editar</button>
          <button data-delete="${product.id}">Excluir</button>
        </div></td>
      </tr>
    `).join("")}</tbody>
  </table></div>`;
}

function bindAdminTable() {
  document.querySelectorAll("[data-edit]").forEach(button =>
    button.onclick = () => renderProductForm(adminProducts.find(product => product.id === Number(button.dataset.edit)))
  );
  document.querySelectorAll("[data-delete]").forEach(button =>
    button.onclick = async () => {
      if (!confirm("Excluir este produto?")) return;
      try {
        await api(`/api/admin/products/${button.dataset.delete}`, { method: "DELETE" });
        await loadProducts();
        await renderAdmin("products");
        toast("Produto excluido");
      } catch (error) {
        toast(error.message);
      }
    }
  );
}

function renderProductForm(product = null) {
  document.getElementById("adminMain").innerHTML = `
    <div class="admin-header"><h2>${product ? "Editar produto" : "Novo produto"}</h2></div>
    <form class="product-form" id="productForm">
      <label>Nome<input name="name" value="${escapeHtml(product?.name || "")}" required></label>
      <label>Categoria<select name="category">${categories.filter(category => category !== "Todos").map(category =>
        `<option ${product?.category === category ? "selected" : ""}>${category}</option>`
      ).join("")}</select></label>
      <label>Preco<input name="price" type="number" min="0" step="0.01" value="${product?.price || ""}" required></label>
      <label>Estoque total (sem variacoes)<input name="stock" type="number" min="0" step="1" value="${product?.stock || 0}" required></label>
      <label>Tamanhos<input name="sizes" value="${escapeHtml(product?.sizes.join(", ") || "P, M, G, GG")}" placeholder="P, M, G, GG"></label>
      <label>Imagem URL<input name="image" value="${escapeHtml(product?.image || "")}" placeholder="IMG_3594.png ou https://..."></label>
      <label class="full">Estoque por tamanho/cor
        <textarea name="variants" rows="5" placeholder="Uma variacao por linha: tamanho; cor; quantidade&#10;Exemplo: M;Preto;3">${escapeHtml((product?.variants || []).map(variant => `${variant.size}; ${variant.color}; ${variant.stock}`).join("\n"))}</textarea>
        <small>Quando preencher variacoes, o estoque total sera calculado automaticamente.</small>
      </label>
      <div class="full"><button class="primary-button" type="submit">${product ? "Salvar alteracoes" : "Cadastrar produto"}</button></div>
    </form>
  `;
  document.getElementById("productForm").onsubmit = async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const variantLines = form.get("variants").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const variants = variantLines.map(line => {
      const columns = line.split(";").map(value => value.trim());
      if (columns.length !== 3 || (!columns[0] && !columns[1]) || !/^\d+$/.test(columns[2])) return null;
      return { size: columns[0], color: columns[1], stock: Number(columns[2]) };
    });
    if (variants.some(variant => !variant)) {
      toast("Use uma linha por variacao no formato tamanho; cor; quantidade.");
      return;
    }
    const data = {
      name: form.get("name").trim(),
      category: form.get("category"),
      price: Number(form.get("price")),
      sizes: form.get("sizes").split(",").map(size => size.trim()).filter(Boolean),
      variants,
      stock: Number(form.get("stock")),
      image: form.get("image").trim() || "IMG_3595.jpeg"
    };
    if (data.variants.length) {
      data.stock = data.variants.reduce((total, variant) => total + variant.stock, 0);
    }
    try {
      await api(product ? `/api/admin/products/${product.id}` : "/api/admin/products", {
        method: product ? "PUT" : "POST",
        body: JSON.stringify(data)
      });
      await loadProducts();
      await renderAdmin("products");
      toast(product ? "Produto atualizado" : "Produto cadastrado");
    } catch (error) {
      toast(error.message);
    }
  };
}

document.getElementById("menuButton").onclick = () => {
  document.getElementById("sidebar").classList.add("open");
  document.getElementById("overlay").classList.add("show");
};
function closeMenu() {
  document.getElementById("sidebar").classList.remove("open");
  document.getElementById("overlay").classList.remove("show");
}
document.getElementById("closeMenu").onclick = closeMenu;
document.getElementById("overlay").onclick = closeMenu;
document.getElementById("categoryNav").onclick = event => {
  const button = event.target.closest("[data-category]");
  if (!button) return;
  activeCategory = button.dataset.category;
  renderCategories();
  renderProducts();
  closeMenu();
  document.getElementById("catalog").scrollIntoView();
};
document.getElementById("productsGrid").onclick = event => {
  const add = event.target.closest("[data-add]");
  const image = event.target.closest("[data-product]");
  if (add) openProduct(Number(add.dataset.add));
  else if (image) openProduct(Number(image.dataset.product));
};
document.getElementById("filtersButton").onclick = () => {
  const panel = document.getElementById("filterPanel");
  const isOpen = panel.classList.toggle("open");
  document.getElementById("filtersButton").setAttribute("aria-expanded", String(isOpen));
};
document.getElementById("availabilityFilter").onchange = renderProducts;
document.getElementById("sortFilter").onchange = renderProducts;
document.getElementById("searchButton").onclick = () =>
  document.getElementById("searchWrap").classList.toggle("open");
document.getElementById("searchInput").oninput = renderProducts;
document.getElementById("shopButton").onclick = () =>
  document.getElementById("catalog").scrollIntoView();
document.getElementById("cartButton").onclick = () => {
  renderCart();
  document.getElementById("cartDialog").showModal();
};
document.getElementById("adminButton").onclick = openAdmin;
document.getElementById("checkoutForm").onsubmit = submitCheckout;
document.querySelectorAll("[data-close-dialog]").forEach(button =>
  button.onclick = () => button.closest("dialog").close()
);

renderCategories();
renderCart();
loadProducts();
