# FJ Style

Loja com frontend em HTML, CSS e JavaScript, API em Node.js/Express e banco MySQL.

## Preparar o MySQL

1. Para uma instalacao nova, abra `database/schema.sql` no MySQL Workbench, conectado ao servidor local, e execute o script.
2. Se voce ja tinha executado a versao anterior do esquema, execute `database/migrate-orders-and-variants.sql` uma unica vez.
3. Crie um usuario de banco exclusivo para a aplicacao (nao use `root` no site):

```sql
CREATE USER IF NOT EXISTS 'fj_style_app'@'127.0.0.1' IDENTIFIED BY 'ESCOLHA_UMA_SENHA_FORTE';
GRANT SELECT, INSERT, UPDATE, DELETE ON fj_style.* TO 'fj_style_app'@'127.0.0.1';
```

Use uma senha sua no lugar de `ESCOLHA_UMA_SENHA_FORTE`.

## Configurar e iniciar

1. Instale o Node.js (versao 18 ou superior).
2. Na pasta do projeto, instale as dependencias:

```powershell
npm install
```

3. Crie seu arquivo privado de configuracao:

```powershell
Copy-Item .env.example .env
```

4. Edite `.env` com o usuario/senha do MySQL criado acima. Gere um segredo de sessao com:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Cole o resultado em `JWT_SECRET`. Defina tambem `ADMIN_USERNAME` e `ADMIN_PASSWORD`; a senha administrativa deve ter pelo menos 12 caracteres. Nao compartilhe nem publique o arquivo `.env`.

5. Crie a conta administrativa e inicie a loja:

```powershell
npm run admin:create
npm start
```

Abra `http://localhost:3000`. O catalogo, pedidos e estoque ficam no MySQL; entre pelo icone de usuario para administrar a loja.

## Publicar na Vercel

O site (pasta `public/`) e servido pela CDN da Vercel e a API roda como funcao (`api/index.js`, que carrega o `server.js`). O banco precisa estar na nuvem; o projeto usa o TiDB Cloud (compativel com MySQL, plano gratuito).

1. **Banco no TiDB Cloud** (https://tidbcloud.com): crie um cluster *Serverless* (gratuito). Em **Connect**, gere uma senha e anote host, porta (4000), usuario e senha. Abra o **SQL Editor** do TiDB, cole o conteudo de `database/schema.sql` e execute.
2. **Administrador**: no seu `.env` local, troque temporariamente `DB_HOST`, `DB_PORT=4000`, `DB_USER`, `DB_PASSWORD` e `DB_SSL=true` pelos dados do TiDB e rode `npm run admin:create`. Depois volte o `.env` para o banco local, se quiser.
3. **Vercel** (https://vercel.com): **Add New > Project**, importe o repositorio do GitHub e, antes de clicar em **Deploy**, adicione em **Environment Variables**:

| Variavel | Valor |
| --- | --- |
| `NODE_ENV` | `production` |
| `DB_HOST` | host do TiDB (ex.: `gateway01.us-east-1.prod.aws.tidbcloud.com`) |
| `DB_PORT` | `4000` |
| `DB_USER` | usuario do TiDB (ex.: `xxxx.root`) |
| `DB_PASSWORD` | senha gerada no TiDB |
| `DB_NAME` | `fj_style` |
| `DB_SSL` | `true` |
| `JWT_SECRET` | um segredo novo (gere com o comando da secao anterior) |
| `MP_ACCESS_TOKEN` | Access Token do Mercado Pago (opcional, liga o Pix automatico) |

O `vercel.json` ja define a pasta `public`, o encaminhamento de `/api/*` e os cabecalhos de seguranca. Cada `git push` na branch `main` publica uma nova versao. Confira em `https://SEU-PROJETO.vercel.app/api/health` se aparece `"database":"connected"`.

## Fotos dos produtos

No cadastro de produto, **Adicionar fotos** envia as fotos direto do computador ou celular (ate 8 por produto; a primeira e a principal). O navegador reduz cada foto para no maximo 1200 px antes de enviar, e o servidor guarda no MySQL, na tabela `images`, porque a Vercel nao guarda arquivos enviados. As fotos sao servidas em `/api/images/:id` com cache de 1 ano.

Em um banco que ja existe, execute `database/migrate-images.sql` uma unica vez antes de publicar esta versao.

## Pix automatico (Mercado Pago)

Com `MP_ACCESS_TOKEN` configurado, quem escolhe Pix recebe na hora um QR code e o codigo copia e cola, valido por 30 minutos. Quando o Pix e pago, o pedido e confirmado e o estoque baixa sozinho; o cliente ve "Pagamento confirmado" e segue para o WhatsApp so para combinar a entrega.

1. No banco que ja existe, execute `database/migrate-pix.sql` uma unica vez (no TiDB: SQL Editor).
2. No Mercado Pago (https://www.mercadopago.com.br/developers/panel), crie uma aplicacao de pagamentos online (Checkout Transparente) e copie o **Access Token** de producao.
3. Na Vercel, adicione `MP_ACCESS_TOKEN` e publique de novo.
4. Ainda no painel do Mercado Pago, em **Webhooks**, cadastre `https://SEU-SITE/api/webhooks/mercadopago` com o evento **Order**. Sem ele o Pix tambem funciona (a tela do cliente consulta o pagamento), mas o aviso garante a confirmacao mesmo se o cliente fechar a pagina.

O servidor nunca confia no conteudo do aviso: ele consulta o pedido na API do Mercado Pago com o token da loja e confere a referencia e o valor antes de marcar como pago.

## API inicial

- `GET /api/health`: estado do servidor e do banco.
- `GET /api/products`: catalogo publico.
- `POST /api/orders`: salva o pedido como pendente; com Pix automatico, devolve tambem o QR code.
- `GET /api/orders/:id/payment?token=`: estado do Pix do pedido (usado pela tela de pagamento).
- `POST /api/webhooks/mercadopago`: avisos de pagamento do Mercado Pago.
- `POST /api/admin/images`: envia uma foto (JPG, PNG ou WebP, ate 2 MB; so administradores).
- `GET /api/images/:id`: foto enviada pelo painel.
- `GET /api/store-config`: diz ao site se o Pix automatico esta ligado.
- `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`: sessao administrativa.
- `GET`, `POST`, `PUT` e `DELETE /api/admin/products`: gerenciamento protegido de produtos e estoque.
- `GET /api/admin/orders`, `PATCH /api/admin/orders/:id/status`: confirma, conclui ou cancela pedidos.
- `GET /api/admin/stock-movements`: historico das mudancas de estoque.
- `GET`, `POST /api/admin/users`, `DELETE /api/admin/users/:id`: lista, cria e remove administradores.
- `PUT /api/admin/users/me/password`: troca a senha do administrador logado.

## Administradores

O primeiro administrador e criado com `npm run admin:create`, usando `ADMIN_USERNAME` e `ADMIN_PASSWORD` do `.env`. Depois disso, entre no painel (icone de usuario) e abra **Administradores** para:

- criar novas contas de administrador (usuario de 3 a 80 caracteres e senha com pelo menos 12);
- remover contas de outros administradores (a propria conta e o ultimo administrador nao podem ser removidos; contas com historico de estoque ficam preservadas);
- trocar a propria senha.

Um administrador removido perde o acesso imediatamente, mesmo que ainda esteja com o painel aberto.

Pedidos enviados pelo site ficam pendentes. O estoque so e baixado quando o administrador confirma o pedido; se um pedido confirmado for cancelado, as unidades retornam ao estoque. O pagamento nao e processado pelo site: cliente e loja combinam pagamento e entrega pelo WhatsApp.

O painel controla quantidade por variacao. Para cadastrar, informe uma variacao por linha no formato `tamanho; cor; quantidade`, por exemplo `M; Preto; 3`. Produtos antigos sem variacoes continuam usando estoque total.

Produtos que estavam salvos pelo painel antigo no armazenamento deste navegador aparecem identificados como locais. Entre no painel e use **Importar produtos antigos** para copia-los ao MySQL, desde que o catalogo do banco ainda esteja vazio. Essa importacao nao substitui produtos do banco.

O painel destaca estoques baixos (3 unidades ou menos) e permite exportar a lista em CSV. O filtro da vitrine pode ocultar produtos esgotados e ordenar por preco ou nome. As fotos de exemplo existentes foram mantidas; o cadastro aceita nome de imagem local ou URL HTTPS, sem adicionar fotos novas.
