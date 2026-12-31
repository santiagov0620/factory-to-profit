export const SCHEMA = /* sql */ `
-- What we agreed: orders to factories, shipments booked, duty rates, exchange rates.
create table products(sku text primary key, name text not null, factory text not null, hs text not null, volume int not null, price int not null, reorder_at int not null default 0);
create table suppliers(id text primary key, name text not null, currency text not null, bank text not null, terms int not null);
create table purchase_orders(id text primary key, factory text not null references suppliers, date text not null, currency text not null, shipment text not null);
create table po_lines(po text not null references purchase_orders, sku text not null references products, qty int not null, price int not null, primary key(po, sku));
create table shipments(id text primary key, factory text not null, sailed text not null, quote jsonb not null, size text not null, received_at text);
create table duty_rates(hs text primary key, bps int not null);
create table fx(day text primary key, eur int not null);
-- What each supplier calls our products, once a person said yes to it.
create table known_names(supplier text not null references suppliers, name text not null, sku text not null references products, doc text not null, primary key(supplier, name));

-- What arrives.
create table inbox(event text primary key, at text not null, type text not null);
create table documents(id text primary key, kind text not null, sender text not null, at text not null, text jsonb not null, reading jsonb, ref text, status text not null default 'new', billed int, payable int, currency text);
create table messages(id text primary key, about text not null, at text not null, sender text not null, recipient text not null, text text not null);

-- Goods. Every unit has a place in a lot, so its cost can be found and corrected later.
create table lots(id text primary key, sku text not null references products, shipment text not null, po text, units int not null check(units > 0), at text not null);
create table lot_costs(lot text not null references lots, kind text not null check(kind in ('goods','freight','duty')), total int not null, estimate boolean not null, doc text, primary key(lot, kind));
create table holdings(id bigint generated always as identity primary key, lot text not null references lots, lo int not null, hi int not null check(hi > lo),
  state text not null check(state in ('stock','sold','damaged')), order_id text);
create index on holdings(lot); create index on holdings(order_id) where order_id is not null;

-- Sales.
create table orders(id text primary key, at text not null, revenue int not null, fee int not null, shipping_cost int not null default 0, refunded int not null default 0, shipped_at text);
create table order_lines(order_id text not null references orders, sku text not null, units int not null, price int not null, primary key(order_id, sku));
create table cost_changes(order_id text not null, doc text not null, kind text not null, amount int not null, at text not null);

-- The books. An entry that does not balance cannot be saved, and nothing saved can be changed.
create table entries(id text primary key, at text not null, memo text not null, ref text not null, pushed_at text);
create table entry_lines(entry text not null references entries, account text not null, amount bigint not null check(amount <> 0));
create index on entry_lines(account); create index on entry_lines(entry);
create function balanced() returns trigger language plpgsql as $$ begin
  if (select sum(amount) from entry_lines where entry = new.entry) <> 0 then raise exception 'entry % does not balance', new.entry; end if; return null; end $$;
create constraint trigger balanced after insert on entry_lines deferrable initially deferred for each row execute function balanced();
create function frozen() returns trigger language plpgsql as $$ begin raise exception '% cannot be changed', tg_table_name; end $$;
create trigger frozen before update or delete on entry_lines for each row execute function frozen();

-- Money going out and the bank's own list.
create table payments(id text primary key, doc text not null unique references documents, payee text not null, bank text not null, currency text not null, amount int not null, usd int not null, due text not null, status text not null, bank_ref text);
create table bank_lines(id text primary key, at text not null, amount int not null, text text not null, matched text);
create table payouts(id text primary key, at text not null, amount int not null, matched boolean not null default false);

-- The desk where people decide.
create table people(name text primary key, role text not null, pay_limit int not null);
create table exceptions(id text primary key, at text not null, kind text not null, ref text not null, run text, findings jsonb not null, at_risk int not null default 0, proposal jsonb, status text not null default 'open', decision jsonb);
create table audit(n bigint generated always as identity primary key, at text not null, actor text not null, what text not null, ref text not null, detail jsonb not null, chain text not null);
create trigger frozen before update or delete on audit for each row execute function frozen();

-- The log that survives a crash.
create table runs(id text primary key, seq bigint generated always as identity, kind text not null, input jsonb not null, status text not null default 'ready' check(status in ('ready','waiting','done','stuck')),
  wake_at text, epoch int not null default 0, attempts int not null default 0, error text);
create index on runs(status, wake_at);
create table steps(run text not null references runs, name text not null, status text not null check(status in ('started','done')), result jsonb, at text not null, primary key(run, name));
create table signals(run text not null, name text not null, payload jsonb not null, primary key(run, name));

-- What each side looked like the last time they agreed.
create table sync_base(sku text not null, field text not null, value text not null, primary key(sku, field));
`
export const TABLES = ['steps', 'signals', 'runs', 'audit', 'exceptions', 'people', 'payouts', 'bank_lines', 'payments', 'entry_lines', 'entries', 'cost_changes', 'order_lines', 'orders', 'holdings', 'lot_costs', 'lots', 'messages', 'documents', 'inbox', 'fx', 'duty_rates', 'shipments', 'po_lines', 'purchase_orders', 'known_names', 'suppliers', 'products', 'sync_base']
