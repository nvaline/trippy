-- Quantities and measurements on shopping items.
--
-- "chicken breasts" does not tell the person holding the Shop screen in a
-- store whether to buy one pack or three pounds. Both columns are optional:
-- most items are just a name, and the feature must not tax the common add.

alter table public.shopping_items
  add column quantity numeric(8,2),
  add column unit text;

-- numeric, not float: Postgres numeric is exact decimal, so "2.5 lb" round
-- trips. Not the cents-integer pattern expenses use, because nothing here is
-- ever summed into a balance — the precision argument that shaped `cents`
-- does not apply, and a quantity the user reads back as 2.5 rather than 250
-- is worth more than symmetry with a different problem.

-- Constraints are NAMED: db:check-sync cannot see an anonymous one, so an
-- unnamed check is a rule that exists in the database and in no file.
alter table public.shopping_items
  add constraint shopping_items_quantity_positive
    check (quantity is null or (quantity > 0 and quantity <= 9999)),
  -- The vocabulary lives here, in the only place that can enforce it. The
  -- client's db-enums.ts narrows what it will RENDER; that is presentation,
  -- and presentation is never enforcement (F-152's lesson, one layer down).
  add constraint shopping_items_unit_known
    check (
      unit is null
      or unit in (
        'lb', 'oz', 'kg', 'g',
        'gal', 'qt', 'l', 'ml',
        'pack', 'box', 'bag', 'can', 'bottle', 'bunch', 'dozen'
      )
    ),
  -- One-way dependency. A bare number is meaningful ("12 eggs"); a bare unit
  -- is not ("lb of chicken"), so this cannot be expressed as NOT NULL on
  -- either column. It is also why the client must clear both together.
  add constraint shopping_items_unit_needs_quantity
    check (unit is null or quantity is not null);

-- THE line that makes the feature work at all. `revoke update … / grant
-- update (name, assigned_to)` is what keeps checked_at/checked_by out of
-- client reach (the F-186/F-059 pattern). A column added afterwards inherits
-- the blanket revoke and NO grant, so without this every quantity edit fails
-- with a permission error that reads like an RLS bug. The probe suite asserts
-- both halves: that these two became writable, and that nothing else did.
grant update (quantity, unit) on table public.shopping_items to authenticated;

-- notify_shopping_assignment is deliberately untouched. Putting "2 lb" into
-- the notification body would mean a second quantity formatter written in
-- PL/pgSQL, and two formatters drift apart. The notification names the item;
-- the app shows the quantity.
