-- SystemCore server database. MySQL runs this once, when its data volume is empty (first start).
-- Later changes go in new numbered files next to this one, applied by hand on an existing database.

CREATE TABLE users (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(32)  NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,          -- scrypt, "salt:hash" in hex
  display_name  VARCHAR(32)  NULL,
  bio           VARCHAR(160) NULL,
  color         CHAR(7)      NULL,              -- #rrggbb
  avatar        MEDIUMTEXT   NULL,              -- small picture as a data URL
  banner        VARCHAR(32)  NULL,
  start_page    VARCHAR(32)  NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at DATETIME     NULL,
  login_count   INT UNSIGNED NOT NULL DEFAULT 0
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Sign-in tokens: the app keeps the token, the database only its SHA-256.
CREATE TABLE sessions (
  token_hash   CHAR(64)     NOT NULL PRIMARY KEY,
  user_id      INT UNSIGNED NOT NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   DATETIME     NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) CHARACTER SET utf8mb4;

-- Pro keys issued by scripts/license-key.mjs, and which account uses them. A row appears when a key is first activated.
-- Revoke a key (its id is shown on the Profile page), in the server folder:
--   docker compose exec db sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" systemcore -e "UPDATE licenses SET revoked = TRUE WHERE id = \"<id>\""'
CREATE TABLE licenses (
  id          VARCHAR(32)  NOT NULL PRIMARY KEY,  -- the key's own short id
  license_key TEXT         NOT NULL,
  plan        ENUM('pro-yearly', 'pro-lifetime') NOT NULL,
  sold_to     VARCHAR(255) NOT NULL,
  issued      DATE         NOT NULL,
  expires     DATE         NULL,                  -- NULL: lifetime
  revoked     BOOLEAN      NOT NULL DEFAULT FALSE,
  user_id     INT UNSIGNED NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) CHARACTER SET utf8mb4;
