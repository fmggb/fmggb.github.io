// 화면과 저장소에 의존하지 않는 계산 함수 모음
export const pad = (n) => String(n).padStart(2, '0');
export const toDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const monthOf = (date) => date.slice(0, 7);
export const daysIn = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
};
export const addMonths = (month, n) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const dayIn = (month, day) => `${month}-${pad(Math.min(Number(day), daysIn(month)))}`;

export const FIXED = '고정지출';
export const sum = (list) => list.reduce((a, t) => a + Number(t.amount), 0);

export function monthSummary(txs, month) {
  const rows = txs.filter((t) => monthOf(t.date) === month);
  const of = (type) => rows.filter((t) => t.type === type);
  const income = sum(of('income'));
  const saving = sum(of('saving'));
  // 대출 상환은 지출(소비)에 넣지 않고, 남은 돈에서만 뺀다
  const repay = sum(of('repay'));
  const expense = sum(of('expense'));
  const fixed = sum(of('expense').filter((t) => t.category === FIXED));
  return {
    rows, income, saving, repay, expense, fixed,
    variable: expense - fixed,
    balance: income - saving - expense - repay,
    // 수입이 없으면 저축률을 계산하지 않는다
    savingRate: income ? Math.round((saving / income) * 100) : null,
  };
}

// month의 지출을 지난달과 비교한다. 이번 달은 지난달의 같은 날짜까지만 견준다.
// 견줄 기록이 없거나 아직 오지 않은 달이면 null
export function compareSpend(transactions, month, today) {
  const now = today.slice(0, 7);
  if (month > now) return null;
  const day = Number(today.slice(8));
  const until = month === now && day < daysIn(month) ? day : 31;
  const spent = (m) => transactions.filter(
    (t) => t.type === 'expense' && t.date.slice(0, 7) === m && Number(t.date.slice(8)) <= until,
  );
  const before = spent(addMonths(month, -1));
  if (!before.length) return null;
  return { diff: sum(spent(month)) - sum(before), partial: until < 31 };
}

export function groupSum(rows, keyOf) {
  const map = new Map();
  for (const t of rows) {
    const key = keyOf(t);
    if (key) map.set(key, (map.get(key) || 0) + Number(t.amount));
  }
  return [...map].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
}

// month에 결제하는 청구분의 이용 기간. start_day는 이용 기간이 시작하는 날(1이면 1일~말일).
function cardPeriod(card, month) {
  const start = Number(card.start_day);
  const payDay = Number(card.pay_day);
  // 이용 기간이 결제일 전에 끝나면 같은 달, 아니면 전달에 끝난 기간을 결제한다
  const endMonth = start > 1 && start - 1 < payDay ? month : addMonths(month, -1);
  const from = start > 1 ? dayIn(addMonths(endMonth, -1), start) : `${endMonth}-01`;
  const to = start > 1 ? dayIn(endMonth, start - 1) : dayIn(endMonth, 31);
  return { from, to };
}

// 무이자 할부의 회차별 금액. 나누어떨어지지 않는 원은 첫 회차에 더한다. turn은 1부터
export function installmentShare(amount, count, turn) {
  const base = Math.floor(Number(amount) / count);
  return turn === 1 ? Number(amount) - base * (count - 1) : base;
}

// 지출을 달별로 볼 때는 할부를 결제한 달부터 한 회차씩 나눠 놓는다
export function spreadInstallments(txs) {
  return txs.flatMap((t) => {
    const count = t.type === 'expense' ? Number(t.installments) || 1 : 1;
    if (count < 2) return [t];
    return Array.from({ length: count }, (_, i) => ({
      ...t, amount: installmentShare(t.amount, count, i + 1),
      date: dayIn(addMonths(monthOf(t.date), i), Number(t.date.slice(8))), turn: i + 1, count,
    }));
  });
}

// month에 결제일이 있는 청구분. 할부는 결제 달마다 한 회차씩 잡힌다.
// amount는 남은 카드값, paid는 선결제한 금액. t.prepaid에는 선결제한 회차가 들어 있다
export function cardBill(txs, card, month) {
  const { from, to } = cardPeriod(card, month);
  const rows = [];
  for (const t of txs) {
    if (t.type === 'income' || t.method_id !== card.id) continue;
    const count = Number(t.installments) || 1;
    for (let turn = 1; turn <= count; turn += 1) {
      const period = turn === 1 ? { from, to } : cardPeriod(card, addMonths(month, 1 - turn));
      if (t.date >= period.from && t.date <= period.to) {
        rows.push({
          ...t, amount: installmentShare(t.amount, count, turn), turn, count,
          paid: (t.prepaid || []).includes(turn),
        });
      }
    }
  }
  return {
    from, to, due: dayIn(month, card.pay_day), rows: rows.sort((a, b) => a.date.localeCompare(b.date)),
    amount: sum(rows.filter((r) => !r.paid)), paid: sum(rows.filter((r) => r.paid)), count: rows.length,
    installments: rows.filter((r) => r.count > 1),
  };
}

/* ---------- 충전식 지출 방법(지역화폐) ---------- */

// charge_limit이 있으면 충전해서 쓰는 방법이다
export const isWallet = (method) => Number(method.charge_limit) > 0;
export const bonusFor = (cash, percent) => Math.floor((Number(cash) * Number(percent || 0)) / 100);

// 설날·추석이 든 달(음력이라 해마다 달라 표로 둔다). 2036년부터는 더 적어야 한다
const HOLIDAY_MONTHS = {
  2026: [2, 9], 2027: [2, 9], 2028: [1, 10], 2029: [2, 9], 2030: [2, 9],
  2031: [1, 10], 2032: [2, 9], 2033: [1, 9], 2034: [2, 9], 2035: [2, 9],
};
const HOLIDAY_LIMIT = 500000;

export const isHolidayMonth = (month) => Boolean(HOLIDAY_MONTHS[month.slice(0, 4)]?.includes(Number(month.slice(5))));
export const chargeLimit = (method, month) => (isHolidayMonth(month)
  ? Math.max(Number(method.charge_limit), HOLIDAY_LIMIT) : Number(method.charge_limit));

// month 말까지의 잔액(충전액 + 적립금 - 쓴 돈)과, month에 현금으로 충전한 금액과 남은 한도
export function walletState(method, charges, txs, month) {
  const mine = charges.filter((c) => c.method_id === method.id && monthOf(c.date) <= month);
  const spent = sum(txs.filter((t) => t.method_id === method.id && t.type !== 'income' && monthOf(t.date) <= month));
  const added = mine.reduce((a, c) => a + Number(c.amount) + Number(c.bonus), 0);
  const charged = sum(mine.filter((c) => monthOf(c.date) === month));
  const limit = chargeLimit(method, month);
  return { balance: added - spent, charged, limit, left: Math.max(0, limit - charged) };
}

// 손에 남은 현금. 충전식으로 쓴 돈은 충전할 때 이미 나갔으므로, 쓴 돈 대신 충전한 현금을 뺀다
export function cashLeft(summary, methods, charges, month) {
  const wallets = new Set(methods.filter(isWallet).map((m) => m.id));
  const fromWallet = sum(summary.rows.filter((t) => t.type !== 'income' && wallets.has(t.method_id)));
  const charged = sum(charges.filter((c) => monthOf(c.date) === month));
  return { left: summary.balance + fromWallet - charged, charged };
}

/* ---------- 고정지출 묶음 ---------- */

// 어느 월급에서 나가는 고정지출인지
export const PAY_GROUPS = [['15', '15일'], ['end', '말일'], ['etc', '기타']];

// 고른 묶음이 없으면 날짜로 정한다. 고정 항목은 day, 기록은 date를 본다
export function payGroup({ pay_group: chosen, day, date }) {
  if (chosen) return chosen;
  const d = Number(day ?? date.slice(8));
  if (d === 15) return '15';
  const last = day === undefined || day === null ? d === daysIn(monthOf(date)) : d >= 28;
  return last ? 'end' : 'etc';
}

// 새 비밀번호 조건. 이미 쓰던 비밀번호로 로그인할 때는 검사하지 않는다
export const PASSWORD_RULE = '10자 이상, 영문·숫자·특수문자를 모두 넣어 주세요.';
export const strongPassword = (value) => value.length >= 10
  && /[A-Za-z]/.test(value) && /\d/.test(value) && /[!-/:-@[-`{-~]/.test(value);

// month의 고정지출: 이미 기록한 것과, 아직 날짜가 안 돼 기록 전인 것(planned).
// 금액이 매달 다른 항목(variable)은 금액을 넣을 때까지 pending으로 남는다
export function fixedPlan({ transactions, recurring }, month, today) {
  const done = transactions.filter(
    (t) => t.type === 'expense' && t.category === FIXED && monthOf(t.date) === month,
  );
  const recorded = done.map((t) => ({
    id: t.id, name: t.memo || t.sub || FIXED, amount: Number(t.amount),
    date: t.date, group: payGroup(t), planned: false,
  }));
  const rules = recurring.filter(
    (r) => r.active && r.type === 'expense' && r.category === FIXED && r.start_month <= month,
  );
  const item = (r, extra) => ({
    id: r.id, name: r.name, date: dayIn(month, r.day), group: payGroup(r), planned: true, ...extra,
  });
  const planned = rules.filter(
    (r) => !r.variable && month >= monthOf(today) && (!r.last_month || r.last_month < month),
  ).map((r) => item(r, { amount: Number(r.amount) }));
  const pending = rules.filter(
    (r) => r.variable && !transactions.some((t) => t.recurring_id === r.id && t.recurring_month === month),
  ).map((r) => item(r, { amount: 0, planned: false, pending: true }));
  return [...recorded, ...planned, ...pending].sort((a, b) => a.date.localeCompare(b.date));
}

// 아직 기록하지 않은 고정 항목을 만든다. 오늘 이후 날짜는 만들지 않는다.
export function dueRecurring(rules, today) {
  const rows = [];
  const marks = [];
  for (const r of rules) {
    if (!r.active || r.variable) continue; // 금액이 매달 다르면 직접 넣는다
    let month = r.last_month ? addMonths(r.last_month, 1) : r.start_month;
    let last = null;
    while (month <= monthOf(today)) {
      const date = dayIn(month, r.day);
      if (date > today) break;
      rows.push({
        date, type: r.type, amount: Number(r.amount), category: r.category, sub: r.sub || '',
        method_id: r.method_id || null, memo: r.name, tag: r.tag || '',
        recurring_id: r.id, recurring_month: month,
        pay_group: r.category === FIXED ? payGroup(r) : '',
      });
      last = month;
      month = addMonths(month, 1);
    }
    if (last) marks.push({ id: r.id, last_month: last });
  }
  return { rows, marks };
}

/* ---------- 자산과 대출 ---------- */

export const ASSET_CATEGORIES = ['저축', '투자', '청약', '노후대비', '보증금', '부동산', '기타'];
// 바로 꺼내 쓰기 어려운 자산
const LOCKED = ['청약', '노후대비', '보증금', '부동산'];

// month까지 적은 잔액 중 가장 최근 것. 적은 적이 없으면 null. key는 'loan_id' 또는 'asset_id'
export function balanceAt(balances, key, id, month) {
  let found = null;
  for (const b of balances) {
    if (b[key] === id && b.month <= month && (!found || b.month > found.month)) found = b;
  }
  return found ? Number(found.amount) : null;
}

const repayments = (transactions, id) => transactions.filter((t) => t.type === 'repay' && t.loan_id === id);

// 대출의 남은 금액: 가장 최근에 직접 적은 금액에서, 적은 달부터 month까지의 상환을 뺀다
export function loanBalance(balances, transactions, id, month) {
  let base = null;
  for (const b of balances) {
    if (b.loan_id === id && b.month <= month && (!base || b.month > base.month)) base = b;
  }
  if (!base) return null;
  const paid = sum(repayments(transactions, id)
    .filter((t) => monthOf(t.date) >= base.month && monthOf(t.date) <= month));
  return Math.max(0, Number(base.amount) - paid);
}

// 남은 금액을 직접 적을 때 저장할 값. 그 달의 상환을 더해 두어야 화면에 적은 금액이 그대로 보인다
export const loanBase = (entered, transactions, id, month) => Number(entered)
  + sum(repayments(transactions, id).filter((t) => monthOf(t.date) === month));

export function worth({ loans, assets, balances, transactions = [] }, month) {
  const total = (list) => list.reduce((a, x) => a + (x.balance || 0), 0);
  const assetRows = assets.map((x) => ({ ...x, balance: balanceAt(balances, 'asset_id', x.id, month) }));
  const loanRows = loans.map((x) => ({ ...x, balance: loanBalance(balances, transactions, x.id, month) }));
  const owned = total(assetRows);
  const locked = total(assetRows.filter((a) => LOCKED.includes(a.category)));
  const debt = total(loanRows);
  const open = loanRows.filter((l) => l.balance > 0);
  return {
    assets: assetRows, loans: loanRows, owned, locked, liquid: owned - locked, debt, net: owned - debt,
    monthly: open.reduce((a, l) => a + Number(l.monthly || 0), 0),
    // 잔액이 큰 대출의 금리가 더 크게 반영되는 평균
    rate: debt ? Math.round((open.reduce((a, l) => a + l.balance * Number(l.rate || 0), 0) / debt) * 100) / 100 : null,
  };
}

export const TYPE_LABEL = { expense: '지출', income: '수입', saving: '저축', repay: '상환' };

function csvCell(value) {
  let s = String(value ?? '');
  // 엑셀이 수식으로 실행하지 않도록 막는다
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function toCsv(txs, methods) {
  const methodName = new Map(methods.map((m) => [m.id, m.name]));
  const head = ['날짜', '내용', '금액', '구분', '대분류', '소분류', '지출 방법', '입력한 사람', '할부(개월)'];
  const body = [...txs]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => [
      t.date, t.memo || '', Number(t.amount), TYPE_LABEL[t.type], t.category, t.sub || '',
      methodName.get(t.method_id) || '', t.author || '',
      Number(t.installments) > 1 ? Number(t.installments) : '',
    ]);
  // BOM이 있어야 엑셀에서 한글이 깨지지 않는다
  return '\uFEFF' + [head, ...body].map((row) => row.map(csvCell).join(',')).join('\r\n');
}
