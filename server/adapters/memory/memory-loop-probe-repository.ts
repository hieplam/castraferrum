import { DomainError } from '../../../shared/domain/errors';
import type { ProbeRecord, ProbeSettings, ProbeState } from '../../../shared/domain/goal-loop';
import type { LoopProbeRepository } from '../../ports/loop-probe-repository';
import { clone, cmp, type MemoryDb, type ProbeRow } from './memory-db';

export class MemoryLoopProbeRepository implements LoopProbeRepository {
  readonly #db: MemoryDb;

  constructor(db: MemoryDb) {
    this.#db = db;
  }

  async get(loopId: string): Promise<ProbeRecord | null> {
    const row = this.#db.probes.get(loopId);
    return row ? this.#record(row) : null;
  }

  async list(): Promise<ProbeRecord[]> {
    return [...this.#db.probes.values()].sort((a, b) => cmp(a.loopId, b.loopId)).map((row) => this.#record(row));
  }

  async upsert(loopId: string, s: ProbeSettings): Promise<ProbeRecord> {
    const loop = this.#db.loops.get(loopId);
    if (!loop) throw new DomainError('LOOP_NOT_FOUND', `No loop ${loopId}`);
    const { restartPolicy, ...settings } = clone(s);
    const old = this.#db.probes.get(loopId);
    const row: ProbeRow = old ? { ...old, ...settings } : { loopId, ...settings, state: 'active', lastLine: null, lastProbeAt: null };
    this.#db.transaction(() => {
      this.#db.writeLoop({ ...loop, restartPolicy });
      this.#db.writeProbe(row);
    });
    return this.#record(row);
  }

  async remove(loopId: string): Promise<void> {
    this.#db.probes.delete(loopId);
  }

  async record(loopId: string, r: { state: ProbeState; lastLine: string | null; at: Date }): Promise<void> {
    const old = this.#db.probes.get(loopId);
    if (!old) return;
    this.#db.writeProbe({ ...old, state: r.state, lastLine: r.lastLine, lastProbeAt: new Date(r.at) });
  }

  /** The row with the restart policy of its loop, like the join of the Postgres repository. */
  #record(row: ProbeRow): ProbeRecord {
    return { ...clone(row), restartPolicy: this.#db.loops.get(row.loopId)!.restartPolicy };
  }
}
