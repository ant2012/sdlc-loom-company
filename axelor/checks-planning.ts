// Runs what was agreed for planned dates that can be kept (PP-491), for safety boxes and for syringes. Can be repeated.
import { Axelor } from '../connect/src/production.ts'
import { BASE, check, finish, Session, sql } from './api.ts'
import { realisticDates } from './planning.ts'

const PRODUCTS = (process.env.CHECK_PRODUCTS ?? 'EQPT-0004,EQPT-0002').split(',')
const factory = new Axelor(BASE, 'admin', 'admin', 'Sale order modified')
await realisticDates(await Session.signIn(), PRODUCTS)

/** Planned the way the connection does it. */
async function plan(code: string, pieces: number, urgent = false): Promise<number> {
  const mark = `check/${code}/${Date.now()}`
  await factory.create(mark, code, pieces, 'Checks', urgent)
  const [order] = await factory.ordersWithMark(mark)
  await factory.plan(order!.id)
  return order!.id
}
type Step = { place: string; from: string; to: string }
const steps = (order: number): Step[] => sql(`select w.name, s.planned_start_datet, s.planned_end_datet from production_operation_order s join production_work_center w on w.id = s.work_center
  where s.manuf_order = ${order} order by s.id`).map(([place, from, to]) => ({ place: place!, from: from!, to: to! }))
const end = (order: number) => sql(`select planned_end_datet from production_manuf_order where id = ${order}`)[0]![0]!

/** Axelor works from 8:30 to 12:00 and from 14:00 to 17:30, on Monday to Friday. */
const atWork = (time: string) => {
  const at = new Date(`${time.replace(' ', 'T')}Z`)
  const minutes = at.getUTCHours() * 60 + at.getUTCMinutes()
  return ![0, 6].includes(at.getUTCDay()) && (minutes >= 510 && minutes <= 720 || minutes >= 840 && minutes <= 1050)
}

for (const code of PRODUCTS) {
  const [first, second, urgent] = [await plan(code, 20), await plan(code, 20), await plan(code, 20, true)]
  const [a, b, c] = [first, second, urgent].map(steps) as [Step[], Step[], Step[]]
  const waits = (later: Step[], earlier: Step[]) => later.every((s, i) => s.place === earlier[i]!.place && s.from >= earlier[i]!.to)
  check('SC-408 V8', `${code}, two orders of twenty`, waits(b, a) && end(second) > end(first), { first: a, second: b })
  check('SC-408 V8', `${code}, an urgent order after them`, waits(c, b) && end(urgent) > end(second), { urgent: c })
  check('SC-408 V9', `${code}, three orders of twenty`, [...a, ...b, ...c].every((s) => atWork(s.from) && atWork(s.to)), { ends: [first, second, urgent].map(end) })
}
finish()
