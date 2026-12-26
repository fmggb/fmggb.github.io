alter table charges
  drop constraint charges_bonus_check,
  drop constraint charges_check,
  add constraint charges_value_check check (amount + bonus > 0 or (amount = 0 and bonus <> 0));
