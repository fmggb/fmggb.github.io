alter table recurring
  add column variable boolean not null default false,
  drop constraint recurring_amount_check,
  add constraint recurring_amount_check check (amount > 0 or (variable and amount = 0));
