// Runs what Loom says about customers who look at their orders (SC-132), with two customers and a guest. Can be repeated.
import { check, finish } from '../openlmis/api.ts'
import { BASE, buy, call, cancel, staff } from './api.ts'

type Answer = { status: number; body: any }
/** Asks the shop as somebody: with the key of an account, the secret key of an order, or nothing. */
async function ask(who: Record<string, string>, method: string, path: string, body?: object): Promise<Answer> {
  const response = await fetch(`${BASE}/api/${path}`, { method, headers: { ...who, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  return { status: response.status, body: await response.json().catch(() => null) }
}
const account = (key: string) => ({ authorization: `Bearer ${key}` })
const secret = (key: string) => ({ 'x-spree-order-token': key })

/** New accounts for every product, so nothing from before is in their lists. */
function signUp(name: string): { id: number; key: string } {
  const key = `${name}-${Date.now()}`
  return { key, id: Number(staff(`u = Spree.user_class.create!(email: '${key}@example.com', password: 'secret-123'); u.update_columns(spree_api_key: '${key}'); puts u.id`).split('\n').at(-1)) }
}

/** The customer goes through the checkout alone. `until` leaves the order unfinished. */
async function order(customer: { key: string }, sku: string, until: 'cart' | 'placed' = 'placed'): Promise<string> {
  const me = account(customer.key)
  const must = async (method: string, path: string, body?: object) => {
    const { status, body: said } = await ask(me, method, path, body)
    if (status >= 300) throw new Error(`${method} ${path}: ${status} ${JSON.stringify(said).slice(0, 300)}`)
    return said
  }
  const variant_id = (await call('GET', `variants?q[sku_eq]=${sku}`)).variants[0].id
  const { number } = await must('POST', 'orders', { order: { line_items: [{ variant_id, quantity: 1 }] } })
  if (until === 'cart') return number
  const country_id = (await call('GET', 'countries?q[iso_eq]=US')).countries[0].id
  const state_id = (await call('GET', `states?country_id=${country_id}`)).states[0].id
  const address = { name: 'A Person', address1: '1 Street', city: 'Town', zipcode: '12345', phone: '5550100', country_id, state_id }
  await must('PUT', `checkouts/${number}/next`)
  await must('PUT', `checkouts/${number}`, { order: { bill_address_attributes: address, ship_address_attributes: address } })
  const { payment_methods } = await must('PUT', `checkouts/${number}/next`)
  const invoice = payment_methods.find((m: any) => m.name === 'Invoice').id
  await must('PUT', `checkouts/${number}`, { order: { payments_attributes: [{ payment_method_id: invoice }] } })
  if ((await must('PUT', `checkouts/${number}/complete`)).state !== 'complete') throw new Error(`${number} was not placed`)
  return number
}

/** Staff take the payment and send the parcel. */
async function ship(number: string) {
  const { payments, shipments } = await call('GET', `orders/${number}`)
  await call('PUT', `orders/${number}/payments/${payments[0].id}/capture`)
  await call('PUT', `shipments/${shipments[0].number}/ship`)
}

for (const sku of (process.env.CHECK_PRODUCTS ?? 'BOX-1,SYR-5,BAG-1').split(',')) {
  const [item] = (await call('GET', `variants?q[sku_eq]=${sku}`)).variants[0].stock_items
  if (item.count_on_hand < 20) await call('POST', 'stock_locations/1/stock_movements', { stock_movement: { stock_item_id: item.id, quantity: 100 } })
  const [anna, ben] = [signUp('anna'), signUp('ben')]
  const me = account(anna.key)

  const first = await order(anna, sku)
  const cancelled = await order(anna, sku)
  const last = await order(anna, sku)
  const cart = await order(anna, sku, 'cart')
  const other = await order(ben, sku)
  await cancel(cancelled)

  const mine = await ask(me, 'GET', 'orders/mine')
  const list = mine.body.orders.map((o: any) => ({ number: o.number, state: o.state, items: o.line_items?.length, payments: o.payments?.length, shipments: o.shipments?.length }))
  const names: Record<string, string> = { [first]: 'first', [cancelled]: 'cancelled', [last]: 'last', [cart]: 'unfinished', [other]: 'of someone else' }
  const placed = list.filter((o: any) => o.number !== cart)
  check('SC-132 outcome', `${sku}, three placed orders, one of them cancelled, and an unfinished one`,
    mine.status === 200 && list.length === 4 && placed.map((o: any) => o.number).join() === [last, cancelled, first].join()
      && list.every((o: any) => o.items === 1) && placed.every((o: any) => o.payments === 1 && o.shipments === 1) && placed[1].state === 'canceled',
    list.map(({ number, ...o }: any) => ({ order: names[number], ...o })), true)

  const own = await ask(me, 'GET', `orders/${last}`)
  const foreign = await ask(me, 'GET', `orders/${other}`)
  const guessed = await ask({ ...me, ...secret('guessed') }, 'GET', `orders/${other}`)
  check('SC-132 V1', `${sku}, the order of another customer`, own.status === 200 && foreign.status === 401 && guessed.status === 401 && !foreign.body.number,
    { own: own.status, foreign: foreign.status, with_a_guessed_key: guessed.status, said: foreign.body })

  const guest = await buy({ [sku]: 1 })
  const { token } = await call('GET', `orders/${guest}`)
  const seen = await ask(secret(token), 'GET', `orders/${guest}`)
  const without = await ask({}, 'GET', `orders/${guest}`)
  const another = await ask(secret(token), 'GET', `orders/${other}`)
  check('SC-132 V2', `${sku}, a guest with the secret key`, seen.status === 200 && seen.body.number === guest && without.status === 401 && another.status === 401,
    { with_key: seen.status, without_key: without.status, another_order_with_this_key: another.status })

  const before = await call('GET', `orders/${last}`)
  const line = before.line_items[0].id
  const changed = await ask(me, 'PUT', `orders/${last}`, { order: { line_items: [{ id: line, quantity: 5 }] } })
  const changedLine = await ask(me, 'PUT', `orders/${last}/line_items/${line}`, { line_item: { quantity: 5 } })
  const stopped = await ask(me, 'PUT', `orders/${last}/cancel`)
  const after = await call('GET', `orders/${last}`)
  const essence = (o: any) => JSON.stringify([o.state, o.total, o.line_items.map((l: any) => [l.id, l.quantity]), o.shipment_state])
  check('SC-132 V3', `${sku}, a customer changes and cancels a placed order`, [changed, changedLine, stopped].every((a) => a.status === 401) && essence(after) === essence(before),
    { change: changed.status, change_the_item: changedLine.status, cancel: stopped.status, state: after.state, quantity: after.line_items[0].quantity })

  // The later order is sent first, so "newest" can be told apart: by the order, or by when the parcel left.
  await ship(last)
  await ship(first)
  await ship(other)
  const parcels = await ask(me, 'GET', 'shipments/mine')
  const its = parcels.body.shipments.map((s: any) => ({ order: names[s.order_id ?? s.order?.number], state: s.state, shipped: s.shipped_at }))
  check('SC-132 V4', `${sku}, the parcel of the later order was sent first`, parcels.status === 200 && its.length === 3 && its.map((s: any) => s.order).slice(0, 2).join() === 'first,last' && !its.some((s: any) => s.order === 'of someone else'), its)

  const nobody = await ask({}, 'GET', 'orders/mine')
  const guestList = await ask(secret(token), 'GET', 'orders/mine')
  const wrong = await ask(account('unknown'), 'GET', 'orders/mine')
  check('SC-132 V6', `${sku}, the list without an account`, [nobody, guestList, wrong].every((a) => a.status === 401 && !a.body.orders), { no_key: nobody.status, key_of_a_guest_order: guestList.status, unknown_key: wrong.status })
}
finish()
