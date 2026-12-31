# Design

The decisions that shaped the system, and what each one costs.

## 1. The AI never says an amount to pay

It has two jobs. The **reader** copies a page into data and names the line where it found each number. `proof()` in [`src/check.ts`](src/check.ts) refuses the reading if a number is not printed on that line, asks once more with the list of problems, and then gives the page to a person. The **investigator** gets the bill, what the checks found and five read-only tools. It answers with one of four actions and the ids of the messages that support it.

Code computes every amount. A suggestion to pay more than we agreed is lowered by `guard()` in [`src/ai/ai.ts`](src/ai/ai.ts) unless it points at a message, about that same order, written by our own side. That catches a supplier who claims an agreement. It does not catch a yes that was taken back later: the model has to read that, and a person still decides.

The practice quarter also showed that the system asked about the same strange product name on every bill of one factory. Now the investigator may say which product it is. If the person approves, code saves the name for that supplier and the next bill passes without a question. A name only counts for a line nobody could place, and for a product on that order that no other line bills.

**Damaged pages.** The first version refused any number it could not see on the page. On bad scans that was safe and useless: it sent back or stopped half of the good bills. Now a damaged number is accepted when what is left of it fits and the page still adds up ([`src/blur.ts`](src/blur.ts)). `4##.00` can be 410.00 only if the lines then match the printed total. A letter that looks like a digit is read as that digit, a name may miss a letter, and a digit may never differ.

## 2. A step and its effect are saved together

[`src/engine.ts`](src/engine.ts) is a small durable workflow engine on Postgres. A workflow is an ordinary function made of named steps. Each step commits its changes and its journal line in one transaction. After a crash the function runs again from the top and finished steps return what they saved.

Another system cannot join our transaction, so those calls are written down before they are made:

| The other system | How we avoid doing it twice |
|---|---|
| Bank, accounting app | The same key is sent again, and they ignore the repeat |
| Old ERP, no keys and no API | We ask it first whether the row is there, and the insert checks again |
| Store and ERP prices | No journal. Every write says which value it expects to replace, so repeating it is harmless |

Each run has a number that goes up when a worker takes it. A slow worker that wakes up later has an old number and cannot save anything.

**Why not Temporal or a queue?** In a real company I would look there first. Here the engine is part of what I wanted to show, it is about 130 lines, and it has to run inside a browser.

## 3. Every unit has a number

Freight and duty bills arrive after part of the delivery is sold. Average cost would spread the correction over orders that had nothing to do with it. Here a lot is a range of units 0 to n, and a holding says who has units `lo..hi`: the shelf, an order or the bin. When a real bill replaces an estimate, `setCost()` in [`src/stock.ts`](src/stock.ts) moves the difference to whoever holds each unit now, in the books and in the profit of each order.

The cost of units `lo..hi` is `floor(total * hi / n) - floor(total * lo / n)`, so neighbouring ranges always add up to the total and no cent is lost.

## 4. The books refuse to be wrong

Every entry must add up to zero, checked by the database when the transaction ends. Saved lines cannot be changed or deleted. Each entry has an id made from what caused it, so the same cause cannot book twice. The log of decisions is a chain of fingerprints: change an old line and every later one stops matching.

## 5. Two systems that people edit at the same time

We keep the value both sides had the last time they agreed. If one side moved, the other follows. If both moved, a person picks. Stock belongs to us, names belong to the store, and the old ERP cuts names at 30 letters, so its short copy must never travel back.

Everything we need from an ERP is six functions in the `Erp` interface ([`src/systems.ts`](src/systems.ts)). The tests run the same story with the old one and with a modern one.

## 6. A second calculation

[`exam/oracle.ts`](exam/oracle.ts) works out the same quarter without using any of the engine's code. It gives each unit its own row and walks through time. The tests compare it with the engine order by order, and one cent of difference fails.

It was written by the same author, so it protects against bugs and not against a wrong idea of how the business works.

## What is missing for a real company

* The papers are text. The damage of a scan is imitated, but no real scan or PDF was read.
* One currency besides the dollar, one warehouse, no sales tax, no partial payments.
* The store, the ERP, the bank and the accounting app are stand-ins that fail in realistic ways. No real account was connected.
* One database and one worker. The locking is written for more, and only the case of two workers on one run is tested.
