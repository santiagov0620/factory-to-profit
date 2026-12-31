# Factory to profit

**A customer paid $119.00 for a laundry basket. What did the company really earn?**

This system can answer that for every order, to the cent. It reads the papers that factories, freight companies and customs send, stops the bills that are wrong, asks a person when it should, pays, keeps the books, and corrects the profit of old orders when a bill arrives late.

[**Try it in your browser**](https://santiagov0620.github.io/factory-to-profit/) · [Design notes](DESIGN.md)

![A bar that splits what the customer paid into factory, freight, duty, fees and profit, with the invoice behind it](docs/cover.png)

Quillmoor Home, the company in this project, is invented. So are its factories, people and bills. The engine is real: the page runs it with a real Postgres inside your browser.

## Three things to try

* **Follow a dollar.** Pick an order, click a part of the price and see the exact line of the exact paper it came from.
* **Change the invoice.** Raise a price, bill lamps you never sent, or put in another bank account. The whole engine runs again.
* **Pull the plug.** Kill the program in the middle of a month, as often as you like. The books must end the same, to the cent.

## The exam

I built it looking at one invented quarter. Then I froze the code (commit [`53c29bf`](https://github.com/santiagov0620/factory-to-profit/commit/53c29bf4996185cc8017d296b8a9f888ca2d0629)) and gave it another quarter that nobody had seen: 961 orders, 59 papers and 22 mistakes hidden in them. The model answered it once.

| | Clean pages | Bad scans, first version | Bad scans, new quarter, after the fix |
|---|---|---|---|
| Wrong bills stopped before anyone paid | **22 of 22** | 22 of 22 | **22 of 22** |
| Good bills stopped by mistake | **0 of 33** | 16 of 33 | **6 of 33** |
| Times the AI suggested the right action | **26 of 26** | 26 of 29 | **30 of 32** |
| Paid too much | **$0** | $0 | **$0** |
| Owed, but not paid | **$0** | $11,332 | **$2,689** |
| Orders whose profit matches a second, separate calculation to the cent | **961 of 961** | 961 of 961 | **970 of 970** |

On clean pages the bills asked for $47,304 and the company owed $41,616.

**Bad scans.** I damaged every page with a program: letters in place of digits, lost characters, stains. The first version refused every number it could not see. It paid nothing wrong and it was useless, because half of the good bills stopped. Now a damaged number counts only when what is left of it fits and the page still adds up. I froze the code again (commit [`6d0b17c`](https://github.com/santiagov0620/factory-to-profit/commit/6d0b17c1ac7ad80d46dcc7236df84c8fdd26ce95)) and ran it once on a third quarter, damaged too. Three bills there end unpaid or short, and in one of them the AI had suggested the right action: the order number was damaged, so the code found nothing to pay. A suggestion counts as right by its action, not by the money that left.

**The same model alone.** I also gave the model everything in a single prompt: the bill, the order, the count, the quote and the emails. It said the right amount for **59 of 59** clean pages and 59 of 59 in the new damaged quarter. So on the amounts this system ties with one good prompt, and on bad scans it bothers people more. The prompt does not do the rest: find those papers, wait for the delivery, pay each bill once, keep the books, correct old orders, record who decided, and go on after a crash. And if the model gets an amount wrong one day, here code and a person stand between it and the bank.

What this does not show: the papers are invented and I planted the mistakes myself. Model: `claude-opus-5-6`, answers saved on 2026-12-31 in [`exam/answers`](exam/answers), so you can replay the exam without a key.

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

* **The AI reads and suggests. It never says how much to pay.** Code computes every amount, and a suggestion to pay more must point at a message from our own side. Whether that message really says yes is for the model and the person.
* **It asks once.** When a factory uses its own name for a product, a person confirms it the first time and the system remembers.
* **It survives being killed.** Every step is saved together with what it changed. Calls to other systems are written down first, so nothing is paid or booked twice.
* **It works with the old system.** The invented company has an ERP without an API, with prices as text and names cut at 30 letters, and people keep typing in it. The two-way sync copes with that. Changing the ERP means writing six functions.
* **Late bills correct the right orders.** Every unit has a number, so a freight bill that arrives after the goods were sold changes the profit of the orders that sold those units and no others.

The decisions behind this, and their price, are in [DESIGN.md](DESIGN.md).

## How I know it works

* A second calculation, written apart and sharing no code with the engine, must agree on every order. One cent of difference fails the test.
* `npm run quarters` invents ten quarters and checks each one the same way. The version of the exam got 48 of 48 right (`node test/many-quarters.ts 100 148`).
* `npm run crash` kills the program at each of the 608 places where it can die in a small world, one run per place, and checks the final books every time.
* Other tests play a month with calls that fail or do the work and never answer, news that arrives twice, parcels reported before their order, and a different ERP.
* After the exams, a review found faults that no invented quarter had shown, such as a line printed twice on one bill. They are fixed, each with a test in `test/review.test.ts`. The saved answers get the same scores with the fixed code. The model was not asked again.

## Run it

You need Node 22.18 or newer. No database to install and no key.

```bash
npm install
npm test               # about a minute
npm run exam           # replays the exam with the saved answers
node exam/run.ts fresh  # the same for the damaged quarter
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
