# Factory to profit

**A customer paid $119.00 for a laundry basket. What did the company really earn?**

This system can answer that for every order, to the cent. It reads the papers that factories, freight companies and customs send, stops the bills that are wrong, asks a person when it should, pays, keeps the books, and corrects the profit of old orders when a bill arrives weeks late.

[**Try it in your browser**](https://santiagov0620.github.io/factory-to-profit/) · [Design notes](DESIGN.md)

![A bar that splits what the customer paid into factory, freight, duty, fees and profit, with the invoice behind it](docs/cover.png)

Quillmoor Home, the company in this project, is invented. So are its factories, people and bills. The engine is real: the page runs it with a real Postgres inside your browser.

## Three things to try

* **Follow a dollar.** Pick an order, click a part of the price and see the exact line of the exact paper it came from.
* **Change the invoice.** Raise a price, bill lamps you never sent, or put in another bank account. The whole engine runs again.
* **Pull the plug.** Kill the program in the middle of a month, as often as you like. The books must end the same, to the cent.

## The exam

I built it looking at one invented quarter. Then I froze the code (commit @FREEZE@) and gave it another quarter that nobody had seen: @ORDERS@ orders, @PAPERS@ papers and @MISTAKES@ mistakes hidden in them. The model answered it once.

| | Result |
|---|---|
| Wrong bills stopped before anyone paid | **@CAUGHT@ of @MISTAKES@** |
| Good bills stopped by mistake | **@FALSE@ of @GOOD@** |
| Times the AI suggested the right action | **@RIGHT@ of @SUGG@** |
| Orders whose profit matches a second, separate calculation to the cent | **@EXACT@ of @ORDERS@** |

The bills asked for @BILLED@ and the company owed @OWED@.

**The same model alone.** I also gave the model everything in a single prompt, the bill, the order, the count, the quote and the emails, and asked how much to pay. It got **@ALONE@ of @APAPERS@** amounts right@ALONEOFF@. @VERDICT@

@SCANS@

What this does not show: the papers are invented and I planted the mistakes myself. Model: `@MODEL@`, answers saved on @DATE@ in [`exam/answers`](exam/answers), so you can replay the exam without a key.

The first time I froze the code, the exam quarter stopped the program before the first question to the model: one delivery had none of the goods we ordered. I did not open that quarter. I invented others until the same thing happened, fixed that and two smaller things they showed, and froze the code again.

## How it works

```mermaid
flowchart LR
  P[Invoice, freight bill, customs entry] --> R(AI reads the page)
  R --> E{Is each number on the line it names?}
  E --> C{Order, count, quote, agreed price}
  C -->|fine| B[Books and payment]
  C -->|something is wrong| I(AI looks at emails and records, and suggests)
  I --> H[A person decides]
  H --> B
  B --> O[Real profit of each order]
```

* **The AI reads and suggests. It never says how much to pay.** Code computes every amount, and a suggestion to pay more needs a written yes from our own side.
* **It asks once.** When a factory uses its own name for a product, a person confirms it the first time and the system remembers.
* **It survives being killed.** Every step is saved together with what it changed. Calls to other systems are written down first, so nothing is paid or booked twice.
* **It works with the old system.** The invented company has an ERP without an API, with prices as text and names cut at 30 letters, and people keep typing in it. The two-way sync copes with that. Changing the ERP means writing six functions.
* **Late bills correct the right orders.** Every unit has a number, so a freight bill that arrives three weeks later changes the profit of the orders that sold those units and no others.

The decisions behind this, and their price, are in [DESIGN.md](DESIGN.md).

## How I know it works

* A second calculation, written apart and sharing no code with the engine, must agree on every order. One cent of difference fails the test.
* `npm run quarters` invents quarter after quarter and checks each one the same way. @QUARTERS@
* `npm run crash` kills the program at each of the @PLACES@ places where it can die in a small world, one run per place, and checks the final books every time.
* Other tests play a month with calls that fail or do the work and never answer, news that arrives twice, parcels reported before their order, and a different ERP.

## Run it

You need Node 22.18 or newer. No database to install and no key.

```bash
npm install
npm test               # about a minute
npm run exam           # replays the exam with the saved answers
npm run build          # builds the page into docs/
```

To ask the model again: `node exam/run.ts dev --live` with `ANTHROPIC_API_KEY` set, or `VIA=claude-code` if you are signed in to Claude Code.

| Where | What |
|---|---|
| `src/engine.ts` | The workflow engine: steps, waits, retries, crashes |
| `src/flows.ts` | The work: papers, deliveries, orders, returns, bank, sync |
| `src/check.ts` | What code checks on every paper |
| `src/stock.ts`, `src/books.ts` | Units, their cost, and the double-entry books |
| `src/ai/` | The two jobs of the AI and the guard around them |
| `src/world/` | The invented company and its papers |
| `exam/` | The second calculation, the exam and its answers |

Built by Santiago Vargas with Claude Code. MIT license.
