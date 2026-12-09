-- Pix automatico (Mercado Pago). Execute uma unica vez no banco que ja existe
-- (no TiDB: SQL Editor, cole tudo e execute).
USE fj_style;

ALTER TABLE orders ADD COLUMN customer_email VARCHAR(254) NULL;
ALTER TABLE orders ADD COLUMN payment_status VARCHAR(20) NOT NULL DEFAULT 'none';
ALTER TABLE orders ADD COLUMN public_token CHAR(32) NULL;
ALTER TABLE orders ADD COLUMN mp_order_id VARCHAR(64) NULL;
ALTER TABLE orders ADD COLUMN pix_qr_code TEXT NULL;
ALTER TABLE orders ADD COLUMN pix_expires_at DATETIME NULL;
ALTER TABLE orders ADD COLUMN paid_at DATETIME NULL;
CREATE INDEX idx_orders_mp_order ON orders (mp_order_id);
