import type pg from 'pg';
import type { SettingRecord, SettingsRepository } from '../../ports/settings-repository';

export class PgSettingsRepository implements SettingsRepository {
  readonly #pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.#pool = pool;
  }

  async get(key: string): Promise<SettingRecord | null> {
    const { rows } = await this.#pool.query('SELECT key, value, updated_at FROM console_settings WHERE key = $1', [key]);
    const row = rows[0] as { key: string; value: unknown; updated_at: Date } | undefined;
    return row ? { key: row.key, value: row.value, updatedAt: row.updated_at } : null;
  }

  async set(record: SettingRecord): Promise<void> {
    await this.#pool.query(
      `INSERT INTO console_settings (key, value, updated_at) VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
      [record.key, JSON.stringify(record.value), record.updatedAt],
    );
  }
}
