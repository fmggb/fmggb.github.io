import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// package.json에 type이 없으므로 .mjs 사본으로 불러온다
const dir = await mkdtemp(join(tmpdir(), 'gagyebu-'));
await writeFile(join(dir, 'logic.mjs'), await readFile(new URL('../logic.js', import.meta.url)));
const L = await import(pathToFileURL(join(dir, 'logic.mjs')));

const tx = (date, amount, extra = {}) => ({ date, amount, type: 'expense', category: '식비', ...extra });

test('금액이 매달 다른 고정지출은 자동 기록하지 않고 입력 전까지 대기한다', () => {
  const rule = { id: 'g', name: '가스비', type: 'expense', category: L.FIXED, amount: 0, day: 8, start_month: '2026-11', active: true, variable: true };
  assert.equal(L.dueRecurring([rule], '2026-12-26').rows.length, 0);
  const [waiting] = L.fixedPlan({ transactions: [], recurring: [rule] }, '2026-11', '2026-12-26');
  assert.equal(waiting.pending, true);
  assert.equal(waiting.amount, 0);
  // 그 달 금액을 넣으면 대기에서 빠진다
  const paid = tx('2026-11-08', 41000, { category: L.FIXED, recurring_id: 'g', recurring_month: '2026-11' });
  const after = L.fixedPlan({ transactions: [paid], recurring: [rule] }, '2026-11', '2026-12-26');
  assert.deepEqual(after.map((i) => [i.amount, Boolean(i.pending)]), [[41000, false]]);
});

test('새 비밀번호는 10자 이상이고 영문·숫자·특수문자가 모두 있어야 한다', () => {
  assert.equal(L.strongPassword('abcde1234!'), true);
  assert.equal(L.strongPassword('abcd123!'), false); // 짧음
  assert.equal(L.strongPassword('abcdefghij!'), false); // 숫자 없음
  assert.equal(L.strongPassword('1234567890!'), false); // 영문 없음
  assert.equal(L.strongPassword('abcde12345'), false); // 특수문자 없음
});

test('지역화폐는 적립금까지 잔액에 넣고, 남은 현금은 충전한 금액만큼만 줄인다', () => {
  const wallet = { id: 'w', charge_limit: 300000, charge_bonus: 10 };
  const charges = [{ method_id: 'w', date: '2026-12-01', amount: 300000, bonus: L.bonusFor(300000, 10) }];
  const txs = [tx('2026-12-05', 50000, { method_id: 'w' }), tx('2026-12-06', 20000), tx('2027-01-02', 10000, { method_id: 'w' })];
  assert.deepEqual(L.walletState(wallet, charges, txs, '2026-12'), { balance: 280000, charged: 300000, limit: 300000, left: 0 });
  assert.deepEqual(L.walletState(wallet, charges, txs, '2027-01'), { balance: 270000, charged: 0, limit: 300000, left: 300000 });
  // 설날과 추석이 든 달은 50만 원
  assert.equal(L.chargeLimit(wallet, '2027-02'), 500000);
  assert.equal(L.chargeLimit(wallet, '2027-09'), 500000);
  assert.equal(L.chargeLimit(wallet, '2028-01'), 500000);
  assert.equal(L.chargeLimit(wallet, '2028-02'), 300000);
  const summary = L.monthSummary([...txs, tx('2026-12-10', 1000000, { type: 'income' })], '2026-12');
  assert.deepEqual(L.cashLeft(summary, [wallet], charges, '2026-12'), { left: 680000, charged: 300000 });
});

test('월 합계는 저축과 고정지출을 나누고 저축률을 계산한다', () => {
  const s = L.monthSummary(
    [tx('2026-12-01', 100), tx('2026-12-31', 50, { category: '고정지출' }), tx('2026-11-30', 999),
      tx('2026-12-05', 1000, { type: 'income' }), tx('2026-12-06', 300, { type: 'saving' })],
    '2026-12',
  );
  assert.deepEqual(
    [s.income, s.saving, s.expense, s.fixed, s.variable, s.balance, s.savingRate],
    [1000, 300, 150, 50, 100, 550, 30],
  );
  assert.equal(L.monthSummary([], '2026-12').savingRate, null);
});

test('무이자 할부는 결제 달마다 나눠 잡히고 남는 원은 첫 회차에 더한다', () => {
  const card = { id: 'h', start_day: 4, pay_day: 15 };
  const rows = [tx('2026-12-10', 100000, { method_id: 'h', installments: 3 })];
  const bills = ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04'].map((m) => L.cardBill(rows, card, m).amount);
  assert.deepEqual(bills, [0, 33334, 33333, 33333, 0]);
  assert.deepEqual(L.cardBill(rows, card, '2027-02').installments.map((i) => [i.turn, i.count]), [[2, 3]]);
});

test('할부 지출은 달마다 나누고, 선결제한 내역은 카드값에서 뺀다', () => {
  const card = { id: 'h', start_day: 4, pay_day: 15 };
  const rows = [
    tx('2026-12-31', 90000, { method_id: 'h', installments: 3 }),
    tx('2026-12-05', 230000, { method_id: 'h', prepaid: [1] }),
    tx('2026-12-06', 300000, { method_id: 'h' }),
  ];
  const spread = L.spreadInstallments(rows);
  assert.deepEqual(spread.filter((t) => t.count).map((t) => [t.date, t.amount]), [['2026-12-31', 30000], ['2027-01-31', 30000], ['2027-02-28', 30000]]);
  assert.equal(L.monthSummary(spread, '2027-01').expense, 30000);
  const bill = L.cardBill(rows, card, '2027-01');
  assert.deepEqual([bill.amount, bill.paid, bill.count], [330000, 230000, 3]);
});

test('고정지출은 월급날 묶음으로 나누고 아직 안 된 항목은 예정으로 보인다', () => {
  assert.deepEqual(
    [{ day: 15 }, { day: 31 }, { day: 5 }, { date: '2026-11-30' }, { date: '2026-12-30' }, { day: 5, pay_group: '15' }].map(L.payGroup),
    ['15', 'end', 'etc', 'end', 'etc', '15'],
  );
  const rule = { id: 'r', active: true, type: 'expense', category: '고정지출', name: '보험', amount: 10, day: 31, start_month: '2026-12', last_month: null };
  const db = { transactions: [tx('2026-12-15', 20, { category: '고정지출', memo: '관리비' })], recurring: [rule] };
  assert.deepEqual(
    L.fixedPlan(db, '2026-12', '2026-12-26').map((i) => [i.name, i.date, i.group, i.planned]),
    [['관리비', '2026-12-15', '15', false], ['보험', '2026-12-31', 'end', true]],
  );
  assert.equal(L.fixedPlan(db, '2026-11', '2026-12-26').length, 0);
  assert.equal(L.dueRecurring([rule], '2026-12-31').rows[0].pay_group, 'end');
});

test('카드값은 결제일이 있는 달에 잡힌다', () => {
  const card = { id: 'h', start_day: 4, pay_day: 15 };
  const bill = L.cardBill(
    [tx('2026-12-03', 1, { method_id: 'h' }), tx('2026-12-04', 100, { method_id: 'h' }),
      tx('2027-01-03', 10, { method_id: 'h' }), tx('2027-01-04', 1000, { method_id: 'h' })],
    card, '2027-01',
  );
  assert.deepEqual([bill.from, bill.to, bill.due, bill.amount], ['2026-12-04', '2027-01-03', '2027-01-15', 110]);
});

test('1일부터 말일까지 쓰는 카드와 결제일이 이른 카드는 전달 사용분을 결제한다', () => {
  const full = L.cardBill([], { id: 'a', start_day: 1, pay_day: 25 }, '2027-03');
  assert.deepEqual([full.from, full.to, full.due], ['2027-02-01', '2027-02-28', '2027-03-25']);
  const early = L.cardBill([], { id: 'b', start_day: 18, pay_day: 1 }, '2027-03');
  assert.deepEqual([early.from, early.to], ['2027-01-18', '2027-02-17']);
});

test('고정 항목은 말일을 넘기지 않고, 지난 달만 채우며, 다시 만들지 않는다', () => {
  const rule = { id: 'r', active: true, name: '월세', type: 'expense', amount: 10, category: '고정지출',
    day: 31, start_month: '2027-01', last_month: null };
  const first = L.dueRecurring([rule], '2027-03-10');
  assert.deepEqual(first.rows.map((r) => r.date), ['2027-01-31', '2027-02-28']);
  assert.deepEqual(first.marks, [{ id: 'r', last_month: '2027-02' }]);
  assert.equal(L.dueRecurring([{ ...rule, last_month: '2027-02' }], '2027-03-10').rows.length, 0);
});

test('잔액은 가장 최근 달의 값을 이어 쓰고 순자산에서 대출을 뺀다', () => {
  const db = {
    assets: [{ id: 'a', category: '저축' }, { id: 'h', category: '보증금' }],
    loans: [{ id: 'x', rate: 4, monthly: 10 }, { id: 'y', rate: 8, monthly: 20 }, { id: 'z', rate: 9, monthly: 30 }],
    balances: [
      { asset_id: 'a', month: '2026-10', amount: 100 }, { asset_id: 'a', month: '2026-12', amount: 150 },
      { asset_id: 'h', month: '2026-11', amount: 500 },
      { loan_id: 'x', month: '2026-10', amount: 300 }, { loan_id: 'y', month: '2026-10', amount: 100 },
      { loan_id: 'z', month: '2026-10', amount: 0 },
    ],
  };
  const nov = L.worth(db, '2026-11');
  assert.deepEqual([nov.owned, nov.liquid, nov.locked, nov.debt, nov.net], [600, 100, 500, 400, 200]);
  // 다 갚은 대출은 월 납입액과 평균 금리에서 빠진다
  assert.deepEqual([nov.monthly, nov.rate], [30, 5]);
  assert.equal(L.worth(db, '2026-12').owned, 650);
  assert.equal(L.worth(db, '2026-09').assets[0].balance, null);
  assert.equal(L.worth(db, '2026-09').rate, null);
});

test('지난달 비교는 이번 달이면 같은 날짜까지만 견준다', () => {
  const rows = [tx('2026-11-10', 100), tx('2026-11-28', 500), tx('2026-12-09', 300)];
  assert.deepEqual(L.compareSpend(rows, '2026-12', '2026-12-25'), { diff: 200, partial: true });
  assert.deepEqual(L.compareSpend(rows, '2026-12', '2027-01-03'), { diff: -300, partial: false });
  assert.equal(L.compareSpend(rows, '2026-11', '2026-12-25'), null);
  assert.equal(L.compareSpend(rows, '2027-01', '2026-12-25'), null);
});

test('CSV는 수식 실행을 막고 쉼표를 감싼다', () => {
  const csv = L.toCsv([tx('2026-12-01', 100, { memo: '=1+1' }), tx('2026-12-02', 5, { memo: 'a,b' })], []);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes("'=1+1"));
  assert.ok(csv.includes('"a,b"'));
});

test('대출 상환은 남은 대출을 줄이고 지출이 아닌 남은 돈에서 뺀다', () => {
  const repay = (date, amount) => tx(date, amount, { type: 'repay', loan_id: 'x', category: '대출상환' });
  const db = {
    assets: [], loans: [{ id: 'x' }],
    balances: [{ loan_id: 'x', month: '2026-12', amount: 10000000 }],
    transactions: [repay('2026-11-05', 500000), repay('2026-12-10', 1000000), repay('2027-01-10', 2000000)],
  };
  // 금액을 적은 달보다 앞선 상환은 이미 반영된 것으로 본다
  assert.equal(L.worth(db, '2026-12').debt, 9000000);
  assert.equal(L.worth(db, '2027-01').debt, 7000000);
  assert.equal(L.worth(db, '2026-11').loans[0].balance, null);
  // 남은 금액을 직접 고치면 적은 금액이 그대로 보인다
  const amount = L.loanBase(8500000, db.transactions, 'x', '2026-12');
  assert.equal(L.loanBalance([{ loan_id: 'x', month: '2026-12', amount }], db.transactions, 'x', '2026-12'), 8500000);
  const s = L.monthSummary([...db.transactions, tx('2026-12-01', 3000000, { type: 'income' })], '2026-12');
  assert.deepEqual([s.repay, s.expense, s.balance], [1000000, 0, 2000000]);
});
