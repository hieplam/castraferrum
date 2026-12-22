import type { SettingRecord, SettingsRepository } from '../../ports/settings-repository';
import { clone, type MemoryDb } from './memory-db';

export class MemorySettingsRepository implements SettingsRepository {
  readonly #db: MemoryDb;

  constructor(db: MemoryDb) {
    this.#db = db;
  }

  async get(key: string): Promise<SettingRecord | null> {
    const row = this.#db.settings.get(key);
    return row ? clone(row) : null;
  }

  async set(record: SettingRecord): Promise<void> {
    this.#db.settings.set(record.key, clone(record));
  }
}
