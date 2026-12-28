// Sets Axelor up so that its planned dates can be kept: a machine makes one order at a time and only in working hours, and so does a place where people work.
import { Session, sql } from './api.ts'

const CONFIG = 'com.axelor.apps.production.db.ProductionConfig'
const MACHINE = 'com.axelor.apps.production.db.Machine'
const STEP = 'com.axelor.apps.production.db.ProdProcessLine'
const WORKPLACE = 'com.axelor.apps.production.db.WorkCenter'
const MACHINE_AND_PEOPLE = 3
/** One machine makes one order after the other. Before, each order was planned as if it were the only one. */
const LIMITED = 2

const STEPS = `production_prod_process_line l join production_bill_of_material b on b.prod_process = l.prod_process
  join base_product p on p.default_bill_of_material = b.id join production_work_center w on w.id = l.work_center`
const of = (products: string[]) => `p.code in (${products.map((p) => `'${p}'`).join()})`

export async function realisticDates(screen: Session, products: string[]) {
  const [config] = await screen.find(CONFIG, 'self.id > 0', ['version', 'capacity'])
  if (config.capacity !== LIMITED) await screen.save(CONFIG, { id: config.id, version: config.version, capacity: LIMITED })

  const [hours] = await screen.find('com.axelor.apps.base.db.WeeklyPlanning', 'self.typeSelect = 1', ['name'])
  for (const machine of await screen.find(MACHINE, 'self.weeklyPlanning is null', ['version'])) {
    await screen.save(MACHINE, { id: machine.id, version: machine.version, weeklyPlanning: { id: hours.id } })
  }

  // Axelor plans hours and waiting only for machines. So a place where people work gets one too, such as a packing table.
  const places = sql(`select distinct w.id, w.version, w.name from ${STEPS} where ${of(products)} and w.machine is null order by 1`)
  for (const [id, version, name] of places) {
    const known = await screen.find(MACHINE, `self.name = '${name}'`, ['name'])
    const place = known[0] ?? await screen.save(MACHINE, { name, code: `PLACE-${id}`, weeklyPlanning: { id: hours.id } })
    await screen.save(WORKPLACE, { id: Number(id), version: Number(version), workCenterTypeSelect: MACHINE_AND_PEOPLE, machine: { id: place.id } })
  }
  // Their steps take the time that is entered, for up to a hundred pieces. Without a number, they took none.
  for (const [id, version] of sql(`select distinct l.id, l.version from ${STEPS} where ${of(products)} and coalesce(l.max_capacity_per_cycle, 0) = 0`)) {
    await screen.save(STEP, { id: Number(id), version: Number(version), maxCapacityPerCycle: 100 })
  }
}

if (import.meta.main) await realisticDates(await Session.signIn(), ['EQPT-0004', 'EQPT-0002'])
