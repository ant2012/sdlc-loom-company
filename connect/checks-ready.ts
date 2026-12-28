// Runs what was agreed for "A customer sees when the order will be ready" (SC-492 of PP-491), for safety boxes and syringes. Can be repeated.
// Solidus, Kafka, Axelor, and the mail server are real, with invented data. It sets Axelor up with planned dates that can be kept.
import { writeFileSync } from 'node:fs'
import { Session, check, finish, setStock, sql } from '../axelor/api.ts'
import { realisticDates } from '../axelor/planning.ts'
import { BASE as SHOP, buy, call, cancel, staff, stock } from '../solidus/api.ts'
import { aside, folder, fresh, quiet, start, stop, stopAll, until } from './world.ts'

const PRODUCTS = [{ number: 'EQPT-0004', shop: 'BOX-1' }, { number: 'EQPT-0002', shop: 'SYR-5' }]
const MAIL = process.env.MAIL_PAGE ?? 'http://127.0.0.1:8025'

const screen = await Session.signIn()
await realisticDates(screen, PRODUCTS.map((p) => p.number))
const press = (id: number, button: string, more = {}) => screen.press(`action-manuf-order-method-${button}`, { id, ...more })
for (const [part] of sql(`select distinct l.product from production_bill_of_material_line l join base_product p on p.default_bill_of_material = l.bill_of_material_parent where p.code in ('EQPT-0004', 'EQPT-0002')`)) await setStock(screen, Number(part), 1000)

// After an earlier run, orders may still wait, or little may be left. Then the warehouse books goods in, which go to those orders first.
for (const { shop } of PRODUCTS) {
  const { id, count_on_hand, backorderable } = (await call('GET', `variants?q[sku_eq]=${shop}`)).variants[0].stock_items[0]
  if (!backorderable) throw new Error(`Staff have to allow orders of ${shop} without stock first.`)
  if (count_on_hand < 20) await call('POST', 'stock_locations/1/stock_movements', { stock_movement: { stock_item_id: id, quantity: 100 - count_on_hand } })
}

writeFileSync(`${folder}/products.json`, JSON.stringify(PRODUCTS))
const settings = { ...fresh(), CONNECT_PRODUCTS: `${folder}/products.json` }
sql(`update production_manuf_order set import_id = 'earlier-${Date.now()}/' || import_id where import_id like 'shop/%'`)
const group = `checks-${Date.now()}`
const begin = (name: string) => start(name, { ...settings, CONNECT_GROUP: `${group}-${name}` })
begin('shop')
begin('production')

type Ready = { state: string; day: string | null; says: string } | null
/** As the customer sees it, with the secret key of the order. */
async function sees(number: string): Promise<Ready> {
  const { token } = await call('GET', `orders/${number}`)
  return (await (await fetch(`${SHOP}/api/orders/${number}`, { headers: { 'x-spree-order-token': token } })).json()).ready
}
const showsDay = (number: string, day: string) => until(() => sees(number), (r) => r?.day === day)
const shows = (number: string, state: string | undefined) => until(() => sees(number), (r) => r?.state === state)
const mails = async (number: string): Promise<{ to: string; subject: string; text: string }[]> => {
  const { messages } = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`subject:${number}`)}`)).json() as { messages: any[] }
  return Promise.all(messages.map(async (m) => ({ to: m.To[0].Address, subject: m.Subject, text: (await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json() as any).Text.trim() })))
}

type Made = { id: number; product: string; state: number; from: string; day: string }
const made = (number: string): Made[] => sql(`select o.id, p.code, o.status_select, o.planned_start_datet, o.planned_end_datet from production_manuf_order o join base_product p on p.id = o.product
  where o.import_id like 'shop/${number}/%' order by o.id`).map(([id, product, state, from, end]) => ({ id: Number(id), product: product!, state: Number(state), from: from!, day: (end ?? '').slice(0, 10) }))
const plannedFor = (number: string, orders = 1) => until(() => made(number), (list) => list.length === orders && list.every((o) => o.state === 3))
const lastDay = (list: Made[]) => list.map((o) => o.day).sort().at(-1)!
/** The planner enters another start, and Axelor plans the steps again from there. */
async function move(order: Made, days: number): Promise<Made & { said: string }> {
  const from = new Date(Date.parse(`${order.from.replace(' ', 'T')}Z`) + days * 24 * 3600 * 1000).toISOString()
  const said = await press(order.id, 'update-planned-dates', { plannedStartDateT: from })
  const [[start, end]] = sql(`select planned_start_datet, planned_end_datet from production_manuf_order where id = ${order.id}`) as [[string, string]]
  return { ...order, from: start, day: end.slice(0, 10), said }
}
const complete = async (order: Made) => { for (const button of ['start', 'finish']) await press(order.id, button) }

// Everything is in stock

for (const { shop: sku } of PRODUCTS) {
  const had = await stock(sku)
  const ready = await buy({ [sku]: 2 })
  const soon = await sees(ready)
  await plannedFor(ready)
  await quiet(3000)
  check('SC-492 V3', `two of ${sku}, ${had} in stock`, soon === null && await sees(ready) === null, { shown: await sees(ready), axelor: made(ready) })
}
// Somebody buys all that is left, so the next customers have to wait.
await buy(Object.fromEntries(await Promise.all(PRODUCTS.map(async (p) => [p.shop, await stock(p.shop)]))))

/** Two days later. If the machines are taken then anyway, so that the end stays the same, the planner goes on until it is after this day. */
async function moveAfter(order: Made, day: string) {
  let moved = await move(order, 2)
  for (let days = 4; moved.day <= day && days < 60; days += 2) moved = await move(order, days)
  return moved
}

for (const { number: code, shop: sku } of PRODUCTS) {

  // Production is not planned yet

  await stop('production')
  const first = await buy({ [sku]: 5 })
  const early = await sees(first)
  begin('production')
  const [plan] = await plannedFor(first) as [Made]
  const day = await showsDay(first, plan.day)
  check('SC-492 V1', `five of ${sku}, before production has planned them`, early?.state === 'not_known' && early.day === null, early)
  check('SC-492 outcome', `five of ${sku}, none in stock`, day?.state === 'planned' && day.day === plan.day && plan.product === code, { shown: day, axelor: plan })

  // The planned day moves

  const later = await moveAfter(plan, plan.day)
  const shown = await showsDay(first, later.day)
  const told = await until(() => mails(first), (list) => list.length > 0, 25)
  check('SC-492 V2', `${sku}, the planner moves it to a later day`, later.day > plan.day && shown?.day === later.day && told.length === 1 && told[0]!.to === 'someone@example.com' && told[0]!.text.includes(shown.says),
    { before: plan.day, axelor: later, shown, mails: told })
  const sooner = await move(plan, 0)
  const again = await showsDay(first, sooner.day)

  // Both products are missing, and another order finishes one of them

  const both = await buy(Object.fromEntries(PRODUCTS.map((p) => [p.shop, 3])))
  let two = await plannedFor(both, 2)
  const mine = two.find((o) => o.product === code)!
  const last = await moveAfter(mine, lastDay(two))
  two = made(both)
  const ofBoth = await showsDay(both, last.day)
  check('SC-492 outcome', `both products are missing, and ${sku} is planned last`, lastDay(two) === last.day && two.some((o) => o.day < last.day) && ofBoth?.day === last.day, { shown: ofBoth, axelor: two })

  // The planner cancels it

  await press(mine.id, 'cancel')
  const unknown = await shows(both, 'not_known')
  check('SC-492 V1', `the planner cancelled the ${sku} of an order`, unknown?.state === 'not_known', { shown: unknown, axelor: made(both) })

  // Finished, or not needed any more

  await complete(made(first)[0]!)
  const done = await shows(first, undefined)
  check('SC-492 V4', `the five of ${sku} are finished`, done === null && made(first)[0]!.state === 6, { shown: done, axelor: made(first) })

  const unwanted = await buy({ [sku]: 2 })
  const [its] = await plannedFor(unwanted) as [Made]
  const was = await showsDay(unwanted, its.day)
  await cancel(unwanted)

  const cut = await buy({ [sku]: 2 })
  const cutDay = await showsDay(cut, (await plannedFor(cut))[0]!.day)
  staff(`o = Spree::Order.find_by!(number: '${cut}'); Spree::OrderCancellations.new(o).short_ship(o.inventory_units.backordered.to_a)`)
  const nothing = await sees(cut)

  // It is late

  const slow = await buy({ [sku]: 2 })
  const [slowly] = await plannedFor(slow) as [Made]
  await showsDay(slow, slowly.day)
  // Only the clock can do this. So the day is set back by hand.
  sql(`update production_manuf_order set planned_end_datet = now() - interval '2 days', updated_on = now() where id = ${slowly.id}`)
  const late = await shows(slow, 'late')
  const slowAsMade = made(slow)

  // Nothing more should happen to any of them

  await quiet()
  check('SC-492 V2', `${sku}, then to an earlier day`, sooner.day < later.day && again?.day === sooner.day && (await mails(first)).length === 1, { before: later.day, axelor: sooner, shown: again, mails: (await mails(first)).length })
  check('SC-492 V4', `an order of ${sku} was cancelled`, was?.day === its.day && await sees(unwanted) === null, { before: was, after: await sees(unwanted) })
  check('SC-492 V4', `staff cancelled the ${sku} that the order waited for`, cutDay?.state === 'planned' && nothing === null && await sees(cut) === null, { before: cutDay, after: await sees(cut) })
  check('SC-492 V5', `the planned day of ${sku} was two days ago`, late?.state === 'late' && late.day === null && (await mails(slow)).length === 0, { shown: late, axelor: slowAsMade, mails: (await mails(slow)).length })

  // Nothing of this product waits any more when the next one is tried.
  await Promise.all([both, slow].map(cancel))
}
check('SC-492 outcome', 'after all of this, no message was set aside', aside('shop').length === 0 && aside('production').length === 0, { aside: [...aside('shop'), ...aside('production')] })

await stopAll()
finish()
