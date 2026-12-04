-- Execute uma unica vez (como root) em bancos criados antes da gestao de administradores.
-- O historico de estoque e mantido; apenas perde o vinculo com a conta removida.
USE fj_style;

ALTER TABLE stock_movements DROP FOREIGN KEY fk_stock_movements_admin;
ALTER TABLE stock_movements MODIFY admin_id BIGINT UNSIGNED NULL;
ALTER TABLE stock_movements
  ADD CONSTRAINT fk_stock_movements_admin
  FOREIGN KEY (admin_id) REFERENCES admins (id) ON DELETE SET NULL;
