-- Supabase 대시보드 > SQL Editor에 전체를 붙여넣고 한 번 실행합니다.

create table households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- 지역화폐 기능 켜기·끄기 (가족 공통)
  use_wallet boolean not null default true,
  invite_code text not null unique
    default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
);

create table members (
  household_id uuid not null references households on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  display_name text not null,
  primary key (household_id, user_id),
  unique (user_id)
);

-- category = 대분류, name = 소분류
create table categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households on delete cascade,
  type text not null check (type in ('expense', 'income', 'saving')),
  category text not null,
  name text not null
);

create table methods (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households on delete cascade,
  name text not null,
  credit boolean not null default false,
  start_day int not null default 1 check (start_day between 1 and 28),
  pay_day int not null default 1 check (pay_day between 1 and 31),
  -- 충전식(지역화폐): 월 충전 한도(0이면 충전식 아님)와 적립 비율(%)
  charge_limit bigint not null default 0 check (charge_limit >= 0),
  charge_bonus int not null default 0 check (charge_bonus between 0 and 100)
);

-- 충전 기록. amount는 낸 현금, bonus는 더 받은 적립금
create table charges (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households on delete cascade,
  method_id uuid not null references methods on delete cascade,
  date date not null,
  amount bigint not null check (amount >= 0),
  bonus bigint not null default 0,
  -- amount가 0이면 잔액 수정 기록이라 bonus가 음수일 수 있다
  constraint charges_value_check check (amount + bonus > 0 or (amount = 0 and bonus <> 0))
);

create table recurring (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households on delete cascade,
  name text not null,
  type text not null check (type in ('expense', 'income', 'saving')),
  amount bigint not null,
  -- variable이면 금액이 매달 달라 직접 넣는다. 이때 amount는 0이어도 된다
  variable boolean not null default false,
  constraint recurring_amount_check check (amount > 0 or (variable and amount = 0)),
  category text not null,
  sub text not null default '',
  method_id uuid references methods on delete set null,
  tag text not null default '',
  day int not null check (day between 1 and 31),
  start_month text not null,
  pay_group text not null default '',
  last_month text,
  active boolean not null default true
);

create table transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households on delete cascade,
  date date not null,
  type text not null check (type in ('expense', 'income', 'saving', 'repay')),
  amount bigint not null check (amount > 0),
  category text not null,
  sub text not null default '',
  method_id uuid references methods on delete set null,
  memo text not null default '',
  tag text not null default '',
  author text,
  recurring_id uuid references recurring on delete set null,
  recurring_month text,
  installments int not null default 1 check (installments between 1 and 60),
  pay_group text not null default '',
  prepaid jsonb not null default '[]',
  unique (recurring_id, recurring_month)
);

create table budgets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households on delete cascade,
  category text not null,
  amount bigint not null check (amount > 0),
  unique (household_id, category)
);

create table loans (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households on delete cascade,
  lender text not null default '',
  name text not null,
  purpose text not null default '',
  principal bigint not null default 0 check (principal >= 0),
  rate numeric(5, 2) not null default 0 check (rate >= 0),
  rate_type text not null default '변동',
  repay text not null default '만기상환',
  pay_day int check (pay_day between 1 and 31),
  monthly bigint not null default 0 check (monthly >= 0),
  start_date date,
  end_date date,
  memo text not null default ''
);

create table assets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households on delete cascade,
  category text not null,
  name text not null,
  memo text not null default ''
);

-- 상환 기록이 갚은 대출
alter table transactions add column loan_id uuid references loans on delete set null;

-- 대출과 자산의 달별 잔액
create table balances (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households on delete cascade,
  loan_id uuid references loans on delete cascade,
  asset_id uuid references assets on delete cascade,
  month text not null,
  amount bigint not null check (amount >= 0),
  check ((loan_id is null) <> (asset_id is null)),
  unique (loan_id, month),
  unique (asset_id, month)
);

-- 내가 속한 가계부인지 확인
create function is_member(hid uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from members where household_id = hid and user_id = auth.uid());
$$;

alter table households enable row level security;
alter table members enable row level security;
create policy read_home on households for select using (is_member(id));
create policy read_members on members for select using (is_member(household_id));

do $$
declare t text;
begin
  foreach t in array array['categories', 'methods', 'recurring', 'transactions', 'budgets', 'loans', 'assets', 'balances', 'charges'] loop
    execute format('alter table %I enable row level security', t);
    execute format(
      'create policy member_all on %I for all using (is_member(household_id)) with check (is_member(household_id))', t);
  end loop;
end $$;

-- 새 Supabase 프로젝트는 테이블이 앱(Data API)에 자동으로 열리지 않아 권한을 직접 줍니다.
-- 로그인한 사용자(authenticated)에게만 주고, 어떤 줄을 볼 수 있는지는 위의 RLS가 제한합니다.
grant usage on schema public to authenticated;
grant select on households, members to authenticated;
-- 가계부 이름만 바꿀 수 있다. 초대 코드는 바꿀 수 없다
grant update (name, use_wallet) on households to authenticated;
create policy rename_home on households for update using (is_member(id)) with check (is_member(id));
grant select, insert, update, delete
  on categories, methods, recurring, transactions, budgets, loans, assets, balances, charges
  to authenticated;
grant execute on function is_member(uuid) to authenticated;

create function create_household(p_name text, p_display_name text, p_categories jsonb, p_methods jsonb)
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

create function join_household(p_code text, p_display_name text)
returns void language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다'; end if;
  select id into hid from households where invite_code = upper(trim(p_code));
  if hid is null then raise exception '초대 코드를 찾을 수 없습니다'; end if;
  insert into members values (hid, auth.uid(), p_display_name);
end $$;

revoke execute on function create_household(text, text, jsonb, jsonb) from public, anon;
revoke execute on function join_household(text, text) from public, anon;
grant execute on function create_household(text, text, jsonb, jsonb) to authenticated;
grant execute on function join_household(text, text) to authenticated;
