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
  ensureMetricSampleColumns(db);
  ensureCompletionObservationColumns(db);
  ensureCompletionIndexes(db);
}

function columnNames(db: Database.Database): Set<string> {
  return new Set(
    (db.prepare(`PRAGMA table_info(metric_samples)`).all() as { name: string }[]).map(
      (r) => r.name
    )
  );
}

function ensureMetricSampleColumns(db: Database.Database): void {
  let names = columnNames(db);

  /** Legacy mis-name: column held RPM or percent; renamed to `gpu_fan_speed`. */
  if (names.has("gpu_fan_rpm") && !names.has("gpu_fan_speed")) {
    db.exec(`ALTER TABLE metric_samples RENAME COLUMN gpu_fan_rpm TO gpu_fan_speed`);
    names = columnNames(db);
  }

  /** `power_system_watts` mixed IOReport “system” with battery fallback; renamed for clearer semantics. */
  if (names.has("power_system_watts") && !names.has("power_platform_watts")) {
    db.exec(
      `ALTER TABLE metric_samples RENAME COLUMN power_system_watts TO power_platform_watts`
    );
    names = columnNames(db);
  }

  const add = (col: string, decl: string) => {
    if (!names.has(col)) {
      db.exec(`ALTER TABLE metric_samples ADD COLUMN ${col} ${decl}`);
      names.add(col);
    }
  };
  add("cpu_perf_percent", "REAL");
  add("cpu_eff_percent", "REAL");
  add("gpu_fan_speed", "REAL");
  add("gpu_fan_unit", "TEXT");
  add("power_platform_watts", "REAL");
  add("power_cpu_watts", "REAL");
  add("power_gpu_watts", "REAL");
  add("active_models_json", "TEXT");
  add("primary_loaded_model", "TEXT");
  add("loaded_model_count", "INTEGER");
  add("gpu_controllers_json", "TEXT");
  add("hw_cpu_temp_c", "REAL");
  add("hw_gpu_temp_c", "REAL");
  add("batt_power_in_w", "REAL");
  add("batt_power_out_w", "REAL");
  add("disk_total_bytes", "INTEGER");
}

function completionColumnNames(db: Database.Database): Set<string> {
  return new Set(
    (
      db.prepare(`PRAGMA table_info(completion_observations)`).all() as { name: string }[]
    ).map((r) => r.name)
  );
}

function ensureCompletionObservationColumns(db: Database.Database): void {
  let names = completionColumnNames(db);
  if (!names.has("conversation_id")) {
    db.exec(`ALTER TABLE completion_observations ADD COLUMN conversation_id TEXT`);
    names = completionColumnNames(db);
  }
  if (!names.has("lm_studio_session_id")) {
    db.exec(`ALTER TABLE completion_observations ADD COLUMN lm_studio_session_id TEXT`);
  }
}

function ensureCompletionIndexes(db: Database.Database): void {
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_completion_observations_ts_model ON completion_observations(ts, model)`
  );
}
