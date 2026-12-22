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

    CREATE TABLE IF NOT EXISTS cache_log_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      source TEXT NOT NULL DEFAULT 'server',
      model TEXT,
      used_tokens INTEGER NOT NULL,
      budget_tokens INTEGER NOT NULL,
      lms_timestamp_ms INTEGER,
      raw_content TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_cache_log_events_ts ON cache_log_events(ts);
  `);
  ensureMetricSampleColumns(db);
  ensureCompletionObservationColumns(db);
  ensureCompletionIndexes(db);
  ensureCacheLogIndexes(db);
  ensureChatTurnSnapshots(db);
}

function chatTurnSnapshotColumnNames(db: Database.Database): Set<string> {
  return new Set(
    (
      db.prepare(`PRAGMA table_info(chat_turn_snapshots)`).all() as { name: string }[]
    ).map((r) => r.name),
  );
}

function ensureChatTurnSnapshots(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_turn_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      conversation_id TEXT NOT NULL,
      model TEXT,
      messages_json TEXT NOT NULL,
      assistant_text TEXT NOT NULL DEFAULT '',
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      tps REAL,
      prompt_cached_tokens INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_chat_turn_snapshots_conv_ts ON chat_turn_snapshots(conversation_id, ts);
  `);
  let names = chatTurnSnapshotColumnNames(db);
  const add = (col: string, decl: string) => {
    if (!names.has(col)) {
      db.exec(`ALTER TABLE chat_turn_snapshots ADD COLUMN ${col} ${decl}`);
      names.add(col);
    }
  };
  add("prompt_cached_tokens", "INTEGER");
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
  add("gpus_json", "TEXT");
  add("gpu_count", "INTEGER");
  add("total_gpu_vram_used_bytes", "REAL");
  add("total_gpu_vram_total_bytes", "REAL");
  add("total_gpu_power_watts", "REAL");
  add("avg_gpu_temp_c", "REAL");
  add("hw_cpu_temp_c", "REAL");
  add("hw_gpu_temp_c", "REAL");
  add("batt_power_in_w", "REAL");
  add("batt_power_out_w", "REAL");
  add("disk_total_bytes", "INTEGER");
  add("gpu_mem_used_bytes", "INTEGER");
  add("gpu_mem_total_bytes", "INTEGER");
  add("ls_json", "TEXT");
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
    names = completionColumnNames(db);
  }
  if (!names.has("stream_elapsed_ms")) {
    db.exec(`ALTER TABLE completion_observations ADD COLUMN stream_elapsed_ms INTEGER`);
    names = completionColumnNames(db);
  }
  if (!names.has("time_to_first_token_ms")) {
    db.exec(`ALTER TABLE completion_observations ADD COLUMN time_to_first_token_ms INTEGER`);
    names = completionColumnNames(db);
  }
  if (!names.has("prompt_cached_tokens")) {
    db.exec(`ALTER TABLE completion_observations ADD COLUMN prompt_cached_tokens INTEGER`);
    names = completionColumnNames(db);
  }
  if (!names.has("ingest_channel")) {
    db.exec(`ALTER TABLE completion_observations ADD COLUMN ingest_channel TEXT`);
    names = completionColumnNames(db);
  }
}

function ensureCompletionIndexes(db: Database.Database): void {
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_completion_observations_ts_model ON completion_observations(ts, model)`
  );
}

/** Speeds diagnostics ↔ server log correlation on `lms_timestamp_ms` (partial: non-null rows only). */
function ensureCacheLogIndexes(db: Database.Database): void {
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_cache_log_events_lms_ts ON cache_log_events(lms_timestamp_ms)
     WHERE lms_timestamp_ms IS NOT NULL`,
  );
}
