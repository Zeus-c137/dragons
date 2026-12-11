import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2";
import * as schema from "./schema";

export type AppDb = ReturnType<typeof drizzle<typeof schema>>;

let dbInstance: AppDb | null = null;
let poolInstance: mysql.Pool | null = null;

export function getDb(): AppDb | null {
  if (dbInstance) return dbInstance;

  const dbUrl = process.env.DATABASE_URL || process.env.MYSQL_URL;

  if (!dbUrl) {
    return null;
  }

  try {
    const urlObj = new URL(dbUrl);
    if (urlObj.protocol !== "mysql:") {
      throw new Error(`Unsupported database URL protocol: ${urlObj.protocol}`);
    }

    const database = decodeURIComponent(urlObj.pathname.replace(/^\//, ""));
    if (!database) throw new Error("DATABASE_URL must include a database name");
    
    // Build connection config object
    const config: mysql.PoolOptions = {
      host: urlObj.hostname,
      port: Number(urlObj.port || 3306),
      user: decodeURIComponent(urlObj.username),
      password: decodeURIComponent(urlObj.password),
      database,
      waitForConnections: true,
      connectionLimit: 50,
      queueLimit: 0,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
    };
    
    // Managed MySQL providers (Raff, Aiven, PlanetScale, ...) often require TLS
    // and advertise it as a libmysqlclient-style `?ssl-mode=REQUIRED` query
    // param. mysql2 does not understand that param, so map it ourselves:
    // REQUIRED/PREFERRED = encrypt but don't verify the cert, VERIFY_CA /
    // VERIFY_IDENTITY = encrypt and verify.
    const sslMode = (
      urlObj.searchParams.get("ssl-mode") ||
      urlObj.searchParams.get("ssl_mode") ||
      process.env.SSL_MODE ||
      ""
    ).toUpperCase();

    const sslRequested =
      process.env.DB_SSL === "true" ||
      urlObj.searchParams.get("ssl") === "true" ||
      ["PREFERRED", "REQUIRED", "VERIFY_CA", "VERIFY_IDENTITY"].includes(sslMode);

    if (sslRequested) {
      const verifyCertificate =
        process.env.DB_SSL_REJECT_UNAUTHORIZED !== undefined
          ? process.env.DB_SSL_REJECT_UNAUTHORIZED === "true"
          : sslMode === "VERIFY_CA" || sslMode === "VERIFY_IDENTITY";

      config.ssl = { rejectUnauthorized: verifyCertificate };
    }
    
    if (!poolInstance) {
      poolInstance = mysql.createPool(config);
    }

    dbInstance = drizzle(poolInstance, { schema, mode: "default" });
    return dbInstance;
  } catch (e) {
    console.error("[Database] Invalid DATABASE_URL/MYSQL_URL:", e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * Creates the application's tables without dropping or changing existing data.
 * This is intentionally provider-neutral: the connection URL selects the server,
 * and the SQL below is standard MySQL 8/MariaDB-compatible DDL.
 */
export async function ensureDatabaseSchema(): Promise<void> {
  const db = getDb();
  if (!db || !poolInstance) {
    throw new Error("DATABASE_URL or MYSQL_URL is not configured");
  }

  const statements = [
    `CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(32) NOT NULL PRIMARY KEY,
      phone VARCHAR(32) NULL,
      telegram_id VARCHAR(32) NULL,
      username VARCHAR(64) NOT NULL,
      password VARCHAR(255) NOT NULL,
      invite_code VARCHAR(64) NOT NULL UNIQUE,
      referred_by_code VARCHAR(64) DEFAULT '',
      operator VARCHAR(16) DEFAULT 'MTN',
      points DOUBLE NOT NULL DEFAULT 0,
      rechargeable_balance DOUBLE NOT NULL DEFAULT 0,
      withdrawable_balance DOUBLE NOT NULL DEFAULT 0,
      balance_buckets_migrated BOOLEAN NOT NULL DEFAULT FALSE,
      withdrawn_cash DOUBLE NOT NULL DEFAULT 0,
      total_deposits DOUBLE NOT NULL DEFAULT 0,
      ai_income DOUBLE NOT NULL DEFAULT 0,
      invites_count INT NOT NULL DEFAULT 0,
      referral_rewards_earned DOUBLE NOT NULL DEFAULT 0,
      pending_referral_rewards DOUBLE NOT NULL DEFAULT 0,
      claimed_vip_tasks JSON NOT NULL,
      claimed_tier_rewards JSON NULL,
      locked BOOLEAN NOT NULL DEFAULT FALSE,
      usdt_address VARCHAR(255) DEFAULT '',
      last_checkin_date VARCHAR(32) DEFAULT '',
      checkin_streak INT NOT NULL DEFAULT 0,
      genesis_opened_month VARCHAR(7) NOT NULL DEFAULT '',
      redeemed_gift_codes JSON NOT NULL,
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_users_invite_code (invite_code),
      INDEX idx_users_referred_by (referred_by_code),
      UNIQUE INDEX uq_users_phone (phone),
      UNIQUE INDEX uq_users_username (username),
      UNIQUE INDEX uq_users_telegram_id (telegram_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS subscribed_nodes (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      user_id VARCHAR(32) NOT NULL,
      item_id VARCHAR(64) NOT NULL,
      item_name VARCHAR(128) NOT NULL,
      image VARCHAR(255) NOT NULL,
      egg_image_url VARCHAR(512) DEFAULT '',
      young_dragon_image_url VARCHAR(512) DEFAULT '',
      dragon_image_url VARCHAR(512) DEFAULT '',
      amount DOUBLE NOT NULL,
      duration INT NOT NULL,
      daily_yield DOUBLE NOT NULL,
      start_date VARCHAR(64) NOT NULL,
      end_date VARCHAR(64) NOT NULL,
      last_claimed_date VARCHAR(32) NOT NULL,
      days_fed INT NOT NULL DEFAULT 0,
      total_earned DOUBLE NOT NULL DEFAULT 0,
      status VARCHAR(16) NOT NULL DEFAULT 'active',
      INDEX idx_subscribed_nodes_user_id (user_id),
      INDEX idx_subscribed_nodes_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS catalog_products (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      name VARCHAR(128) NOT NULL,
      image VARCHAR(255) NOT NULL,
      image_url VARCHAR(512) DEFAULT '',
      egg_image_url VARCHAR(512) DEFAULT '',
      young_dragon_image_url VARCHAR(512) DEFAULT '',
      dragon_image_url VARCHAR(512) DEFAULT '',
      amount DOUBLE NOT NULL,
      duration INT NOT NULL,
      daily_yield DOUBLE NOT NULL,
      category VARCHAR(32) NOT NULL DEFAULT 'DS',
      invite_bonus_percent DOUBLE NOT NULL DEFAULT 0,
      out_of_stock BOOLEAN NOT NULL DEFAULT FALSE,
      disabled BOOLEAN NOT NULL DEFAULT FALSE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS notifications (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      user_id VARCHAR(32) NOT NULL,
      category VARCHAR(32) NOT NULL,
      title VARCHAR(255) NOT NULL,
      message TEXT NOT NULL,
      amount DOUBLE DEFAULT 0,
      metadata JSON NULL,
      timestamp VARCHAR(64) NOT NULL,
      INDEX idx_notifications_user_id (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS chat_messages (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      room_id VARCHAR(64) NOT NULL,
      sender VARCHAR(64) NOT NULL,
      sender_name VARCHAR(64) NOT NULL,
      text TEXT NOT NULL,
      image TEXT NULL,
      timestamp VARCHAR(64) NOT NULL,
      INDEX idx_chat_messages_room_id (room_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS gift_codes (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      code VARCHAR(64) NOT NULL UNIQUE,
      amount DOUBLE NOT NULL,
      max_redemptions INT NOT NULL DEFAULT 1,
      current_redemptions INT NOT NULL DEFAULT 0,
      expiry_date VARCHAR(64) NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'active',
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_gift_codes_code (code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS gift_code_redemptions (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      gift_code_id VARCHAR(64) NOT NULL,
      code VARCHAR(64) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      amount DOUBLE NOT NULL,
      redeemed_at VARCHAR(64) NOT NULL,
      UNIQUE INDEX uq_gift_code_redemptions_code_user (code, user_id),
      INDEX idx_gift_code_redemptions_gift_code_id (gift_code_id),
      INDEX idx_gift_code_redemptions_user_id (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS site_config (
      id VARCHAR(32) NOT NULL PRIMARY KEY,
      config_json JSON NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS transactions (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      user_id VARCHAR(32) NOT NULL,
      type VARCHAR(32) NOT NULL,
      amount DOUBLE NOT NULL,
      currency VARCHAR(8) NOT NULL DEFAULT 'UGX',
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      payment_method VARCHAR(64) NULL,
      phone VARCHAR(32) NULL,
      usdt_address VARCHAR(255) NULL,
      item_id VARCHAR(64) NULL,
      operator VARCHAR(16) NULL,
      mode VARCHAR(16) NULL,
      metadata JSON NULL,
      external_reference VARCHAR(160) NULL,
      balance_applied_at VARCHAR(64) NULL,
      timestamp VARCHAR(64) NOT NULL,
      INDEX idx_transactions_user_id (user_id),
      INDEX idx_transactions_status (status),
      INDEX idx_transactions_user_status_type (user_id, status, type),
      UNIQUE INDEX uq_transactions_external_reference (operator, external_reference)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS vip_task_claims (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      user_id VARCHAR(32) NOT NULL,
      task_id VARCHAR(64) NOT NULL,
      category VARCHAR(64) NOT NULL,
      task_title VARCHAR(255) NOT NULL,
      reward DOUBLE NOT NULL DEFAULT 0,
      proof TEXT NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'pending',
      submitted_at VARCHAR(64) NOT NULL,
      reviewed_at VARCHAR(64) NULL,
      reviewed_by VARCHAR(32) NULL,
      review_note TEXT NULL,
      UNIQUE INDEX uq_vip_task_claim_user_task (user_id, task_id),
      INDEX idx_vip_task_claim_status_submitted (status, submitted_at),
      INDEX idx_vip_task_claim_category (category)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS announcements (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      title VARCHAR(255) NOT NULL,
      message TEXT NOT NULL,
      read_more_link VARCHAR(512) NULL,
      category VARCHAR(32) NULL,
      image_url VARCHAR(512) NULL,
      tag VARCHAR(64) NULL,
      created_at VARCHAR(64) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS collectibles (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      user_id VARCHAR(32) NOT NULL,
      subscription_id VARCHAR(64) NOT NULL UNIQUE,
      item_id VARCHAR(64) NOT NULL,
      item_name VARCHAR(128) NOT NULL,
      image VARCHAR(512) NOT NULL DEFAULT '',
      amount DOUBLE NOT NULL DEFAULT 0,
      duration INT NOT NULL DEFAULT 0,
      total_earned DOUBLE NOT NULL DEFAULT 0,
      completed_at VARCHAR(64) NOT NULL,
      serial INT NOT NULL DEFAULT 0,
      rarity VARCHAR(16) NOT NULL DEFAULT 'common',
      claimed_at VARCHAR(64) NULL,
      INDEX idx_collectibles_user_id (user_id),
      INDEX idx_collectibles_item_id (item_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS collectible_counters (
      item_id VARCHAR(64) NOT NULL PRIMARY KEY,
      next_serial INT NOT NULL DEFAULT 0
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  ];

  const connection = poolInstance.promise();
  for (const statement of statements) {
    await connection.query(statement);
  }

  // Backfill the claim audit table from users.redeemed_gift_codes so codes
  // redeemed before this table existed still appear in the admin panel and
  // their counters are healed from 0.
  try {
    await connection.query(`
      INSERT IGNORE INTO gift_code_redemptions (id, gift_code_id, code, user_id, amount, redeemed_at)
      SELECT
        CONCAT('gcr_', SUBSTRING(SHA2(CONCAT(g.id, ':', u.id), 256), 1, 40)),
        g.id,
        g.code,
        u.id,
        g.amount,
        COALESCE(
          (SELECT MAX(t.timestamp) FROM transactions t
            WHERE t.user_id = u.id AND t.type = 'gift_code' AND t.amount = g.amount),
          u.created_at
        )
      FROM users u
      JOIN gift_codes g ON JSON_CONTAINS(u.redeemed_gift_codes, JSON_QUOTE(g.code))
    `);
    await connection.query(`
      UPDATE gift_codes AS g
      JOIN (
        SELECT gift_code_id, COUNT(*) AS claims
        FROM gift_code_redemptions
        GROUP BY gift_code_id
      ) AS r ON r.gift_code_id = g.id
      SET g.current_redemptions = GREATEST(g.current_redemptions, r.claims)
    `);
  } catch (error) {
    console.warn("[Database] Gift code redemption backfill skipped:", error);
  }

  // Seed the serial counters from any collectibles minted before the counter
  // existed, then keep them at least as high as the current maximum.
  await connection.query(`
    INSERT IGNORE INTO collectible_counters (item_id, next_serial)
    SELECT item_id, MAX(serial) FROM collectibles GROUP BY item_id
  `);
  await connection.query(`
    UPDATE collectible_counters AS counter
    JOIN (SELECT item_id, MAX(serial) AS max_serial FROM collectibles GROUP BY item_id) AS minted
      ON minted.item_id = counter.item_id
    SET counter.next_serial = GREATEST(counter.next_serial, minted.max_serial)
  `);

  for (const [table, column] of [
    ["users", "genesis_opened_month"],
    ["catalog_products", "egg_image_url"],
    ["catalog_products", "young_dragon_image_url"],
    ["catalog_products", "dragon_image_url"],
    ["subscribed_nodes", "egg_image_url"],
    ["subscribed_nodes", "young_dragon_image_url"],
    ["subscribed_nodes", "dragon_image_url"],
    ["subscribed_nodes", "days_fed"],
  ]) {
    try {
      const definition = column === "days_fed"
        ? "INT NOT NULL DEFAULT 0"
        : table === "users" && column === "genesis_opened_month"
          ? "VARCHAR(7) NOT NULL DEFAULT ''"
          : "VARCHAR(512) DEFAULT ''";
      await connection.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
    } catch (error: any) {
      if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1060) throw error;
    }
  }

  await connection.query(
    "UPDATE subscribed_nodes SET days_fed = LEAST(duration, GREATEST(0, FLOOR(total_earned / daily_yield))) WHERE days_fed = 0 AND daily_yield > 0 AND total_earned >= daily_yield"
  );

  const [legacyBalanceColumns] = await connection.query(
    "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'recharge_balance'"
  );
  if ((legacyBalanceColumns as unknown[]).length > 0) {
    await connection.query(`CREATE TABLE IF NOT EXISTS app_migrations (
      migration_key VARCHAR(128) NOT NULL PRIMARY KEY,
      applied_at VARCHAR(64) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    const migrationConnection = await poolInstance.promise().getConnection();
    try {
      await migrationConnection.beginTransaction();
      const [markerResult] = await migrationConnection.query(
        "INSERT IGNORE INTO app_migrations (migration_key, applied_at) VALUES (?, ?)",
        ["unified-user-balance-v1", new Date().toISOString()]
      );
      if ((markerResult as mysql.ResultSetHeader).affectedRows === 1) {
        await migrationConnection.query(
          "UPDATE users SET points = COALESCE(points, 0) + COALESCE(recharge_balance, 0)"
        );
      }
      await migrationConnection.commit();
    } catch (error) {
      await migrationConnection.rollback();
      throw error;
    } finally {
      migrationConnection.release();
    }

    await connection.query("ALTER TABLE users DROP COLUMN recharge_balance");
  }

  for (const [column, definition] of [
    ["rechargeable_balance", "DOUBLE NOT NULL DEFAULT 0"],
    ["withdrawable_balance", "DOUBLE NOT NULL DEFAULT 0"],
    ["balance_buckets_migrated", "BOOLEAN NOT NULL DEFAULT FALSE"]
  ]) {
    try {
      await connection.query(`ALTER TABLE users ADD COLUMN \`${column}\` ${definition}`);
    } catch (error: any) {
      if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1060) throw error;
    }
  }

  // Preserve existing development balances while starting the two-wallet
  // model: legacy unified funds become rechargeable capital exactly once.
  await connection.query(`
    UPDATE users
    SET rechargeable_balance = COALESCE(points, 0),
        withdrawable_balance = 0,
        balance_buckets_migrated = TRUE
    WHERE balance_buckets_migrated = FALSE
  `);

  try {
    await connection.query("ALTER TABLE users ADD COLUMN id VARCHAR(32) NULL");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1060) throw error;
  }
  await connection.query("UPDATE users SET id = LOWER(REPLACE(UUID(), '-', '')) WHERE id IS NULL OR id = ''");

  const [primaryIndexes] = await connection.query("SHOW INDEX FROM users WHERE Key_name = 'PRIMARY'");
  const primaryColumns = (primaryIndexes as Array<{ Column_name?: string }>).map((row) => row.Column_name);
  if (primaryColumns.length !== 1 || primaryColumns[0] !== "id") {
    for (const table of ["subscribed_nodes", "collectibles", "notifications", "transactions", "vip_task_claims"]) {
      await connection.query(
        `UPDATE \`${table}\` AS child JOIN users AS user ON child.user_id = user.phone SET child.user_id = user.id`
      );
    }
    await connection.query(`
      UPDATE chat_messages AS message
      JOIN users AS user ON message.room_id = CONCAT('direct_', user.phone)
      SET message.room_id = CONCAT('direct_', user.id)
    `);
    await connection.query(`
      UPDATE chat_messages AS message
      JOIN users AS user ON message.sender = user.phone
      SET message.sender = user.id
    `);
    await connection.query(`
      UPDATE transactions AS t
      JOIN users AS user
        ON JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.sourceUserPhone')) = user.phone
      SET t.metadata = JSON_SET(t.metadata, '$.sourceUserPhone', user.id)
    `);
    await connection.query(`
      UPDATE transactions AS t
      JOIN users AS user ON t.item_id = user.phone
      SET t.item_id = user.id
      WHERE t.type = 'referral_signup_bonus'
    `);
    await connection.query("ALTER TABLE users DROP PRIMARY KEY, ADD PRIMARY KEY (id)");
  }
  await connection.query("ALTER TABLE users MODIFY COLUMN id VARCHAR(32) NOT NULL");
  await connection.query("ALTER TABLE users MODIFY COLUMN phone VARCHAR(32) NULL");
  try {
    await connection.query("CREATE UNIQUE INDEX uq_users_phone ON users (phone)");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1061) throw error;
  }
  try {
    await connection.query("CREATE UNIQUE INDEX uq_users_username ON users (username)");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1061) throw error;
  }

  await connection.query("ALTER TABLE users MODIFY COLUMN invite_code VARCHAR(64) NOT NULL");
  await connection.query("ALTER TABLE users MODIFY COLUMN referred_by_code VARCHAR(64) DEFAULT ''");
  try {
    await connection.query("ALTER TABLE users ADD COLUMN pending_referral_rewards DOUBLE NOT NULL DEFAULT 0");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1060) throw error;
  }

  try {
    await connection.query("ALTER TABLE notifications ADD COLUMN metadata JSON NULL");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1060) throw error;
  }

  // CREATE TABLE IF NOT EXISTS does not alter a database created by an older
  // release. Keep this migration small and idempotent so existing deposits are
  // preserved while the settlement guard is introduced.
  try {
    await connection.query("ALTER TABLE transactions ADD COLUMN balance_applied_at VARCHAR(64) NULL");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1060) {
      throw error;
    }
  }

  try {
    await connection.query("ALTER TABLE transactions ADD COLUMN external_reference VARCHAR(160) NULL");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1060) throw error;
  }
  try {
    await connection.query("CREATE UNIQUE INDEX uq_transactions_external_reference ON transactions (operator, external_reference)");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1061) throw error;
  }

  // Journey stage rewards: one claim per tier, tracked per user.
  try {
    await connection.query("ALTER TABLE users ADD COLUMN claimed_tier_rewards JSON NULL");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1060) {
      throw error;
    }
  }

  try {
    await connection.query("ALTER TABLE users ADD COLUMN telegram_id VARCHAR(32) NULL");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1060) throw error;
  }
  try {
    await connection.query("CREATE UNIQUE INDEX uq_users_telegram_id ON users (telegram_id)");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1061) throw error;
  }

  // Full tx-type migration to canonical names (no users: full migrate).
  try {
    await connection.query(`UPDATE transactions SET type = CASE
      WHEN LOWER(type) IN ('balance','manual') THEN 'deposit'
      WHEN LOWER(type) = 'deposit' THEN 'deposit'
      WHEN LOWER(type) IN ('withdraw','withdrawal') THEN 'withdrawal'
      WHEN LOWER(type) IN ('gift','register','bonus','reward') THEN 'registration_bonus'
      WHEN LOWER(type) IN ('checkin','checkin_bonus') THEN 'daily_checkin_bonus'
      WHEN LOWER(type) = 'voucher' THEN 'gift_code'
      WHEN LOWER(type) = 'referral' AND JSON_EXTRACT(metadata, '$.level') IS NOT NULL AND JSON_EXTRACT(metadata, '$.level') != 'null' THEN 'referral_level_income'
      WHEN LOWER(type) = 'referral' THEN 'referral_signup_bonus'
      WHEN LOWER(type) = 'vip_task' THEN 'vip_task'
      WHEN LOWER(type) IN ('gpu','gpu_activation','subscription') THEN 'product_activation'
      WHEN LOWER(type) IN ('yield','daily','daily accumulation') THEN 'daily_yield'
      ELSE type
    END WHERE LOWER(type) IN (
      'balance','manual','withdraw','gift','register','bonus','reward',
      'checkin','checkin_bonus','voucher','referral','gpu','gpu_activation','subscription','yield','daily','daily accumulation'
    ) OR type IN ('withdrawal','deposit','vip_task')`);
  } catch (error: any) {
    if (String(error?.code || "").includes("ER_NO_SUCH_TABLE")) {
      // table just created above; nothing to migrate
    } else {
      throw error;
    }
  }

  // Backfill product_activation metadata.sourceItemName/sourceItemId from catalog/out-of-band.
  try {
    await connection.query(`UPDATE transactions t
      LEFT JOIN subscribed_nodes sn ON JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.subscriptionId')) = sn.id
      LEFT JOIN catalog_products cp ON cp.id = COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.sourceItemId')), t.item_id, sn.item_id)
      SET t.metadata = JSON_SET(
        COALESCE(t.metadata, JSON_OBJECT()),
        '$.sourceItemName', COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.sourceItemName')), cp.name, sn.item_name, t.item_id),
        '$.sourceItemId', COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.sourceItemId')), t.item_id, sn.item_id, cp.id)
      )
      WHERE LOWER(t.type) = 'product_activation'
        AND (JSON_EXTRACT(t.metadata, '$.sourceItemName') IS NULL OR JSON_EXTRACT(t.metadata, '$.sourceItemId') IS NULL)`);
  } catch (error: any) {
    // best-effort backfill; ignore if catalog/subscribed_nodes missing or metadata not JSON
    if (!String(error?.code || "").includes("ER_NO_SUCH_TABLE") && !String(error?.message || "").includes("JSON")) {
      throw error;
    }
  }

  // Backfill daily_yield (Income) metadata for history product name/image without catalog fetch.
  try {
    await connection.query(`UPDATE transactions t
      LEFT JOIN subscribed_nodes sn ON JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.subscriptionId')) = sn.id
      LEFT JOIN catalog_products cp ON cp.id = COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.sourceItemId')), t.item_id, sn.item_id)
      SET t.metadata = JSON_SET(
        COALESCE(t.metadata, JSON_OBJECT()),
        '$.sourceItemName', COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.sourceItemName')), cp.name, sn.item_name),
        '$.sourceItemId', COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.sourceItemId')), t.item_id, sn.item_id, cp.id),
        '$.sourceItemImage', COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.sourceItemImage')), cp.image_url, cp.image, sn.image)
      )
      WHERE LOWER(t.type) = 'daily_yield'
        AND (JSON_EXTRACT(t.metadata, '$.sourceItemName') IS NULL OR JSON_EXTRACT(t.metadata, '$.sourceItemId') IS NULL OR JSON_EXTRACT(t.metadata, '$.sourceItemImage') IS NULL)`);
  } catch (error: any) {
    if (!String(error?.code || "").includes("ER_NO_SUCH_TABLE") && !String(error?.message || "").includes("JSON")) {
      throw error;
    }
  }

  // Repair daily_yield rows whose sourceItemImage is a non-URL value (legacy
  // catalog `image` fields hold Tailwind gradient keys, not URLs). The
  // backfill above only covers NULLs; these rows carry an explicit gradient
  // string that browsers cannot render, so resolve them from the catalog.
  try {
    await connection.query(`UPDATE transactions t
      LEFT JOIN catalog_products cp ON cp.id = COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.sourceItemId')), t.item_id)
      SET t.metadata = JSON_SET(
        t.metadata,
        '$.sourceItemImage', COALESCE(cp.image_url, cp.image)
      )
      WHERE LOWER(t.type) = 'daily_yield'
        AND JSON_EXTRACT(t.metadata, '$.sourceItemImage') IS NOT NULL
        AND JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.sourceItemImage')) NOT LIKE 'http%'
        AND JSON_UNQUOTE(JSON_EXTRACT(t.metadata, '$.sourceItemImage')) NOT LIKE 'data:%'
        AND COALESCE(cp.image_url, cp.image) LIKE 'http%'`);
  } catch (error: any) {
    if (!String(error?.code || "").includes("ER_NO_SUCH_TABLE") && !String(error?.message || "").includes("JSON")) {
      throw error;
    }
  }

  try {
    await connection.query("UPDATE transactions SET status = UPPER(status) WHERE LOWER(status) IN ('completed','successful','pending','failed') AND status != UPPER(status)");
  } catch (error: any) {
    if (String(error?.code || "").includes("ER_NO_SUCH_TABLE")) {
      // table just created above; nothing to normalize
    } else {
      throw error;
    }
  }

  try {
    await connection.query("ALTER TABLE notifications ADD COLUMN amount DOUBLE DEFAULT 0");
  } catch (error: any) {
    if (!String(error?.code || "").includes("DUPLICATE") && error?.errno !== 1060) {
      throw error;
    }
  }
}

export async function ensureUsernameUniqueIndex(): Promise<void> {
  if (!poolInstance) throw new Error("DATABASE_URL or MYSQL_URL is not configured");
  try {
    await poolInstance.promise().query("CREATE UNIQUE INDEX uq_users_username ON users (username)");
  } catch (error: any) {
    if (error?.errno !== 1061 && !String(error?.code || "").includes("DUPLICATE")) throw error;
  }
}

export { schema };
