// Runs what Loom says about planning the shipments of an order (SC-98). It needs a second warehouse and a dearer way to deliver for a while, and takes both away again.
import { check, finish } from '../openlmis/api.ts'
import { BASE, call, staff } from './api.ts'

type Answer = { status: number; body: any }
const key = `shopper-${Date.now()}`
staff(`Spree.user_class.create!(email: '${key}@example.com', password: 'secret-123').update_columns(spree_api_key: '${key}')`)
/** What a customer does. An order that staff create plans its shipments at once, so they would not do. */
async function customer(method: string, path: string, body?: object): Promise<Answer> {
  const response = await fetch(`${BASE}/api/${path}`, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  return { status: response.status, body: await response.json().catch(() => null) }
}
const shopper = (number: string, method: string, step = '', body?: object) => customer(method, `checkouts/${number}${step}`, body)
const country_id = (await call('GET', 'countries?q[iso_eq]=US')).countries[0].id
const state_id = (await call('GET', `states?country_id=${country_id}`)).states[0].id
const address = { name: 'A Person', address1: '1 Street', city: 'Town', zipcode: '12345', phone: '5550100', country_id, state_id }
const variant = async (sku: string) => (await call('GET', `variants?q[sku_eq]=${sku}`)).variants[0].id

async function cart(pieces: Record<string, number>): Promise<string> {
  const line_items = await Promise.all(Object.entries(pieces).map(async ([sku, quantity]) => ({ variant_id: await variant(sku), quantity })))
  const { number } = (await customer('POST', 'orders', { order: { line_items } })).body
  await shopper(number, 'PUT', '/next')
  return number
}
/** Gives the address, which leads to the delivery step. */
const toDelivery = (number: string) => shopper(number, 'PUT', '', { order: { bill_address_attributes: address, ship_address_attributes: address } })

type Shipment = { number: string; from: string; pieces: Record<string, number>; way: string }
async function look(number: string): Promise<{ state: string; shipments: Shipment[] }> {
  const o = await call('GET', `orders/${number}`)
  return { state: o.state, shipments: o.shipments.map((s: any) => ({
    number: s.number, from: s.stock_location_name, way: s.shipping_rates.find((r: any) => r.selected)?.name,
    pieces: Object.fromEntries(s.manifest.flatMap((m: any) => Object.entries(m.states).map(([state, n]) => [`${o.line_items.find((l: any) => l.variant_id === m.variant_id).variant.sku} ${state}`, n]))),
  })) }
}
const plan = (s: Shipment[]) => s.map(({ from, pieces }) => ({ from, pieces }))
const said = (a: Answer) => JSON.stringify(a.body?.errors ?? a.body?.error ?? '').slice(0, 200)

const MAIN = 'Shop warehouse', SECOND = 'Second warehouse'
/** What is there, and whether more may be sold than that. */
const has = (sku: string, place: string, count: number, more = false) =>
  staff(`i = Spree::StockItem.joins(:variant, :stock_location).find_by!(spree_variants: { sku: '${sku}' }, spree_stock_locations: { name: '${place}' }); i.update_columns(count_on_hand: ${count}, backorderable: ${more}); i.variant.touch`)
const stock = (sku: string) => staff(`puts Spree::StockItem.joins(:variant).where(spree_variants: { sku: '${sku}' }).order(:id).pluck(:count_on_hand).join(',')`).split('\n').at(-1)!

const before = staff(`puts Spree::StockItem.joins(:stock_location).where(spree_stock_locations: { name: '${MAIN}' }).pluck(:id, :count_on_hand, :backorderable).to_json`).split('\n').at(-1)!
staff(`l = Spree::StockLocation.find_or_create_by!(name: '${SECOND}') { |x| x.propagate_all_variants = false; x.country_id = ${country_id}; x.state_id = ${state_id} }
  l.update!(active: true)
  Spree::Variant.where(sku: %w[BOX-1 SYR-5 BAG-1]).each { |v| Spree::StockItem.find_or_create_by!(variant: v, stock_location: l) }
  usual = Spree::ShippingMethod.find_by!(name: 'Parcel')
  dearer = Spree::ShippingMethod.find_by(name: 'Express') || usual.dup.tap { |m| m.name = 'Express'; m.shipping_categories = usual.shipping_categories; m.zones = usual.zones; m.calculator = Spree::Calculator::Shipping::FlatRate.new(preferred_amount: 90, preferred_currency: 'USD'); m.save! }
  dearer.update!(available_to_users: true)`)

try {
  for (const [sku, other] of [['BOX-1', 'BAG-1'], ['SYR-5', 'BOX-1'], ['BAG-1', 'SYR-5']] as const) {
    const reset = () => { has(sku, MAIN, 10); has(sku, SECOND, 0); has(other, MAIN, 0); has(other, SECOND, 10) }
    reset()
    const stocks = () => `${stock(sku)};${stock(other)}`
    const had = stocks()
    const two = await cart({ [sku]: 1, [other]: 1 })
    await toDelivery(two)
    const its = await look(two)
    const from = Object.fromEntries(its.shipments.map((s) => [s.from, Object.keys(s.pieces).join()]))
    check('SC-98 outcome', `${sku} and ${other} in different warehouses`, its.state === 'delivery' && its.shipments.length === 2 && from[MAIN] === `${sku} on_hand` && from[SECOND] === `${other} on_hand` && stocks() === had, { state: its.state, shipments: plan(its.shipments), stock_before: had, stock_after: stocks() })

    // Reached again, with a dearer way chosen.
    const [first] = (await call('GET', `orders/${two}`)).shipments
    const dear = first.shipping_rates.find((r: any) => r.name === 'Express')
    await shopper(two, 'PUT', '', { order: { shipments_attributes: [{ id: first.id, selected_shipping_rate_id: dear.id }] } })
    const chosen = await look(two)
    staff(`Spree::Order.find_by!(number: '${two}').update_columns(state: 'address')`)
    await toDelivery(two)
    const again = await look(two)
    const same = again.shipments.filter((s) => its.shipments.some((x) => x.number === s.number))
    check('SC-98 V6', `${sku}, the delivery step is reached again`, chosen.shipments.some((s) => s.way === 'Express') && again.state === 'delivery' && again.shipments.length === 2 && same.length === 0 && again.shipments.every((s) => s.way === 'Parcel'),
      { chosen: chosen.shipments.map((s) => s.way), then: again.shipments.map((s) => s.way), kept_shipments: same.length })

    // A change at the payment step.
    await shopper(two, 'PUT', '/next')
    const paying = (await look(two)).state
    await customer('POST', `orders/${two}/line_items`, { line_item: { variant_id: await variant(sku), quantity: 1 } })
    const changed = await look(two)
    check('SC-98 V12', `${sku}, one more at the payment step`, paying === 'payment' && changed.shipments.length === 0 && ['cart', 'address'].includes(changed.state), { before: paying, after: changed.state, shipments: changed.shipments.length })

    has(sku, MAIN, 1, true)
    const more = await cart({ [sku]: 3 })
    await toDelivery(more)
    const waits = await look(more)
    check('SC-98 V1', `three of ${sku}, one on hand, more may be sold`, waits.state === 'delivery' && JSON.stringify(waits.shipments.map((s) => s.pieces).sort((a, b) => Object.values(a)[0]! - Object.values(b)[0]!)) === JSON.stringify([{ [`${sku} on_hand`]: 1 }, { [`${sku} backordered`]: 2 }]), { state: waits.state, shipments: plan(waits.shipments) })

    has(sku, MAIN, 1)
    const less = await cart({ [sku]: 3 })
    const refused = await toDelivery(less)
    const stays = await look(less)
    check('SC-98 V2', `three of ${sku}, one on hand, no more may be sold`, refused.status === 422 && stays.state === 'address' && !stays.shipments.length, { answer: refused.status, said: said(refused), state: stays.state })

    has(sku, MAIN, -2); has(sku, SECOND, 3)
    const three = await cart({ [sku]: 3 })
    await toDelivery(three)
    const fromOther = await look(three)
    check('SC-98 V10', `${sku}, minus two in one warehouse and three in the other`, fromOther.state === 'delivery' && JSON.stringify(plan(fromOther.shipments)) === JSON.stringify([{ from: SECOND, pieces: { [`${sku} on_hand`]: 3 } }]), { state: fromOther.state, shipments: plan(fromOther.shipments) })

    has(sku, MAIN, 1); has(sku, SECOND, 0)
    const [a, b] = [await cart({ [sku]: 1 }), await cart({ [sku]: 1 })]
    for (const n of [a, b]) await toDelivery(n)
    const plans = [await look(a), await look(b)].map((o) => o.shipments.map((s) => s.pieces))
    const buy = async (n: string) => {
      const { body } = await shopper(n, 'PUT', '/next')
      await shopper(n, 'PUT', '', { order: { payments_attributes: [{ payment_method_id: body.payment_methods.find((m: any) => m.name === 'Invoice').id }] } })
      return shopper(n, 'PUT', '/complete')
    }
    const [won, lost] = [await buy(a), await buy(b)]
    const placed = await Promise.all([a, b].map(async (n) => (await call('GET', `orders/${n}`)).completed_at !== null))
    check('SC-98 V11', `the last ${sku}, two shoppers`, JSON.stringify(plans) === JSON.stringify([[{ [`${sku} on_hand`]: 1 }], [{ [`${sku} on_hand`]: 1 }]]) && placed.join() === 'true,false', { plans, answers: [won.status, lost.status], said: said(lost), placed })

    has(sku, MAIN, 5); has(other, MAIN, 5)
    const gone = await cart({ [sku]: 1 })
    await toDelivery(gone)
    const planned = (await look(gone)).shipments.length
    has(sku, MAIN, 0)
    staff(`Spree::Order.find_by!(number: '${gone}').update_columns(state: 'address')`)
    const failed = await toDelivery(gone)
    const empty = await look(gone)
    const line = (await call('GET', `orders/${gone}`)).line_items[0].id
    await customer('DELETE', `orders/${gone}/line_items/${line}`)
    await customer('POST', `orders/${gone}/line_items`, { line_item: { variant_id: await variant(other), quantity: 1 } })
    if ((await look(gone)).state === 'cart') await shopper(gone, 'PUT', '/next')
    await toDelivery(gone)
    const repaired = await look(gone)
    check('SC-98 V13', `${sku} is gone when the step is reached again`, planned === 1 && failed.status === 422 && empty.shipments.length === 0 && repaired.state === 'delivery' && repaired.shipments.length === 1, { planned, answer: failed.status, said: said(failed), left: empty.shipments.length, with_another_item: { state: repaired.state, shipments: plan(repaired.shipments) } })
  }
} finally {
  staff(`Spree::StockLocation.find_by!(name: '${SECOND}').update!(active: false)
    Spree::ShippingMethod.find_by!(name: 'Express').update!(available_to_users: false)
    JSON.parse('${before}').each { |id, count, more| Spree::StockItem.find(id).update_columns(count_on_hand: count, backorderable: more) }`)
}
finish()
