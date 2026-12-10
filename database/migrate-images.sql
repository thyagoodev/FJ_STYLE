-- Fotos enviadas pelo painel (varias por produto). Execute uma unica vez no banco
-- que ja existe (no TiDB: SQL Editor, cole tudo e aperte Shift + Ctrl + Enter).
USE fj_style;

ALTER TABLE products ADD COLUMN images JSON NULL;

CREATE TABLE IF NOT EXISTS images (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  mime VARCHAR(20) NOT NULL,
  data MEDIUMBLOB NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB;
