import type Database from "better-sqlite3";

export function migrate(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS metric_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      cpu_percent REAL,
      mem_used_bytes INTEGER,
      mem_total_bytes INTEGER,
      disk_free_bytes INTEGER,
      disk_path TEXT,
      net_rx_bps REAL,
      net_tx_bps REAL,
      gpu_util REAL,
      ps_json TEXT,
      models_json TEXT,
      lm_api_ok INTEGER NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_metric_samples_ts ON metric_samples(ts);

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      type TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '{}'
    );

    CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
    CREATE INDEX IF NOT EXISTS idx_events_type ON events(type);

    CREATE TABLE IF NOT EXISTS completion_observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      model TEXT,
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      total_tokens INTEGER,
      tps REAL,
      via_proxy INTEGER NOT NULL DEFAULT 0,
      status_code INTEGER,
      path TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_completion_ts ON completion_observations(ts);

    CREATE TABLE IF NOT EXISTS rollups_daily (
      day TEXT PRIMARY KEY NOT NULL,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      completion_count INTEGER NOT NULL DEFAULT 0,
      http_errors INTEGER NOT NULL DEFAULT 0,
      lms_errors INTEGER NOT NULL DEFAULT 0
    );
  `);
}
