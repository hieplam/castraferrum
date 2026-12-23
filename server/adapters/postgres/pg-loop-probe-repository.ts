import type pg from 'pg';
import { DomainError } from '../../../shared/domain/errors';
import type { ProbeRecord, ProbeSettings, ProbeState } from '../../../shared/domain/goal-loop';
import type { LoopProbeRepository } from '../../ports/loop-probe-repository';
import { json } from './pg-util';

type Row = Record<string, unknown>;

/** The restart policy is a column of the loop. */
const SELECT = 'SELECT p.*, l.restart_policy FROM loop_probes p JOIN loops l ON l.id = p.loop_id';

function toProbe(r: Row): ProbeRecord {
  return {
    loopId: r.loop_id as string,
    command: r.command as string[],
    claim: r.claim as string[],
    release: r.release as string[],
    resources: r.resources as ProbeRecord['resources'],
    laneEnv: r.lane_env as Record<string, string>,
    laneBasePort: (r.lane_base_port as number | null) ?? null,
    restartPolicy: r.restart_policy as ProbeRecord['restartPolicy'],
    tokenBudget: r.token_budget === null || r.token_budget === undefined ? null : Number(r.token_budget), // pg gives a bigint as a string
    state: r.state as ProbeState,
    lastLine: (r.last_line as string | null) ?? null,
    lastProbeAt: (r.last_probe_at as Date | null) ?? null,
  };
}

export class PgLoopProbeRepository implements LoopProbeRepository {
  readonly #pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.#pool = pool;
  }

  async get(loopId: string): Promise<ProbeRecord | null> {
    const { rows } = await this.#pool.query(`${SELECT} WHERE p.loop_id = $1`, [loopId]);
    return rows[0] ? toProbe(rows[0]) : null;
  }

  async list(): Promise<ProbeRecord[]> {
    const { rows } = await this.#pool.query(`${SELECT} ORDER BY p.loop_id`);
    return rows.map(toProbe);
  }

  async upsert(loopId: string, s: ProbeSettings): Promise<ProbeRecord> {
    // One statement, so the policy and the probe change together. An unknown loop gives no row in `loop`, so nothing is inserted.
    const { rows } = await this.#pool.query(
      `WITH loop AS (
         UPDATE loops SET restart_policy = $8 WHERE id = $1 RETURNING id, restart_policy
       ), probe AS (
         INSERT INTO loop_probes (loop_id, command, claim, release, resources, lane_env, lane_base_port, token_budget)
         SELECT id, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7::integer, $9::bigint FROM loop
         ON CONFLICT (loop_id) DO UPDATE SET command = EXCLUDED.command, claim = EXCLUDED.claim, release = EXCLUDED.release,
           resources = EXCLUDED.resources, lane_env = EXCLUDED.lane_env, lane_base_port = EXCLUDED.lane_base_port,
           token_budget = EXCLUDED.token_budget
         RETURNING *
       )
       SELECT probe.*, loop.restart_policy FROM probe JOIN loop ON loop.id = probe.loop_id`,
      [loopId, json(s.command), json(s.claim), json(s.release), json(s.resources), json(s.laneEnv), s.laneBasePort, s.restartPolicy, s.tokenBudget],
    );
    if (!rows[0]) throw new DomainError('LOOP_NOT_FOUND', `No loop ${loopId}`);
    return toProbe(rows[0]);
  }

  async remove(loopId: string): Promise<void> {
    await this.#pool.query('DELETE FROM loop_probes WHERE loop_id = $1', [loopId]);
  }

  async record(loopId: string, r: { state: ProbeState; lastLine: string | null; at: Date }): Promise<void> {
    await this.#pool.query('UPDATE loop_probes SET state = $2, last_line = $3, last_probe_at = $4 WHERE loop_id = $1', [
      loopId,
      r.state,
      r.lastLine,
      r.at,
    ]);
  }
}
