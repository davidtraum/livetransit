import { DurableObject } from 'cloudflare:workers'
import type { DelayProfile, ModeGroup, UsualDelay } from '../../shared/types'
import { DelayStore, sweepGermany, type DelayQuestion } from './delays'
import { Upstream } from './upstream'

const now = () => Date.now() / 1000

/**
 * The delays of every line in Germany (one object for all, see delays.ts).
 * The cron trigger of the worker makes it sweep; it does the work itself, as
 * a Durable Object has the CPU time for tens of thousands of vehicles.
 */
export class DelayStats extends DurableObject<Env> {
  private store = new DelayStore(this.ctx.storage)

  /** Measures every vehicle under way right now. */
  async sweep(): Promise<void> {
    const upstream = new Upstream(this.env)
    const at = now()
    const { found, count, failed } = await sweepGermany((b) => upstream.vehiclesAt(b, at))
    await this.store.add(found, at)
    console.log(`delay sweep: ${count} vehicles, ${failed} boxes failed, ${Math.round(now() - at)} s`)
  }

  profile(mode: ModeGroup, line: string, areas: string[]): Promise<DelayProfile> {
    return this.store.profile(mode, line, areas, now())
  }

  usual(questions: DelayQuestion[]): Promise<(UsualDelay | null)[]> {
    return this.store.usual(questions, now())
  }
}

export const delayStats = (env: Env) => env.DELAY_STATS.get(env.DELAY_STATS.idFromName('de'), { locationHint: 'weur' })
