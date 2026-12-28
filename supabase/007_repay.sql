-- 대출 상환 기록: 기록에 '상환' 구분과 어느 대출인지를 더합니다.
alter table transactions add column loan_id uuid references loans on delete set null;
alter table transactions drop constraint transactions_type_check;
alter table transactions add constraint transactions_type_check check (type in ('expense', 'income', 'saving', 'repay'));
