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
let adminUsers = [];
let currentAdmin = null;
let legacyProducts = load("fj_products", []);
if (!Array.isArray(legacyProducts)) legacyProducts = [];
let cart = load("fj_cart", []);
let activeCategory = "Todos";
let catalogReady = false;
let pixAutomatic = false;
let pixPolling = null;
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

const categoryLabels = {
  Bones: "Bonés",
  Calcas: "Calças",
  Acessorios: "Acessórios"
};
function categoryLabel(category) {
  return categoryLabels[category] || category;
}
function renderCategories() {
  document.getElementById("categoryNav").innerHTML = categories.map(category =>
    `<button class="category-link ${category === activeCategory ? "active" : ""}" data-category="${category}">${categoryLabel(category)}</button>`
  ).join("");
  document.getElementById("categoryChips").innerHTML = categories.map(category =>
    `<button class="category-chip ${category === activeCategory ? "active" : ""}" data-category="${category}" role="tab" aria-selected="${category === activeCategory}">${categoryLabel(category)}</button>`
  ).join("");
  document.querySelectorAll("#headerNav [data-category]").forEach(button =>
    button.classList.toggle("active", button.dataset.category === activeCategory)
  );
}
function renderSkeletons(count = 8) {
  document.getElementById("productsGrid").innerHTML = Array.from({ length: count }, () =>
    `<div class="skeleton-card" aria-hidden="true"><div class="sk-img"></div><div class="sk-line"></div><div class="sk-line short"></div></div>`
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
    activeCategory === "Todos" ? "Produtos" : categoryLabel(activeCategory);
  document.getElementById("resultsCount").textContent =
    `${filtered.length} ${filtered.length === 1 ? "produto" : "produtos"}`;

  document.getElementById("productsGrid").innerHTML = filtered.map((product, index) => {
    const soldOut = product.stock === 0;
    const low = !soldOut && hasLowStock(product);
    return `
    <article class="product-card ${soldOut ? "sold-out" : ""}" style="--i:${Math.min(index, 12)}">
      <div class="product-image" data-product="${product.id}">
        <img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}" loading="lazy">
        ${soldOut ? `<span class="product-badge out">Esgotado</span>` : low ? `<span class="product-badge">Últimas unidades</span>` : ""}
        <span class="quick-view">Ver detalhes</span>
      </div>
      <div class="product-info">
        <span class="product-category">${escapeHtml(categoryLabel(product.category))}</span>
        <h3 class="product-name">${escapeHtml(product.name)}</h3>
        <span class="product-price">${money(product.price)}</span>
        <button class="add-button" data-add="${product.id}" ${soldOut ? "disabled" : ""} aria-label="Comprar ${escapeHtml(product.name)}">${soldOut ? "Esgotado" : "Comprar"}</button>
      </div>
    </article>`;
  }).join("") || `<div class="empty-state"><strong>Nenhum produto encontrado</strong>Tente outra busca ou categoria.</div>`;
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
      <div class="product-detail-gallery">
        <div class="product-detail-image"><img id="detailMainImage" src="${escapeHtml(productImages(product)[0])}" alt="${escapeHtml(product.name)}"></div>
        ${productImages(product).length > 1 ? `<div class="detail-thumbs">${productImages(product).map((image, index) =>
          `<button type="button" class="detail-thumb ${index === 0 ? "active" : ""}" data-detail-image="${escapeHtml(image)}" aria-label="Ver foto ${index + 1}"><img src="${escapeHtml(image)}" alt=""></button>`
        ).join("")}</div>` : ""}
      </div>
      <div class="product-detail-copy">
        <span class="product-category">${escapeHtml(categoryLabel(product.category))}</span>
        <h2>${escapeHtml(product.name)}</h2>
        <div class="detail-price">${money(product.price)}</div>
        <div class="detail-pix">Pagamento via Pix, cartão ou dinheiro</div>
        ${sizes.length ? `<div class="option-label-row"><span class="option-label">Tamanho</span>${sizes.some(size => size !== "Unico") ? `<button type="button" class="size-guide-link" data-open-dialog="sizeGuideDialog">Guia de tamanhos</button>` : ""}</div>
          <div class="size-options">${sizes.map((size, index) =>
            `<button class="size-option ${index === 0 ? "active" : ""}" data-size="${escapeHtml(size)}">${escapeHtml(size)}</button>`
          ).join("")}</div>` : ""}
        ${colors.length ? `<span class="option-label">Cor</span>
          <div class="size-options">${colors.map((color, index) =>
            `<button class="size-option color-option ${index === 0 ? "active" : ""}" data-color="${escapeHtml(color)}">${escapeHtml(color)}</button>`
          ).join("")}</div>` : ""}
        <p class="variant-availability" id="variantAvailability"></p>
        <button class="primary-button detail-add" id="detailAdd">Adicionar ao carrinho</button>
        <ul class="detail-perks">
          <li>Pedido finalizado pelo WhatsApp</li>
          <li>Entrega combinada diretamente com a loja</li>
        </ul>
      </div>
    </div>
  `;
  document.querySelectorAll("[data-detail-image]").forEach(button => button.onclick = () => {
    document.querySelectorAll("[data-detail-image]").forEach(item => item.classList.remove("active"));
    button.classList.add("active");
    document.getElementById("detailMainImage").src = button.dataset.detailImage;
  });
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
    const availability = document.getElementById("variantAvailability");
    availability.textContent = available > 0
      ? `● ${available} ${available === 1 ? "unidade disponível" : "unidades disponíveis"}`
      : "● Esta variação está esgotada";
    availability.className = `variant-availability ${available > 0 ? "ok" : "out"}`;
    document.getElementById("detailAdd").disabled = available < 1;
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
  const product = products.find(item => item.id === id);
  if (!product || variantStock(product, size || "", color || "") === 0) return;
  const key = `${id}::${size || ""}::${color || ""}`;
  const existing = cart.find(item => item.key === key);
  if (existing && existing.quantity >= variantStock(product, size || "", color || "")) {
    toast("Não há mais unidades dessa variação.");
    return;
  }
  if (existing) existing.quantity++;
  else cart.push({ key, id, size, color, quantity: 1, ...(catalogReady ? {} : { offline: true }) });
  save("fj_cart", cart);
  renderCart();
  toast("Produto adicionado ao carrinho");
  updateCartCount();
}

function updateCartCount() {
  const element = document.getElementById("cartCount");
  const count = cart.reduce((total, item) => total + item.quantity, 0);
  if (element.textContent !== String(count)) {
    element.classList.remove("bump");
    void element.offsetWidth;
    element.classList.add("bump");
  }
  element.textContent = count;
}

function renderCart() {
  if (catalogReady) {
    // Itens adicionados quando o catalogo era de exemplo nao correspondem aos produtos reais.
    cart = cart.filter(item => !item.offline && products.some(product => product.id === item.id));
    save("fj_cart", cart);
  }
  updateCartCount();
  if (!cart.length) {
    document.getElementById("cartItems").innerHTML =
      `<div class="empty-cart">
        <svg viewBox="0 0 24 24"><path d="M3 4h2l2.4 10.2a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 2-1.6L21 7H6"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></svg>
        <strong>Seu carrinho está vazio</strong>
        <span>Explore o catálogo e adicione suas peças.</span>
      </div>`;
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
        <span class="cart-line-price">${money(product.price * item.quantity)}</span>
        <div class="qty">
          <button data-cart-minus="${escapeHtml(item.key)}" aria-label="Diminuir quantidade">−</button>
          <span>${item.quantity}</span>
          <button data-cart-plus="${escapeHtml(item.key)}" aria-label="Aumentar quantidade">+</button>
        </div>
      </div>
      <button class="remove-item" data-cart-remove="${escapeHtml(item.key)}" aria-label="Remover ${escapeHtml(product.name)}">&times;</button>
    </div>`;
  }).join("");

  const total = cart.reduce((sum, item) => {
    const product = products.find(productItem => productItem.id === item.id);
    return sum + (product ? product.price * item.quantity : 0);
  }, 0);
  document.getElementById("cartFooter").innerHTML = `
    <div class="cart-total"><span>Total</span><span>${money(total)}</span></div>
    <button class="primary-button checkout-button" id="checkoutButton">Finalizar pelo WhatsApp</button>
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
    toast("Não há mais unidades dessa variação.");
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
  if (!cart.length) {
    toast("Seu carrinho está vazio");
    return;
  }
  updateCheckoutForm();
  document.getElementById("checkoutDialog").showModal();
}

// Pix automatico so vale com o catalogo real e o Mercado Pago configurado no servidor.
function pixIsAutomatic() {
  return pixAutomatic && catalogReady;
}
function updateCheckoutForm() {
  const method = document.getElementById("paymentMethodSelect").value;
  const automatic = pixIsAutomatic() && method === "Pix";
  document.getElementById("pixOption").textContent = pixIsAutomatic() ? "Pix (QR code na hora)" : "Pix";
  document.getElementById("emailField").hidden = !automatic;
  document.getElementById("customerEmailInput").required = automatic;
  document.getElementById("placeOrderButton").textContent = automatic ? "Gerar Pix" : "Enviar pedido pelo WhatsApp";
}
async function loadStoreConfig() {
  try {
    pixAutomatic = Boolean((await api("/api/store-config")).pixAutomatic);
  } catch {
    pixAutomatic = false;
  }
}

function whatsappOrderUrl(lines) {
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join("\n"))}`;
}

function stopPixPolling() {
  if (pixPolling) clearInterval(pixPolling);
  pixPolling = null;
}

function showPix(order, customerName, productLines) {
  const content = document.getElementById("pixContent");
  const pix = order.pix;
  let secondsLeft = pix.expiresInSeconds;
  content.innerHTML = `
    <ol class="steps" aria-label="Etapas do pedido">
      <li class="done">Carrinho</li>
      <li class="done">Dados</li>
      <li class="current">Pagamento</li>
    </ol>
    <h2>Pague com Pix</h2>
    <p>Pedido #${order.id} &middot; <strong>${money(order.total)}</strong></p>
    <div class="pix-box">
      ${pix.qrCodeBase64 ? `<img class="pix-qr" src="data:image/png;base64,${escapeHtml(pix.qrCodeBase64)}" alt="QR code do Pix">` : ""}
      <p class="pix-help">Abra o app do seu banco, escolha <strong>Pix &gt; Ler QR code</strong> ou use o <strong>Pix copia e cola</strong>:</p>
      <div class="pix-code">
        <input id="pixCode" readonly value="${escapeHtml(pix.qrCode)}" aria-label="Código Pix copia e cola">
        <button class="outline-button" id="copyPix" type="button">Copiar</button>
      </div>
      <p class="pix-status" id="pixStatus"><span class="pix-dot"></span>Aguardando pagamento &middot; expira em <span id="pixTimer"></span></p>
    </div>
  `;
  document.getElementById("copyPix").onclick = async () => {
    const input = document.getElementById("pixCode");
    try {
      await navigator.clipboard.writeText(input.value);
    } catch {
      input.select();
      document.execCommand("copy");
    }
    toast("Código Pix copiado");
  };

  const timer = document.getElementById("pixTimer");
  const renderTimer = () => {
    const minutes = Math.floor(secondsLeft / 60);
    timer.textContent = `${minutes}:${String(secondsLeft % 60).padStart(2, "0")}`;
  };
  renderTimer();

  const showPaid = () => {
    stopPixPolling();
    content.innerHTML = `
      <div class="pix-paid">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/></svg>
        <h2>Pagamento confirmado!</h2>
        <p>Recebemos o Pix do pedido #${order.id} (${money(order.total)}). Agora é só combinar a entrega com a loja.</p>
        <a class="primary-button checkout-button" href="${whatsappOrderUrl([
          `Ola! Paguei o pedido #${order.id} da FJ Style pelo Pix.`,
          `Cliente: ${customerName}`,
          "",
          ...productLines,
          `Total pago: ${money(order.total)}`,
          "",
          "Vamos combinar a entrega?"
        ])}">Combinar entrega no WhatsApp</a>
      </div>
    `;
  };
  const showExpired = () => {
    stopPixPolling();
    document.getElementById("pixStatus").innerHTML =
      "O tempo para pagar acabou. Se você já pagou, fale com a loja pelo WhatsApp; se não, faça o pedido de novo.";
    document.getElementById("pixStatus").classList.add("expired");
  };

  let checking = false;
  let ticks = 0;
  let checksAfterExpiry = 0;
  stopPixPolling();
  pixPolling = setInterval(async () => {
    secondsLeft = Math.max(secondsLeft - 1, 0);
    renderTimer();
    // Consulta o pagamento a cada 5 segundos, e continua por mais 30 segundos depois de
    // expirar, para pegar um Pix pago no ultimo instante.
    ticks++;
    if (checking || ticks % 5 !== 0) return;
    checking = true;
    try {
      const result = await api(`/api/orders/${order.id}/payment?token=${encodeURIComponent(order.token)}`);
      if (result.paymentStatus === "paid") showPaid();
      else if (result.paymentStatus === "expired") showExpired();
      else if (secondsLeft === 0 && ++checksAfterExpiry > 6) showExpired();
    } catch (error) {
      console.error("Falha ao consultar o Pix:", error);
    } finally {
      checking = false;
    }
  }, 1000);

  document.getElementById("pixDialog").showModal();
}

async function submitCheckout(event) {
  event.preventDefault();
  const submitButton = document.getElementById("placeOrderButton");
  const form = new FormData(event.currentTarget);
  const customerName = form.get("customerName").trim();
  const paymentMethod = form.get("paymentMethod");
  const usePix = pixIsAutomatic() && paymentMethod === "Pix";
  const customerEmail = usePix ? String(form.get("customerEmail") || "").trim() : "";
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
  const localTotal = cart.reduce((sum, item) => {
    const product = products.find(productItem => productItem.id === item.id);
    return sum + (product ? product.price * item.quantity : 0);
  }, 0);
  submitButton.disabled = true;

  // Registra o pedido no banco quando o catalogo real esta ativo. Se o servidor
  // estiver fora do ar, o pedido segue mesmo assim pelo WhatsApp, sem numero.
  let order = null;
  if (catalogReady) {
    try {
      order = await api("/api/orders", {
        method: "POST",
        body: JSON.stringify({ customerName, customerEmail, paymentMethod, items })
      });
    } catch (error) {
      const serverUnavailable = !error.status || error.status >= 500;
      // O Pix nao tem plano B pelo WhatsApp: mostra o erro e deixa trocar a forma de pagamento.
      if (!serverUnavailable || usePix) {
        toast(error.message);
        submitButton.disabled = false;
        return;
      }
      console.error("Pedido nao registrado no servidor:", error);
    }
  }

  if (order && order.pix) {
    cart = [];
    save("fj_cart", cart);
    renderCart();
    submitButton.disabled = false;
    document.getElementById("checkoutForm").reset();
    updateCheckoutForm();
    document.getElementById("checkoutDialog").close();
    document.getElementById("cartDialog").close();
    showPix(order, customerName, productLines);
    return;
  }

  const message = encodeURIComponent([
    order
      ? `Ola! Quero concluir o pedido #${order.id} da FJ Style.`
      : "Ola! Quero fazer um pedido na FJ Style.",
    `Cliente: ${customerName}`,
    `Pagamento escolhido: ${paymentMethod}`,
    "Entrega: combinar pelo WhatsApp.",
    "",
    ...productLines,
    `Total: ${money(order ? order.total : localTotal)}`,
    "",
    "Por favor, confirme a disponibilidade e combine a entrega."
  ].join("\n"));
  cart = [];
  save("fj_cart", cart);
  renderCart();
  submitButton.disabled = false;
  document.getElementById("checkoutForm").reset();
  document.getElementById("checkoutDialog").close();
  document.getElementById("cartDialog").close();
  window.location.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${message}`;
}

async function openAdmin() {
  document.getElementById("adminContent").innerHTML = `
    <div class="login-panel">
      <form class="login-box" id="loginForm">
        <img src="logo.jpeg" alt="FJ Style">
        <p class="eyebrow">Acesso restrito</p>
        <h2>Área administrativa</h2>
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
    currentAdmin = await api("/api/auth/me");
    const requests = [];
    if (view === "admins") requests.push(api("/api/admin/users").then(result => { adminUsers = result; }));
    if (view !== "new" && view !== "admins") requests.push(api("/api/admin/products").then(result => { adminProducts = result; }));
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
        <div class="admin-brand"><img src="logo.jpeg" alt="FJ Style"><span class="mono-label">${escapeHtml(currentAdmin?.username || "admin")}</span></div>
        ${adminNavItems.map(item =>
          `<button class="${view === item.view ? "active" : ""}" data-admin-view="${item.view}">${adminIcon(item.icon)}${item.label}</button>`
        ).join("")}
        <button id="adminLogout">${adminIcon("logout")}Sair</button>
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
  else if (view === "admins") renderAdminUsers();
  else renderDashboard();
}

const adminNavItems = [
  { view: "dashboard", label: "Dashboard", icon: "grid" },
  { view: "products", label: "Produtos", icon: "box" },
  { view: "orders", label: "Pedidos", icon: "receipt" },
  { view: "stock", label: "Estoque", icon: "chart" },
  { view: "new", label: "Novo produto", icon: "plus" },
  { view: "admins", label: "Administradores", icon: "users" }
];
const adminIconPaths = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 8h6M9 12h6"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20v-1a6 6 0 0 1 12 0v1"/><path d="M16 4.5a3 3 0 0 1 0 6M18 14.5a5 5 0 0 1 3 4.5v1"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3"/>'
};
function adminIcon(name) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${adminIconPaths[name]}</svg>`;
}

function renderAdminUsers() {
  document.getElementById("adminMain").innerHTML = `
    <div class="admin-header"><h2>Administradores</h2><span class="mono-label">${adminUsers.length} ${adminUsers.length === 1 ? "conta" : "contas"}</span></div>
    <div class="admin-grid">
      <section class="admin-card">
        <h3>Contas com acesso</h3>
        <div class="admin-table-wrap"><table class="admin-table">
          <thead><tr><th>Usuário</th><th>Criado em</th><th>Ações</th></tr></thead>
          <tbody>${adminUsers.map(user => `
            <tr>
              <td><strong>${escapeHtml(user.username)}</strong> ${user.isCurrent ? '<span class="you-tag">você</span>' : ""}</td>
              <td class="mono-cell">${new Date(user.createdAt).toLocaleDateString("pt-BR")}</td>
              <td><div class="table-actions">${user.isCurrent || adminUsers.length <= 1 ? "" : `<button data-remove-admin="${user.id}" data-admin-name="${escapeHtml(user.username)}">Remover</button>`}</div></td>
            </tr>`).join("")}</tbody>
        </table></div>
      </section>
      <section class="admin-card">
        <h3>Novo administrador</h3>
        <p class="admin-card-note">A nova conta terá acesso completo: produtos, estoque, pedidos e administradores.</p>
        <form class="product-form compact" id="newAdminForm" autocomplete="off">
          <label class="full">Usuário<input name="username" minlength="3" maxlength="80" pattern="[a-zA-Z0-9._\-]{3,80}" placeholder="ex.: joao.silva" required></label>
          <label class="full">Senha<input name="password" type="password" minlength="12" maxlength="1024" autocomplete="new-password" required><small>Mínimo de 12 caracteres.</small></label>
          <label class="full">Confirmar senha<input name="confirm" type="password" minlength="12" maxlength="1024" autocomplete="new-password" required></label>
          <div class="full"><button class="primary-button" type="submit">Criar administrador</button></div>
        </form>
      </section>
      <section class="admin-card">
        <h3>Alterar minha senha</h3>
        <form class="product-form compact" id="changePasswordForm">
          <label class="full">Senha atual<input name="currentPassword" type="password" autocomplete="current-password" required></label>
          <label class="full">Nova senha<input name="newPassword" type="password" minlength="12" maxlength="1024" autocomplete="new-password" required></label>
          <label class="full">Confirmar nova senha<input name="confirm" type="password" minlength="12" maxlength="1024" autocomplete="new-password" required></label>
          <div class="full"><button class="outline-button" type="submit">Salvar nova senha</button></div>
        </form>
      </section>
    </div>
  `;

  document.getElementById("newAdminForm").onsubmit = async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (form.get("password") !== form.get("confirm")) {
      toast("As senhas não conferem.");
      return;
    }
    const button = event.currentTarget.querySelector("button");
    button.disabled = true;
    try {
      await api("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ username: form.get("username").trim(), password: form.get("password") })
      });
      toast("Administrador criado.");
      await renderAdmin("admins");
    } catch (error) {
      button.disabled = false;
      toast(error.message);
    }
  };

  document.getElementById("changePasswordForm").onsubmit = async event => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    if (form.get("newPassword") !== form.get("confirm")) {
      toast("As senhas não conferem.");
      return;
    }
    try {
      await api("/api/admin/users/me/password", {
        method: "PUT",
        body: JSON.stringify({ currentPassword: form.get("currentPassword"), newPassword: form.get("newPassword") })
      });
      formElement.reset();
      toast("Senha alterada.");
    } catch (error) {
      toast(error.message);
    }
  };

  document.querySelectorAll("[data-remove-admin]").forEach(button => {
    button.onclick = async () => {
      if (!confirm(`Remover o acesso de "${button.dataset.adminName}"?`)) return;
      button.disabled = true;
      try {
        await api(`/api/admin/users/${button.dataset.removeAdmin}`, { method: "DELETE" });
        toast("Administrador removido.");
        await renderAdmin("admins");
      } catch (error) {
        button.disabled = false;
        toast(error.message);
      }
    };
  });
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
      <div class="stat gold"><span>Valor em estoque</span><strong>${money(value)}</strong></div>
      <div class="stat warn"><span>Estoque baixo</span><strong>${lowStock}</strong></div>
      <div class="stat gold"><span>Pedidos pendentes</span><strong>${pendingOrders}</strong></div>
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

const paymentBadges = {
  waiting: ' <span class="pay-badge waiting">Aguardando Pix</span>',
  paid: ' <span class="pay-badge paid">Pix pago</span>',
  expired: ' <span class="pay-badge expired">Pix expirado</span>'
};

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
          <td>${escapeHtml(order.paymentMethod)}${paymentBadges[order.paymentStatus] || ""}${order.customerEmail ? `<br><small>${escapeHtml(order.customerEmail)}</small>` : ""}</td>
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
    <p class="checkout-note">Pedidos com "Pix pago" sao confirmados sozinhos. Se um deles continuar pendente, faltou estoque: devolva o Pix pelo Mercado Pago ou combine com o cliente.</p>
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
          <td class="${movement.quantityChange > 0 ? "movement-in" : "movement-out"}">${movement.quantityChange > 0 ? "+" : ""}${movement.quantityChange}</td>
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

// Grade da loja: camisas P a G2, shorts e calcas 38 a 44, "Unico" para bones e acessorios.
const SIZE_OPTIONS = ["P", "M", "G", "GG", "G2", "38", "40", "42", "44", "Unico"];
const COLOR_OPTIONS = ["Preta", "Branca", "Cinza", "Azul", "Azul marinho", "Vermelha", "Verde", "Amarela", "Rosa", "Bege", "Marrom", "Laranja", "Roxa", "Off-white", "Jeans claro", "Jeans escuro"];
const MAX_IMAGES = 8;
const MAX_IMAGE_SIDE = 1200;

function productImages(product) {
  if (!product) return [];
  return product.images && product.images.length ? product.images : [product.image];
}

// Reduz a foto no navegador (lado maior de 1200 px, JPEG) antes de enviar:
// uma foto de celular de 4 MB vira algo em torno de 200 KB.
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(image.naturalWidth * scale);
      canvas.height = Math.round(image.naturalHeight * scale);
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Nao foi possivel preparar a foto.")), "image/jpeg", 0.82);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Nao foi possivel abrir "${file.name}". Use uma foto JPG ou PNG.`));
    };
    image.src = url;
  });
}

const UPLOAD_LIMIT = 2 * 1024 * 1024;

async function uploadImage(file) {
  let body;
  try {
    body = await shrinkImage(file);
  } catch (error) {
    // Se o navegador nao conseguir abrir a foto para reduzir, envia o arquivo como
    // esta, desde que seja um formato aceito e caiba no limite do servidor.
    if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= UPLOAD_LIMIT) body = file;
    else throw error;
  }
  if (body.size > UPLOAD_LIMIT) throw new Error(`"${file.name}" ficou grande demais mesmo reduzida (limite de 2 MB).`);
  const response = await fetch("/api/admin/images", {
    method: "POST",
    headers: { "Content-Type": body.type || "image/jpeg" },
    body
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Nao foi possivel enviar a foto.");
  return result.url;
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
      <div class="full image-field">
        <span class="image-field-label">Fotos</span>
        <div class="image-list" id="imageList"></div>
        <label class="outline-button upload-button">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg>
          Adicionar fotos
          <input type="file" id="imageInput" accept="image/jpeg,image/png,image/webp,image/*" multiple hidden>
        </label>
        <small>A primeira foto é a principal, a que aparece na vitrine. Até ${MAX_IMAGES} fotos por produto.</small>
      </div>
      <div class="full variant-field">
        <span class="image-field-label">Estoque por tamanho e cor</span>
        <div class="variant-head" aria-hidden="true"><span>Tamanho</span><span>Cor</span><span>Quantidade</span><span></span></div>
        <div id="variantRows"></div>
        <datalist id="colorOptions">${COLOR_OPTIONS.map(color => `<option value="${color}">`).join("")}</datalist>
        <button type="button" class="outline-button add-variant" id="addVariant">+ Adicionar variação</button>
        <small>Com variações, o estoque total é calculado sozinho. Sem nenhuma, vale o "Estoque total".</small>
      </div>
      <div class="full"><button class="primary-button" type="submit">${product ? "Salvar alteracoes" : "Cadastrar produto"}</button></div>
    </form>
  `;
  let images = productImages(product).filter(Boolean);
  let uploading = 0;
  const submitButton = document.querySelector("#productForm [type=submit]");
  const submitLabel = submitButton.textContent;

  function renderImageList() {
    document.getElementById("imageList").innerHTML = images.map((image, index) => `
      <div class="image-thumb">
        <img src="${escapeHtml(image)}" alt="Foto ${index + 1}">
        ${index === 0 ? `<span class="image-main">Principal</span>` : `<button type="button" class="image-make-main" data-main-image="${index}">Tornar principal</button>`}
        <button type="button" class="image-remove" data-remove-image="${index}" aria-label="Remover foto ${index + 1}">&times;</button>
      </div>
    `).join("") + (uploading
      ? Array.from({ length: uploading }, () => `<div class="image-thumb loading"><span>Enviando...</span></div>`).join("")
      : "") || `<p class="image-empty">Nenhuma foto ainda.</p>`;
    submitButton.disabled = uploading > 0;
    submitButton.textContent = uploading ? "Aguarde as fotos..." : submitLabel;
  }
  document.getElementById("imageList").onclick = event => {
    const remove = event.target.closest("[data-remove-image]");
    const main = event.target.closest("[data-main-image]");
    if (remove) images.splice(Number(remove.dataset.removeImage), 1);
    if (main) images.unshift(...images.splice(Number(main.dataset.mainImage), 1));
    renderImageList();
  };
  document.getElementById("imageInput").onchange = async event => {
    const files = [...event.target.files].slice(0, MAX_IMAGES - images.length - uploading);
    event.target.value = "";
    if (!files.length) {
      toast(`Limite de ${MAX_IMAGES} fotos por produto.`);
      return;
    }
    uploading += files.length;
    renderImageList();
    for (const file of files) {
      try {
        images.push(await uploadImage(file));
      } catch (error) {
        toast(error.message);
      } finally {
        uploading--;
        renderImageList();
      }
    }
  };
  renderImageList();

  let variantRows = (product?.variants || []).map(variant => ({ ...variant }));
  if (!product) variantRows.push({ size: "", color: "", stock: 0 });

  // Le o que esta digitado nas linhas antes de redesenhar, para nao perder nada.
  function readVariantRows() {
    variantRows = [...document.querySelectorAll("#variantRows .variant-row")].map(row => ({
      size: row.querySelector("[data-variant-size]").value.trim(),
      color: row.querySelector("[data-variant-color]").value.trim(),
      stock: row.querySelector("[data-variant-stock]").value
    }));
  }
  function renderVariantRows() {
    document.getElementById("variantRows").innerHTML = variantRows.map((variant, index) => {
      const sizes = SIZE_OPTIONS.includes(variant.size) || !variant.size ? SIZE_OPTIONS : [variant.size, ...SIZE_OPTIONS];
      // No celular cada campo mostra o proprio nome; no computador vale o cabecalho da tabela.
      return `<div class="variant-row">
        <label class="vr-size"><span class="vr-label">Tamanho</span>
          <select data-variant-size aria-label="Tamanho da variação ${index + 1}">
            <option value="">Sem tamanho</option>
            ${sizes.map(size => `<option ${size === variant.size ? "selected" : ""}>${escapeHtml(size)}</option>`).join("")}
          </select>
        </label>
        <label class="vr-color"><span class="vr-label">Cor</span>
          <input data-variant-color list="colorOptions" maxlength="40" placeholder="Ex.: Preta" value="${escapeHtml(variant.color)}" aria-label="Cor da variação ${index + 1}">
        </label>
        <label class="vr-stock"><span class="vr-label">Qtd.</span>
          <input data-variant-stock type="number" min="0" step="1" inputmode="numeric" value="${escapeHtml(variant.stock)}" aria-label="Quantidade da variação ${index + 1}">
        </label>
        <button type="button" class="variant-remove" data-remove-variant="${index}" aria-label="Remover variação ${index + 1}">&times;</button>
      </div>`;
    }).join("") || `<p class="image-empty">Nenhuma variação: o produto usa o "Estoque total".</p>`;
  }
  document.getElementById("addVariant").onclick = () => {
    readVariantRows();
    const last = variantRows[variantRows.length - 1];
    // Repete o tamanho da linha de cima: o comum e cadastrar varias cores do mesmo tamanho.
    variantRows.push({ size: last ? last.size : "", color: "", stock: 0 });
    renderVariantRows();
    document.querySelector("#variantRows .variant-row:last-child [data-variant-color]").focus();
  };
  document.getElementById("variantRows").onclick = event => {
    const remove = event.target.closest("[data-remove-variant]");
    if (!remove) return;
    readVariantRows();
    variantRows.splice(Number(remove.dataset.removeVariant), 1);
    renderVariantRows();
  };
  renderVariantRows();

  document.getElementById("productForm").onsubmit = async event => {
    event.preventDefault();
    if (uploading) return;
    const form = new FormData(event.currentTarget);
    readVariantRows();
    // Linhas sem tamanho e sem cor sao ignoradas (ex.: a linha vazia de um produto novo).
    const filledRows = variantRows.filter(row => row.size || row.color);
    if (filledRows.some(row => !/^\d+$/.test(String(row.stock).trim()))) {
      toast("Informe a quantidade de cada variação (0 ou mais).");
      return;
    }
    const variants = filledRows.map(row => ({ size: row.size, color: row.color, stock: Number(row.stock) }));
    const data = {
      name: form.get("name").trim(),
      category: form.get("category"),
      price: Number(form.get("price")),
      sizes: form.get("sizes").split(",").map(size => size.trim()).filter(Boolean),
      variants,
      stock: Number(form.get("stock")),
      images: images.length ? images : ["IMG_3595.jpeg"]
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
function selectCategory(event) {
  const button = event.target.closest("[data-category]");
  if (!button) return;
  activeCategory = button.dataset.category;
  renderCategories();
  renderProducts();
  closeMenu();
  document.getElementById("catalog").scrollIntoView();
}
document.getElementById("categoryNav").onclick = selectCategory;
document.getElementById("categoryChips").onclick = selectCategory;
document.getElementById("headerNav").onclick = selectCategory;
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
function focusSearch() {
  const wrap = document.getElementById("searchWrap");
  document.getElementById("catalog").scrollIntoView();
  document.getElementById("searchInput").focus({ preventScroll: true });
  wrap.classList.remove("flash");
  void wrap.offsetWidth;
  wrap.classList.add("flash");
}
document.getElementById("searchButton").onclick = focusSearch;
document.addEventListener("keydown", event => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (event.key === "/" && !typing && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    focusSearch();
  }
});
const topbar = document.getElementById("topbar");
window.addEventListener("scroll", () => {
  topbar.classList.toggle("scrolled", window.scrollY > 20);
}, { passive: true });
document.getElementById("searchInput").oninput = renderProducts;
document.getElementById("shopButton").onclick = () =>
  document.getElementById("catalog").scrollIntoView();
document.getElementById("cartButton").onclick = () => {
  renderCart();
  document.getElementById("cartDialog").showModal();
};
document.getElementById("adminButton").onclick = openAdmin;
document.getElementById("checkoutForm").onsubmit = submitCheckout;
document.getElementById("paymentMethodSelect").onchange = updateCheckoutForm;
// Botoes do rodape e da janela do produto que abrem "Trocas" e "Guia de tamanhos".
document.addEventListener("click", event => {
  const opener = event.target.closest("[data-open-dialog]");
  if (!opener) return;
  const dialog = document.getElementById(opener.dataset.openDialog);
  if (dialog && !dialog.open) dialog.showModal();
});
document.getElementById("pixClose").onclick = () => {
  const paying = Boolean(pixPolling);
  if (paying && !confirm("Fechar sem pagar? O QR code deste pedido não poderá ser aberto de novo.")) return;
  document.getElementById("pixDialog").close();
};
document.getElementById("pixDialog").addEventListener("cancel", event => {
  if (pixPolling && !confirm("Fechar sem pagar? O QR code deste pedido não poderá ser aberto de novo.")) {
    event.preventDefault();
  }
});
document.getElementById("pixDialog").addEventListener("close", stopPixPolling);
document.querySelectorAll("[data-close-dialog]").forEach(button =>
  button.onclick = () => button.closest("dialog").close()
);

renderCategories();
renderSkeletons();
renderCart();
loadProducts();
loadStoreConfig();
