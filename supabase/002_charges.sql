alter table methods
  add column charge_limit bigint not null default 0 check (charge_limit >= 0),
  add column charge_bonus int not null default 0 check (charge_bonus between 0 and 100);

update methods set charge_limit = 300000, charge_bonus = 10 where name = '지역화폐';

create table charges (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households on delete cascade,
  method_id uuid not null references methods on delete cascade,
  date date not null,
  amount bigint not null check (amount >= 0),
  bonus bigint not null default 0 check (bonus >= 0),
  check (amount + bonus > 0)
);

alter table charges enable row level security;
create policy member_all on charges for all using (is_member(household_id)) with check (is_member(household_id));
grant select, insert, update, delete on charges to authenticated;

create or replace function create_household(p_name text, p_display_name text, p_categories jsonb, p_methods jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다'; end if;
  insert into households (name) values (p_name) returning id into hid;
  insert into members values (hid, auth.uid(), p_display_name);
  insert into categories (household_id, type, category, name)
    select hid, c->>'type', c->>'category', c->>'name' from jsonb_array_elements(p_categories) c;
  insert into methods (household_id, name, credit, start_day, pay_day, charge_limit, charge_bonus)
    select hid, m->>'name', (m->>'credit')::boolean, (m->>'start_day')::int, (m->>'pay_day')::int,
      coalesce((m->>'charge_limit')::bigint, 0), coalesce((m->>'charge_bonus')::int, 0)
    from jsonb_array_elements(p_methods) m;
end $$;
