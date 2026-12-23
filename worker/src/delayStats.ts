import { DurableObject } from 'cloudflare:workers'
import { statDay, type StatFilter, type StatPeriod } from '../../shared/stats'
import type { DelayProfile, ModeGroup, UsualDelay } from '../../shared/types'
import { DelayStore, sweepGermany, type DelayQuestion } from './delays'
import { StatsStore, StatsSweep } from './stats'
import { Upstream } from './upstream'

const now = () => Date.now() / 1000

/**
 * The delays of every line in Germany (one object for all, see delays.ts) and
 * the statistics about the whole country (stats.ts), both from the same sweeps.
 * The cron trigger of the worker makes it sweep; it does the work itself, as
 * a Durable Object has the CPU time for tens of thousands of vehicles.
 */
export class DelayStats extends DurableObject<Env> {
  private store = new DelayStore(this.ctx.storage)
  private stats = new StatsStore(this.ctx.storage)
  /** Statistics worked out since the last sweep, by what was asked: they do not change until the next one (or the next day). */
  private answers = new Map<string, string>()

  /** Measures every vehicle under way right now. */
  async sweep(): Promise<void> {
    const upstream = new Upstream(this.env)
    const at = now()
    const stats = new StatsSweep()
    const { found, records, mixups, count, failed } = await sweepGermany((b) => upstream.vehiclesAt(b, at), stats, await this.store.mixups(at))
    await this.store.addMixups(mixups, at)
    await this.store.add(found, at, records)
    await this.stats.add(stats, at, failed === 0)
    this.answers.clear()
    console.log(`delay sweep: ${count} vehicles, ${failed} boxes failed, ${Math.round(now() - at)} s${mixups.length ? `, data of another run: ${mixups.join(', ')}` : ''}`)
  }

  profile(mode: ModeGroup, line: string, areas: string[]): Promise<DelayProfile> {
    return this.store.profile(mode, line, areas, now())
  }

  usual(questions: DelayQuestion[]): Promise<(UsualDelay | null)[]> {
    return this.store.usual(questions, now())
  }

  /** The statistics as JSON (GermanyStats, HeatStats or LineStats); the last two only for the vehicles of a filter. */
  async statistics(kind: 'germany' | 'map' | 'lines', period: StatPeriod, filter: StatFilter | null): Promise<string> {
    const at = now()
    const key = `${kind}|${period}|${filter}|${statDay(at)}`
    const known = this.answers.get(key)
    if (known) return known
    const answer =
      kind === 'germany'
        ? await this.stats.germany(period, at)
        : kind === 'map'
          ? await this.stats.map(period, filter ?? 'trains', at)
          : await this.stats.lines(period, filter ?? 'trains', at)
    const body = JSON.stringify(answer)
    this.answers.set(key, body)
    return body
  }
}

export const delayStats = (env: Env) => env.DELAY_STATS.get(env.DELAY_STATS.idFromName('de'), { locationHint: 'weur' })
