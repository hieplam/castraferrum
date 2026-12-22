/** One console-wide setting (open-in-terminal spec D2). The service that owns a key checks the shape of its value. */
export type SettingRecord = { key: string; value: unknown; updatedAt: Date };

export interface SettingsRepository {
  /** `null` = nothing is stored for the key. */
  get(key: string): Promise<SettingRecord | null>;
  /** Writes the value, or replaces the stored one. */
  set(record: SettingRecord): Promise<void>;
}
