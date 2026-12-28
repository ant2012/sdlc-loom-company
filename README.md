# The company of the SDLC Loom prototype

An invented company whose work runs across three independent systems. [Loom](https://github.com/ant2012/sdlc-loom-prototype) describes what they do, and is used to agree on what changes. This repository holds everything that the company runs or builds itself, and that is not Loom:

| Folder | What is in it |
| --- | --- |
| [connect](connect/README.md) | The connectors between the systems, with Kafka between them |
| `openlmis`, `axelor`, `solidus` | How each system is started in Docker, the checks of what Loom says about it, and how to [compare two versions](#compare-two-versions) of it |
| `mail` | A mail server that keeps every message, and sends nothing |

What this showed about Loom is told [there](https://github.com/ant2012/sdlc-loom-prototype/blob/main/docs/results.md).

**The company is invented**, and so are its people, teams, and products. They are marked "(fictional)". So are all approvals. The systems are real open-source software, and what Loom says about them is taken from their code.

## What it sells

| Domain | Product | Where it comes from | Sold to |
| --- | --- | --- | --- |
| Injection supplies | Safety box, for used syringes and needles | Own factory | Clinics and online |
| Injection supplies | Syringe 5 ml | Own factory | Clinics and online |
| Cold chain | Cool bag, for vaccines | Bought from a supplier | Online |

## How it works

| Process | Parts | System | Scenarios |
| --- | --- | --- | --- |
| Supply clinics | | [OpenLMIS](https://github.com/OpenLMIS), release 3.18.0 | 16 |
| Sell online | Shop with a cart, check out, take payments | [Solidus](https://github.com/solidusio/solidus) 3.2.0 | 14 |
| Deliver online orders | Pack, ship, keep the stock of the shop | Solidus | 7 |
| Look after online orders | Refund payments | Solidus | 8 |
| Make products | | [Axelor Open Suite](https://github.com/axelor/axelor-open-suite) 9.0.27, only production | 8 |
| Make what customers ordered | | [Our connectors](connect/README.md), with Kafka between them | 8 |

A few scenarios of the shop belong to two processes, so the numbers add up to more than the 57 in Loom.

**The online shop is kept simple**, and Loom describes only what the company uses of it:

- One shop, one warehouse, one currency. Three products need no categories, and their pages are not described.
- **Safety boxes and syringes can be ordered without stock**, because the factory makes them. Cool bags cannot.
- No discounts, coupons, or store credit.
- **No returns.** Nobody else may use supplies that were sent back. For faulty goods, staff refund the money.
- Customers pay by card or check.

A small connector of our own stands beside each system. OpenLMIS and Axelor stay unchanged. The shop has one [addition of our own](solidus/ready.rb), which shows customers [when their order will be ready](connect/README.md#when-an-order-will-be-ready).

```mermaid
flowchart LR
  shop["Solidus<br/>online shop"]
  clinics["OpenLMIS<br/>supply of clinics"]
  making["Axelor<br/>production"]
  shop -- "Order placed, changed, or cancelled" --> making
  clinics -- "Request approved or closed" --> making
  making -- "Goods finished or taken back" --> shop
  making -- "Planned days" --> shop
  making -- "Goods finished or taken back" --> clinics
```

## Why these systems

- **OpenLMIS** is made of services that call each other, and is used by real health programs. One process crosses several services, so it shows what Loom does with that.
- **Axelor** has production orders, stock, and an interface that other programs can use. [qcadoo MES](https://github.com/qcadoo/mes) was the first idea, but Axelor is worked on more actively. [ERPNext](https://github.com/frappe/erpnext) is not in Java.
- **Kafka** lets the systems stay independent: the sender does not know who listens, and a system that is down stops nobody else.

## What is described

| | Supply of clinics | Making products | Connection | Online shop |
| --- | --- | --- | --- | --- |
| Source | Code of requisition 8.3.9, fulfillment 9.0.6, stockmanagement 5.1.11, and referencedata 15.2.7 | Code of Axelor 9.0.27 | Two proposals | Code of Solidus 3.2.0 |
| Scenarios | 16 | 8 | 8 | 25 |
| Outcomes and variations | 150 | 48 | 45 | 190 |
| Marked "looks wrong" | 25 | 6 | 0 | 44 |
| Tried on the running system | 18 marks, and what they are compared with | All 6 marks, and what they are compared with | Everything | Some, before this company was invented |

Many of the marks sit where one service hands over to another:

- The clinic is told that its request became an order before the order exists. If making it fails, the message is already out.
- If a depot's answer about stock gets lost, trying again changes the stock a second time.
- For a depot with a warehouse system of its own, everything ordered counts as shipped at once. The file that says what was really shipped is then refused.

This shaped the connection. "Request approved" is sent only once the approval is final, and every message is safe to receive twice.

## Rules for a fair test

The [rules of the prototype](https://github.com/ant2012/sdlc-loom-prototype#rules-for-a-fair-test) apply. The tests and changelogs of OpenLMIS were removed before reading.

One thing weakens the test: while choosing the system, the agent saw the titles of about 25 later changes to requests. They cannot count as a blind test of what it finds.

## Run the systems

All of them run in Docker, with their demo data or a few invented products, and answer only on this computer. Start only what you need. All of them together take about 7 GB, so give Docker 11 GB: they need more while they start.

| System | Start, in this folder | Address | Remove, with its data |
| --- | --- | --- | --- |
| OpenLMIS | `openlmis/start.sh` | http://127.0.0.1:8088 | `openlmis/start.sh stop` |
| Axelor | `docker compose -f axelor/docker-compose.yml up -d --build` | http://127.0.0.1:8089 | `docker compose -f axelor/docker-compose.yml down -v` |
| Solidus | `docker compose -f solidus/docker-compose.yml up -d --build --wait` | http://127.0.0.1:8090 | `docker compose -f solidus/docker-compose.yml down -v` |
| Mail server, keeps every message | `docker compose -f mail/docker-compose.yml up -d --wait` | http://127.0.0.1:8025 | `docker compose -f mail/docker-compose.yml down -v` |
| Kafka | `docker compose -f connect/docker-compose.yml up -d --wait` | 127.0.0.1:9092 | `docker compose -f connect/docker-compose.yml down -v` |

- Axelor takes 3 GB for itself. If Docker has less than 11 GB, start it next to OpenLMIS with `AXELOR_MEMORY=1400m`. The first start needs the most, because it adds the demo data. If Axelor stops afterwards, start it again: the data is there already.
- OpenLMIS and Axelor are published for Intel processors only. So the first start builds images from their files for the processor of this computer. On an Apple computer, OpenLMIS then starts in about a minute and a half, and Axelor with its demo data in two minutes. Before, that took three and almost seven. The database, the gateway and other small parts of OpenLMIS still run as Intel programs.

## Planned dates that can be kept

Axelor plans each order as if it were the only one, also at night and at the weekend. For PP-491, which shows the planned day to customers, that is not good enough. `node axelor/planning.ts` changes the settings the way its screens do:

- A machine makes one order after the other, and only in working hours.
- A place where people work, such as the packing table, counts as a machine too. Otherwise, Axelor plans neither hours nor waiting for it.
- The steps of people take the time that is entered. For syringes, they took none.

PP-491 is agreed, so run it for each new Axelor of the company. All other checks of Axelor come out the same with it.

## Compare two versions

Before the company takes a new version of a system, it wants to know which statements come out differently. A [program of Loom](https://github.com/ant2012/sdlc-loom-prototype/blob/main/loom/plugin/compare/README.md) runs the checks on both versions. In this folder, with Loom next to it:

```sh
node ../sdlc-loom-prototype/loom/plugin/compare/main.ts openlmis 3.19.2
```

| System | Folder | Its versions |
| --- | --- | --- |
| OpenLMIS | [openlmis](openlmis/project.json) | [Releases](https://github.com/OpenLMIS/openlmis-ref-distro/tags) of all services together |
| Axelor | [axelor](axelor/project.json) | [Releases](https://hub.docker.com/r/axelor/aos-ce/tags) |
| Solidus | [solidus/compare](solidus/compare/project.json) | Any commit of its [code](https://github.com/solidusio/solidus) |

- For OpenLMIS and Axelor, it starts the old version twice and the new one once, each with new data. Stop your own first, because they use the same addresses.
- `VERSION=3.19.2 openlmis/start.sh` starts another version to look at it yourself. Give the same `VERSION` to stop it.
- The connectors do not run in this comparison. The checks in `connect` try them.

Tried on 28 December 2026:

| Versions | Result |
| --- | --- |
| Axelor 9.0.22 and 9.0.27 | All 42 statements are the same |
| OpenLMIS 3.18.0 and 3.19.2 | Of 84 statements, 83 are the same and 1 came out differently. 4 cases are much slower |

**OpenLMIS 3.19.2 has two changes that people would notice:**

- A shipment with zero of everything is now accepted, and the order counts as shipped (SC-386 V5). Before, it was refused.
- Long requests are much slower. Loom has no statement about this, but the comparison lists the four cases that use such a request (SC-374 V6 and SC-377 V6). A request for Essential Meds has 1,003 products in the demo data of both versions:

| Step, on the same computer | 3.18.0 | 3.19.2 |
| --- | --- | --- |
| Start the request | 5 to 10 seconds | 50 to 60 seconds |
| Save it | 3 seconds | 194 seconds |
| Submit it | 1 second | 190 seconds |
| Authorize it | 1 second | 189 seconds |

The time goes into writing the history of the request. The library for that, JaVers, went from 3.11.6 to 5.13.2, which is the likely cause. Requests with 13 products take less than two seconds a step in both versions.

Two more statements can look different from run to run, and are still as described. For SC-374 V13, either of two batches is counted. For SC-388 V11, one of two people who confirm at the same moment gets an error, and its text changes.

The checks take about 20 minutes longer on 3.19.2, so `openlmis/project.json` gives each of them 40 minutes.

## Check what Loom says

The programs need Node 24.6 or later. Run `npm ci` first.

| Command | Checks | Needs |
| --- | --- | --- |
| `node openlmis/checks.ts` | Marks in the supply of clinics | OpenLMIS, freshly started |
| `node openlmis/checks-requests.ts` | Approving requests, and making orders of them | OpenLMIS |
| `node openlmis/checks-starting.ts` | Starting a request, and what its form takes from the request and the deliveries before | OpenLMIS |
| `node openlmis/checks-shipping.ts` | Shipping an order from the depot | OpenLMIS |
| `node openlmis/checks-receiving.ts` | A clinic confirms what arrived | OpenLMIS |
| `node openlmis/checks-empty.ts` | Email when the depot has none left | OpenLMIS |
| `node axelor/checks.ts` | Making products | Axelor, mail server |
| `node axelor/checks-planning.ts` | Planned dates that can be kept (PP-491) | Axelor |
| `node solidus/checks.ts` | Placing an online order | Solidus |
| `node solidus/checks-orders.ts` | Customers who look at their orders | Solidus |
| `node solidus/checks-delivery.ts` | How the items of an order are planned into shipments | Solidus |
| `node connect/checks-shop.ts` | Connection of the online shop | Solidus, Axelor, Kafka |
| `node connect/checks-ready.ts` | When an order will be ready (PP-491), for safety boxes and syringes | Solidus, Axelor, Kafka, mail server |
| `node connect/checks-clinics.ts` | Connection of the clinics | OpenLMIS, Axelor, Kafka |
| `node connect/checks-cases.ts` | Rare cases of the connection, for safety boxes and syringes | Solidus, OpenLMIS, Axelor, Kafka |
| `node connect/checks-back.ts` | Goods that are taken back, for safety boxes and syringes | Solidus, OpenLMIS, Axelor, Kafka |
| `node connect/checks-batches.ts` | Goods with batch numbers, for safety boxes and syringes | Solidus, OpenLMIS, Axelor, Kafka |
| `node connect/checks-stock.ts` | Message that cool bags are running low | Solidus, mail server |
| `node connect/checks-less.ts` | Messages to clinics that get less than they asked for | OpenLMIS, freshly started, and mail server |
| `node connect/checks-beside.ts making` | Making products is the same beside the connection | Axelor, Solidus, Kafka, mail server |
| `node connect/checks-beside.ts shopping` | Placing an order is the same beside the connection | Solidus, Axelor, Kafka |
| `node connect/checks-beside.ts supplying` | Requests and orders are the same beside the connection | OpenLMIS, Kafka |
| `npm test` | The connectors alone | Nothing |

Each prints what it saw, and fails if a case is not as described. `checks-beside.ts` runs the other checks twice, with the connectors stopped and running, and compares what they saw. For syringes, set `CHECK_PRODUCT=EQPT-0002` for the checks of Axelor, `checks-shop.ts` and `checks-clinics.ts`. Run checks that use Axelor one after the other: together they change the same parts, and Axelor refuses one of them. Only the last one runs in CI, because the systems are too large for it.

## What was seen, and with what

The company is invented, so **its production is played**. The systems that run for it in Docker count as its production, with invented data. What the checks see there is evidence from production in Loom. Where a check causes an error on purpose, or changes data or settings by hand, it counts as seen in a testing environment, and Loom says why. `npm test` tries the connectors with made-up systems. It helps whoever changes them, and is [no evidence](https://github.com/ant2012/sdlc-loom-prototype/blob/main/docs/model.md#evidence).

The connection, the watch over the cool bags, and the days that orders show count as in use. The emails to clinics (PP-501) are built, but no clinic gets them yet.

The systems do not sell these products. Something from their demo data stands in for them, such as a server from Axelor for the safety box. So in Loom, what was tried with such a product counts as seen for safety boxes. It counts for syringes and cool bags only where the check ran for them too. The rest is still open.

The online shop was first described in full, for a prototype without this company. What the company does not use was taken out of the scenarios. The [reports](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/ingestion.md) are in the history.

What Loom holds is only in its database, not in this repository.

## Examples

So that every page of Loom has something to show, some of what it holds is made up, like the company. **Of this, only PP-480, PP-483, PP-490, PP-491, and PP-501 were built and tried**, with the corrections PP-497 and PP-499:

| To see | Look at |
| --- | --- |
| User needs: open, answered, declined, alike, and contradicting | Needs. "Keep the shelf full" contradicts "Do not make what is lying on the shelf" |
| A proposal with an objection, questions, answers, and opinions | PP-486 "Use up the stock before making more" |
| A proposal that forgot what it affects | PP-494 "A cancelled order stays cancelled" |
| A contract that changes | PP-490 "Book finished goods for clinics by batch" |
| Scenarios that another product joins | PP-493 "Supply clinics with cool bags too" |
| An agreed change that only some people have | PP-480 "Make urgent requests of clinics first", for the pilot clinics. The change is real, but nobody runs it: that the pilot clinics have it is made up |
| A proposal that corrects an agreed one | PP-497 "Show urgent requests in red instead of at the top" |
| An agreed change that was built and left too much open | PP-483 "Order cool bags before they run out". PP-499 says what was missing |
| A draft and a withdrawn proposal | PP-496 and PP-495 |
| Tickets that fit, that say something else, and that have no scenario | Pointed out |
| Someone who approves for someone else | Ines Okoye let Nora Feld and Lena Vogt do so |

To see what waits for someone, choose who you are at the bottom left. Nora Feld has the most to do.

The numbers above are from before these examples.

## History and license

This was a part of the [prototype](https://github.com/ant2012/sdlc-loom-prototype) until 28 December 2026, and the history came with it. Evidence in Loom from before that day links to the files there.

It is under the [MIT license](LICENSE). OpenLMIS, Axelor, Solidus, and all libraries keep their own licenses. None of them is copied here.

`main` changes only through pull requests that pass [CI](.github/workflows/ci.yml): types, tests, links, and diagrams.
