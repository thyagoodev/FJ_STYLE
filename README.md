# FJ Style

Loja com frontend em HTML, CSS e JavaScript, API em Node.js/Express e banco MySQL.

## Preparar o MySQL

1. Abra `database/schema.sql` no MySQL Workbench, conectado ao servidor local, e execute o script.
2. Crie um usuario de banco exclusivo para a aplicacao (nao use `root` no site):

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

Abra `http://localhost:3000`. O catalogo e o estoque ficam no MySQL; entre pelo icone de usuario para cadastrar e editar produtos.

## API inicial

- `GET /api/health`: estado do servidor e do banco.
- `GET /api/products`: catalogo publico.
- `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`: sessao administrativa.
- `GET`, `POST`, `PUT` e `DELETE /api/admin/products`: gerenciamento protegido de produtos e estoque.

Os ajustes de estoque sao registrados em `stock_movements`. A finalizacao de pedidos continua pelo WhatsApp e nao baixa estoque automaticamente; confirme a venda antes de ajustar o estoque no painel.
