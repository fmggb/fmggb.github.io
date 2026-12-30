import { createStore, keepLogin, setKeepLogin } from './store.js';
import { APP_URL } from './config.js';
import {
  FIXED, TYPE_LABEL, ASSET_CATEGORIES, addMonths, cardBill, daysIn, dueRecurring, groupSum,
  monthOf, monthSummary, pad, sum, toCsv, toDate, worth, compareSpend,
  loanBalance, loanBase, PASSWORD_RULE, strongPassword, PAY_GROUPS, fixedPlan, installmentShare, payGroup, spreadInstallments, bonusFor, cashLeft, isWallet, walletState, isHolidayMonth,
} from './logic.js';

const app = document.querySelector('#app');
const sheet = document.querySelector('#sheet');
const toastBox = document.querySelector('#toast');

// 초대 링크(#invite=코드)로 들어오면 코드를 기억해 두고 주소에서는 지운다
const INVITE_KEY = 'gagyebu.invite';
const HOME_NAME_KEY = 'gagyebu.homeName';
const invited = /^#invite=([0-9a-z]+)$/i.exec(location.hash)?.[1];
if (invited) {
  localStorage.setItem(INVITE_KEY, invited);
  history.replaceState(null, '', location.pathname);
}

// 아래 메뉴의 화면과 각 화면 위의 탭
const SECTIONS = {
  home: { title: '홈', tabs: [['home', '홈']] },
  spend: { title: '내 소비', tabs: [['list', '내역'], ['stats', '분석'], ['budget', '목표']] },
  wealth: { title: '내 자산', tabs: [['assets', '자산'], ['loans', '대출']] },
  manage: { title: '전체', tabs: [['manage', '설정']] },
  year: { title: '통계', tabs: [['year', '연간 통계']] }, // 아래 메뉴에는 없고 월 선택 창에서 들어간다
};
const TYPES = ['expense', 'income', 'saving'];
// 상환은 분류 대신 대출을 고르므로 기록 창에만 있다
const ENTRY_TYPES = [...TYPES, 'repay'];
const REPAY_CATEGORY = '대출상환';
const ICONS = {
  대출상환: '💳', 수입: '💰', 저축: '🏦', 고정지출: '📌', 식비: '🍚', 용돈: '💸', 생활용품: '🧺', '의복/미용': '👕',
  육아비: '🍼', 건강: '💊', 경조사: '💐', 교통비: '🚌', '문화/여행': '🎬', 기부: '🙏',
  투자: '📈', 청약: '🏠', 노후대비: '🌱', 보증금: '🔑', 부동산: '🏢', 기타: '📦',
};
const COLORS = ['#3478f6', '#35b779', '#f5b83d', '#9b7ede', '#ee7f6b', '#b7bec6'];
const METHOD_KEY = 'gagyebu.lastMethod';
const SVG = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const NAV_ICONS = {
  home: SVG('M4 11l8-7 8 7v9h-5v-6H9v6H4z'),
  spend: SVG('M5 4h14v17l-3-2-2 2-2-2-2 2-2-2-3 2zM9 9h6M9 13h6'),
  wealth: SVG('M3 7h18v13H3zM3 7l13-3v3M16 13.5h2'),
  add: SVG('M12 6v12M6 12h12'),
  manage: SVG('M4 6h16M4 12h16M4 18h16'),
};

let store;
let db;
let section = 'home';
let tab = 'home';
let month = monthOf(toDate(new Date()));
let fixedTab = ''; // 홈에서 펼쳐 둔 고정지출 묶음. 비어 있으면 합계만 보인다
let billsOpen = false; // 선결제를 저장한 뒤에도 카드값 목록을 펼쳐 둔다
let focusCat = ''; // 홈에서 누른 분류는 분석 화면에서 펼쳐 보여 준다

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;
const monthNo = (m) => Number(m.slice(5));
const monthLabel = (m) => `${m.slice(0, 4)}년 ${monthNo(m)}월`;
const shortDate = (d) => `${Number(d.slice(5, 7))}.${Number(d.slice(8))}`;
const weekday = (date) => '일월화수목금토'[new Date(`${date}T00:00`).getDay()];
const option = (value, label, selected) =>
  `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`;
const unique = (list) => [...new Set(list)];
// 대출 상환은 현금으로만 낸다
const cashMethod = () => db.methods.find((m) => m.name === '현금');
const methodName = (id) => db.methods.find((m) => m.id === id)?.name || '';
const majors = (type) => unique(db.categories.filter((c) => c.type === type).map((c) => c.category));
const subs = (type, category) => db.categories.filter((c) => c.type === type && c.category === category).map((c) => c.name);
const icon = (category, color) =>
  `<span class="icon" aria-hidden="true"${color ? ` style="background:${color}26"` : ''}>${esc(ICONS[category] || String(category).slice(0, 1))}</span>`;

function toast(message) {
  toastBox.textContent = message;
  toastBox.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => toastBox.classList.remove('show'), 3500);
}

async function run(task, done) {
  try {
    await task();
    if (done) toast(done);
  } catch (error) {
    toast(`처리하지 못했습니다: ${error.message}`);
  }
}

async function refresh() {
  db = await store.load();
  const due = dueRecurring(db.recurring, toDate(new Date()));
  if (due.rows.length) {
    await store.addRecurring(due.rows, due.marks);
    db = await store.load();
  }
  // 달별 지출 화면은 할부를 회차로 나눈 목록을 쓴다. 원래 기록은 db.transactions
  db.spread = spreadInstallments(db.transactions);
  render();
}

const change = (task, done) => run(async () => { await task(); await refresh(); }, done);

/* ---------- 공통 조각 ---------- */

const hero = (label, n, note = '') => `<div class="hero"><p>${label}</p>
  <strong${n < 0 ? ' class="minus"' : ''}>${won(n)}</strong>${note ? `<small>${note}</small>` : ''}</div>`;

const lines = (items) =>
  `<dl class="lines">${items.map(([k, v, cls]) => `<div><dt>${k}</dt><dd class="${cls || ''}">${v}</dd></div>`).join('')}</dl>`;

const block = (title, body, extra = '') =>
  `<section class="block">${title ? `<h2>${title}${extra ? `<em>${extra}</em>` : ''}</h2>` : ''}${body}</section>`;

const bars = (items, empty) => {
  if (!items.length) return `<p class="empty">${empty}</p>`;
  const max = Math.max(1, ...items.map((i) => i.amount));
  return `<ul class="bars">${items.map((i) => `<li><span>${esc(i.name)}</span>
    <div class="gauge"><i style="width:${(i.amount / max) * 100}%"></i></div><b>${won(i.amount)}</b></li>`).join('')}</ul>`;
};

/* ---------- 화면 ---------- */

function render() {
  const s = monthSummary(db.spread, month);
  const { title, tabs } = SECTIONS[section];
  const addAct = { assets: 'add-asset', loans: 'add-loan' }[tab] || 'add';
  const addLabel = { assets: '자산 추가', loans: '대출 추가' }[tab] || '기록하기';
  const navButton = (id, label) =>
    `<button data-act="section" data-section="${id}"${section === id || (section === 'year' && id === 'home') ? ' aria-current="page"' : ''}>${NAV_ICONS[id]}<span>${label}</span></button>`;
  const views = {
    home: () => viewHome(s), list: () => viewList(s), stats: () => viewStats(s), budget: () => viewBudget(s),
    assets: viewAssets, loans: viewLoans, manage: viewManage, year: viewYearPage,
  };
  const step = (n, label, mark) => `<button data-act="month" data-step="${n}" aria-label="${label}">${mark}</button>`;
  const heading = {
    manage: () => `<h1>${title}</h1>`,
    year: () => `<h1 class="grow">${month.slice(0, 4)}년 통계</h1>${step(-12, '이전 해', '‹')}${step(12, '다음 해', '›')}`,
  }[section] || (() => `<h1 class="grow"><button class="pick" data-act="pick-month" aria-haspopup="dialog">${monthNo(month)}월${section === 'home' ? '' : ` ${title}`}
      <span class="year">${month.slice(0, 4)}</span><i aria-hidden="true">▾</i></button></h1>${step(-1, '이전 달', '‹')}${step(1, '다음 달', '›')}`);
  // 홈에서는 연·월 왼쪽에 가계부 이름을 보여 준다
  const homeName = section === 'home' && store.home?.name ? `<p class="home-name">${esc(store.home.name)}</p>` : '';
  app.innerHTML = `
    <header>
      <div class="title">${homeName}${heading()}</div>
      ${tabs.length > 1 ? `<div class="tabs">${tabs.map(([id, label]) => `<button data-act="tab" data-tab="${id}"${tab === id ? ' aria-current="page"' : ''}>${label}</button>`).join('')}</div>` : ''}
    </header>
    <main>${views[tab]()}</main>
    <nav aria-label="메뉴">
      ${navButton('home', '홈')}${navButton('spend', '내 소비')}
      <button data-act="${addAct}">${NAV_ICONS.add}<span>${addLabel}</span></button>
      ${navButton('wealth', '자산')}${navButton('manage', '전체')}
    </nav>`;
}

// 홈: 이번 달 지출과 저축을 크게, 분류별 지출은 두 칸씩, 아래에 달력
function viewHome(s) {
  const variable = s.rows.filter((t) => t.type === 'expense' && t.category !== FIXED);
  const yearSaved = sum(db.transactions.filter(
    (t) => t.type === 'saving' && t.date.slice(0, 4) === month.slice(0, 4) && monthOf(t.date) <= month,
  ));
  const cmp = compareSpend(db.spread, month, toDate(new Date()));
  const versus = !cmp ? '' : `<p class="versus">${cmp.partial ? '지난달 이맘때' : '지난달'}${cmp.diff
    ? `보다 <b>${won(Math.abs(cmp.diff))} ${cmp.diff > 0 ? '더' : '덜'}</b> 썼어요`
    : '와 똑같이 썼어요'}</p>`;
  return `<div class="home">
    <div class="tiles main">
      <button class="tile spend" data-act="analyze">
        <span>${monthNo(month)}월 총 지출</span><strong>${won(s.expense)}</strong>${versus}
        ${s.expense ? `<div class="split" aria-hidden="true"><i style="width:${(s.variable / s.expense) * 100}%"></i></div>
        <dl><div><dt>비고정지출</dt><dd>${won(s.variable)}</dd></div><div><dt>고정지출</dt><dd>${won(s.fixed)}</dd></div></dl>` : ''}
      </button>
      <button class="tile" data-act="analyze" data-to="saving">
        <span>${monthNo(month)}월 적금·저축</span><strong>${won(s.saving)}</strong><small>올해 모은 돈 ${won(yearSaved)}</small>
      </button>
    </div>
    ${viewWallets()}
    ${viewFixed()}
    <h2 class="total"><span>비고정지출</span><strong>${won(s.variable)}</strong></h2>
    ${viewVariableBudget(s.variable)}
  </div>`;
}

// 홈의 비고정지출 예산: 정해 둔 금액에서 이 달에 쓴 만큼을 뺀다. 가진 현금과는 상관없다
const VARIABLE_BUDGET = '__variable'; // 분류 이름과 겹치지 않는 목표 저장용 이름

function viewVariableBudget(used) {
  const goal = Number(db.budgets.find((b) => b.category === VARIABLE_BUDGET)?.amount || 0);
  if (!goal) return '<div class="tile budget"><p>예산을 정하면 남은 금액이 보입니다.</p><button data-act="variable-budget">예산 정하기</button></div>';
  const left = goal - used;
  return `<div class="tile budget">
    <span>${left < 0 ? '예산 초과' : '남은 예산'}</span><strong${left < 0 ? ' class="minus"' : ''}>${won(Math.abs(left))}</strong>
    <div class="gauge${left < 0 ? ' over' : ''}" aria-hidden="true"><i style="width:${Math.min(100, (used / goal) * 100)}%"></i></div>
    <small>예산 ${won(goal)} 중 ${won(used)} 사용</small>
    <button data-act="variable-budget">예산 수정</button>
  </div>`;
}

function openVariableBudget() {
  const goal = db.budgets.find((b) => b.category === VARIABLE_BUDGET)?.amount;
  openSheet(`
    <form data-form="budget">
      ${sheetHead('비고정지출 예산')}
      <input type="hidden" name="category" value="${VARIABLE_BUDGET}">
      <label class="money"><span class="sr">한 달 예산</span>
        <input name="amount" type="text" inputmode="numeric" autocomplete="off" placeholder="0" value="${goal ? Number(goal).toLocaleString('ko-KR') : ''}" autofocus><b>원</b></label>
      <p class="hint">매달 같은 금액이 적용됩니다. 비우고 저장하면 예산이 없어집니다.</p>
      <div class="actions"><button class="primary">저장</button></div>
    </form>`);
}

// 홈의 지역화폐: 남은 잔액과 이번 달 충전 현황. 잔액을 누르면 내역, 옆 버튼으로 충전
// 지역화폐 기능을 끄면 고를 수 있는 지출 방법에서도 뺀다. 기록은 그대로 남는다
const shownMethods = (keepId) => db.methods.filter((m) => store.useWallet || !isWallet(m) || m.id === keepId);

function viewWallets() {
  return shownMethods().filter(isWallet).map((m) => {
    const w = walletState(m, db.charges, db.transactions, month);
    return `<div class="tile wallet">
      <button class="wallet-main" data-act="wallet" data-id="${m.id}">
        <span>${esc(m.name)} 잔액</span><strong${w.balance < 0 ? ' class="minus"' : ''}>${won(w.balance)}</strong>
        <small>${monthNo(month)}월 충전 ${won(w.charged)} / ${won(w.limit)}${isHolidayMonth(month) ? ' (명절)' : ''}</small>
      </button>
      <div class="wallet-buttons">
        <button class="wallet-add" data-act="charge" data-id="${m.id}">충전</button>
        <button class="wallet-edit" data-act="adjust" data-id="${m.id}">잔액 수정</button>
      </div>
    </div>`;
  }).join('');
}

// 충전과 그 달에 쓴 내역
function openWallet(method) {
  const w = walletState(method, db.charges, db.transactions, month);
  const charges = db.charges.filter((c) => c.method_id === method.id && monthOf(c.date) === month)
    .sort((a, b) => b.date.localeCompare(a.date));
  const spent = db.transactions.filter((t) => t.method_id === method.id && t.type !== 'income' && monthOf(t.date) === month)
    .sort((a, b) => b.date.localeCompare(a.date));
  openSheet(`<div class="day-sheet wallet-sheet">
    ${sheetHead(`${esc(method.name)} ${monthNo(month)}월`)}
    ${lines([['잔액', won(w.balance), w.balance < 0 ? 'minus' : ''], ['이번 달 더 충전할 수 있는 금액', won(w.left)]])}
    <h3>충전·수정</h3>
    ${charges.length ? `<ul class="rows">${charges.map((c) => `<li>
      <span><b>${shortDate(c.date)} ${Number(c.amount) ? `${won(c.amount)} 충전` : '잔액 수정'}</b><small>잔액 ${Number(c.amount) + Number(c.bonus) > 0 ? '+' : ''}${won(Number(c.amount) + Number(c.bonus))}</small></span>
      <span class="end"><button type="button" class="link danger" data-act="delete" data-table="charges" data-id="${c.id}">삭제</button></span></li>`).join('')}</ul>` : '<p class="empty">이 달의 충전이 없습니다.</p>'}
    <h3>사용</h3>
    ${spent.length ? `<ul>${spent.map(itemRow).join('')}</ul>` : '<p class="empty">이 달에 쓴 내역이 없습니다.</p>'}
    <div class="actions"><button type="button" class="primary" data-act="charge" data-id="${method.id}">충전하기</button>
      <button type="button" class="link" data-act="adjust" data-id="${method.id}">잔액 수정</button></div>
  </div>`);
}

// 충전으로 잔액에 얼마가 들어가는지 보여 준다
function chargeNote(method, cash, at) {
  const { left } = walletState(method, db.charges, db.transactions, at);
  const room = `${monthNo(at)}월${isHolidayMonth(at) ? '(명절)' : ''} 남은 충전 한도 ${won(left)}.`;
  if (!cash) return `${room} ${method.charge_bonus}%를 더 적립합니다.`;
  const bonus = bonusFor(cash, method.charge_bonus);
  return `${room} 현금 ${won(cash)}이 나가고 잔액은 ${won(cash + bonus)} 늘어납니다. (적립 ${won(bonus)})`;
}

function openCharge(method) {
  const today = toDate(new Date());
  const date = monthOf(today) === month ? today : `${month}-01`;
  const { left } = walletState(method, db.charges, db.transactions, month);
  openSheet(`
    <form data-form="charge" data-id="${method.id}">
      ${sheetHead(`${esc(method.name)} 충전`)}
      <label class="money"><span class="sr">충전 금액</span>
        <input name="amount" type="text" inputmode="numeric" autocomplete="off" placeholder="0" value="${left ? left.toLocaleString('ko-KR') : ''}" required autofocus><b>원</b></label>
      <p class="hint" data-slot="charge">${chargeNote(method, left, monthOf(date))}</p>
      <label>날짜<input name="date" type="date" value="${date}" required></label>
      <div class="actions"><button class="primary">저장</button></div>
    </form>`);
}

function showCharge(form) {
  const method = db.methods.find((m) => m.id === form.dataset.id);
  const cash = Number(form.elements.amount.value.replace(/\D/g, ''));
  form.querySelector('[data-slot="charge"]').textContent = chargeNote(method, cash, monthOf(form.elements.date.value || toDate(new Date())));
}

// 잔액 수정: 카드에 실제로 남은 금액을 적으면 차이만큼 맞춘다. 현금 흐름에는 넣지 않는다
function adjustNote(diff) {
  if (!diff) return '지금 잔액과 같습니다.';
  return `잔액이 ${won(Math.abs(diff))} ${diff > 0 ? '늘어납니다' : '줄어듭니다'}. 현금과 지출 통계는 바뀌지 않습니다.`;
}

function openAdjust(method) {
  const { balance } = walletState(method, db.charges, db.transactions, month);
  openSheet(`
    <form data-form="adjust" data-id="${method.id}">
      ${sheetHead(`${esc(method.name)} 잔액 수정`)}
      <label>카드에 실제로 남은 금액</label>
      <label class="money"><span class="sr">남은 금액</span>
        <input name="amount" type="text" inputmode="numeric" autocomplete="off" value="${Math.max(0, balance).toLocaleString('ko-KR')}" required autofocus><b>원</b></label>
      <p class="hint" data-slot="adjust">${adjustNote(Math.max(0, balance) - balance)}</p>
      <div class="actions"><button class="primary">저장</button></div>
    </form>`);
}

function adjustDiff(form) {
  const method = db.methods.find((m) => m.id === form.dataset.id);
  const target = Number(form.elements.amount.value.replace(/\D/g, ''));
  return target - walletState(method, db.charges, db.transactions, month).balance;
}

function saveAdjust(form) {
  if (!form.elements.amount.value) return toast('남은 금액을 적어 주세요.');
  const diff = adjustDiff(form);
  sheet.close();
  if (!diff) return undefined;
  const today = toDate(new Date());
  return change(() => store.insert('charges', {
    method_id: form.dataset.id, date: monthOf(today) === month ? today : `${month}-${pad(daysIn(month))}`,
    amount: 0, bonus: diff,
  }), '잔액을 수정했습니다.');
}

function saveCharge(form, data) {
  const method = db.methods.find((m) => m.id === form.dataset.id);
  const value = Number(data.amount.replace(/\D/g, ''));
  if (!value) return toast('금액을 1원 이상 적어 주세요.');
  const at = monthOf(data.date);
  const { left } = walletState(method, db.charges, db.transactions, at);
  if (value > left) return toast(`${monthNo(at)}월에 더 충전할 수 있는 금액은 ${won(left)}입니다.`);
  month = at;
  sheet.close();
  return change(() => store.insert('charges', {
    method_id: method.id, date: data.date,
    amount: value, bonus: bonusFor(value, method.charge_bonus),
  }), '충전을 기록했습니다.');
}

// 홈의 고정지출: 월급날 묶음별 합계를 탭으로, 고른 묶음의 항목을 아래에
function viewFixed() {
  const items = fixedPlan({ ...db, transactions: db.spread }, month, toDate(new Date()));
  const of = (group) => items.filter((i) => i.group === group);
  const shown = of(fixedTab);
  const label = PAY_GROUPS.find(([id]) => id === fixedTab)?.[1];
  const planned = sum(items.filter((i) => i.planned));
  const waiting = items.filter((i) => i.pending).length;
  const note = [planned ? `예정 ${won(planned)} 포함` : '', waiting ? `금액 입력 전 ${waiting}건` : ''].filter(Boolean).join(', ');
  return `<h2 class="total"><span>고정지출${note ? `<small>${note}</small>` : ''}</span><strong>${won(sum(items))}</strong></h2>
    <div class="tile fixed">
      <div class="seg-tabs">${PAY_GROUPS.map(([id, name]) => `<button data-act="fixed-tab" data-group="${id}" aria-expanded="${id === fixedTab}"><span>${name} <i aria-hidden="true">${id === fixedTab ? '▴' : '▾'}</i></span><b>${won(sum(of(id)))}</b></button>`).join('')}</div>
      ${!label ? '' : `${shown.length
    ? `<ul>${shown.map((i) => `<li><button data-act="${i.pending ? 'pending' : i.planned ? 'edit-rule' : 'edit'}" data-id="${i.id}">
          <span><b>${esc(i.name)}</b><small>${shortDate(i.date)}${i.pending ? ' 금액이 매달 달라요' : i.planned ? ' 예정' : ' 기록됨'}</small></span>${i.pending ? '<strong class="enter">금액 입력</strong>' : `<strong>${won(i.amount)}</strong>`}</button></li>`).join('')}</ul>`
    : `<p class="empty">${label} 고정지출이 없습니다.</p>`}
      <button class="add" data-act="add-fixed">${label} 고정지출 추가</button>`}
    </div>`;
}

// 금액이 매달 다른 고정지출의 이 달 금액 입력
function openPending(rule) {
  const last = db.transactions.filter((t) => t.recurring_id === rule.id)
    .sort((a, b) => b.recurring_month.localeCompare(a.recurring_month))[0];
  const hint = last ? `지난 입력: ${monthNo(last.recurring_month)}월 ${won(last.amount)}`
    : Number(rule.amount) ? `참고 금액: ${won(rule.amount)}` : '고지서의 금액을 적어 주세요.';
  const end = `${month}-${pad(daysIn(month))}`;
  const due = `${month}-${pad(Math.min(rule.day, daysIn(month)))}`;
  openSheet(`
    <form data-form="pending" data-id="${rule.id}">
      ${sheetHead(`${monthNo(month)}월 ${esc(rule.name)}`)}
      <label class="money"><span class="sr">금액</span>
        <input name="amount" type="text" inputmode="numeric" autocomplete="off" placeholder="0" required autofocus><b>원</b></label>
      <p class="hint">${hint}</p>
      <label>날짜<input name="date" type="date" min="${month}-01" max="${end}" value="${due}" required></label>
      <div class="actions"><button class="primary">저장</button>
        <button type="button" class="link" data-act="edit-rule" data-id="${rule.id}">항목 설정 바꾸기</button></div>
    </form>`);
}

function savePending(form, data) {
  const rule = db.recurring.find((r) => r.id === form.dataset.id);
  const amount = Number(data.amount.replace(/\D/g, ''));
  if (!amount) return toast('금액을 1원 이상 적어 주세요.');
  const at = month;
  sheet.close();
  return change(() => store.insert('transactions', {
    date: data.date, type: 'expense', amount, category: rule.category, sub: rule.sub || '',
    method_id: rule.method_id || null, memo: rule.name, tag: rule.tag || '',
    recurring_id: rule.id, recurring_month: at, pay_group: payGroup(rule), installments: 1,
  }), '저장했습니다.');
}

// month에 결제하는 신용카드 청구분. 접어 두고 합계만 먼저 보여 준다
function viewBills() {
  const cards = db.methods.filter((m) => m.credit);
  if (!cards.length) return '';
  const today = toDate(new Date());
  const current = month === monthOf(today);
  // 이번 달을 볼 때 결제일이 지난 카드는 다음에 낼 청구분을 보여 준다
  const bills = cards.map((c) => {
    let at = month;
    if (current && cardBill(db.transactions, c, at).due < today) at = addMonths(at, 1);
    return { ...cardBill(db.transactions, c, at), id: c.id, name: c.name, at };
  }).sort((a, b) => a.due.localeCompare(b.due));
  const paid = bills.reduce((a, b) => a + b.paid, 0);
  return `<details class="bill"${billsOpen ? ' open' : ''}><summary><span>${current ? '남은' : `${monthNo(month)}월`} 카드값</span><b>${won(sum(bills))}</b></summary>
    ${paid ? `<p class="hint">선결제한 ${won(paid)}을 뺀 금액입니다.</p>` : ''}
    <ul class="rows">${bills.map((b) => `<li>
      <span><b>${esc(b.name)}</b><small>${shortDate(b.due)} 결제${b.due < today ? ' (지남)' : ''}<br>${shortDate(b.from)}~${shortDate(b.to)} 사용분, ${b.count}건${b.paid ? `<br>선결제 ${won(b.paid)}` : ''}${b.installments.map((i) => `<br>${esc(i.memo || i.sub || i.category)} 할부 ${i.turn}/${i.count}회 ${won(i.amount)}`).join('')}</small></span>
      <span class="stack"><strong>${won(b.amount)}</strong>${b.count ? `<button class="pill" data-act="prepay" data-id="${b.id}" data-month="${b.at}">선결제</button>` : ''}</span></li>`).join('')}</ul></details>`;
}

// 카드 앱에서 선결제한 내역을 골라 표시한다. 고른 금액은 카드값에서 빠진다
function openPrepay(cardId, at) {
  const card = db.methods.find((m) => m.id === cardId);
  const bill = cardBill(db.transactions, card, at);
  const days = unique(bill.rows.map((r) => r.date));
  openSheet(`
    <form data-form="prepay">
      ${sheetHead(`${esc(card.name)} 선결제`)}
      <p class="hint">${shortDate(bill.due)} 결제분입니다. 카드 앱에서 선결제한 내역을 눌러 고른 뒤 저장해 주세요. 다시 누르면 취소됩니다.</p>
      <button type="button" class="soft" data-act="pick-all">전체 선택</button>
      ${days.map((day) => {
    const rows = bill.rows.filter((r) => r.date === day);
    return `<fieldset class="picks"><legend>${shortDate(day)} ${weekday(day)}요일</legend>
          <button type="button" class="link" data-act="pick-day">이 날 모두</button>
          ${rows.map((r) => `<label><input type="checkbox" name="paid" value="${esc(r.id)}:${r.turn}" data-amount="${r.amount}"${r.paid ? ' checked' : ''}>
            <span><b>${esc(r.memo || r.sub || r.category)}${r.count > 1 ? ` (할부 ${r.turn}/${r.count})` : ''}</b><strong>${won(r.amount)}</strong></span></label>${restChoice(r)}`).join('')}
        </fieldset>`;
  }).join('')}
      <div class="actions">
        <dl class="lines" data-total="${bill.amount + bill.paid}">
          <div><dt>선결제</dt><dd data-slot="picked">${won(bill.paid)}</dd></div>
          <div><dt>남는 카드값</dt><dd data-slot="left">${won(bill.amount)}</dd></div>
        </dl>
        <button class="primary">저장</button>
      </div>
    </form>`);
}

// 할부의 다음 회차가 남아 있으면 한 번에 갚는 선택지를 함께 둔다
function restChoice(row) {
  if (row.turn >= row.count) return '';
  const turns = Array.from({ length: row.count - row.turn }, (_, i) => row.turn + 1 + i);
  const amount = turns.reduce((a, turn) => a + installmentShare(db.transactions.find((t) => t.id === row.id).amount, row.count, turn), 0);
  const done = row.paid && turns.every((turn) => (row.prepaid || []).includes(turn));
  return `<label class="rest"><input type="checkbox" name="rest" value="${esc(row.id)}:${turns.join(',')}" data-amount="${amount}"${done ? ' checked data-was' : ''}>
    <span><b>남은 할부 ${turns.length}회도 함께 갚기</b><strong>+${won(amount)}</strong></span></label>`;
}

function showPrepay(form) {
  // 이번 회차를 빼면 남은 할부 갚기도 함께 풀린다
  for (const rest of form.querySelectorAll('[name="rest"]')) {
    if (!rest.closest('label').previousElementSibling.querySelector('input').checked) rest.checked = false;
  }
  const total = (name) => [...form.querySelectorAll(`[name="${name}"]:checked`)].reduce((a, el) => a + Number(el.dataset.amount), 0);
  const now = total('paid');
  form.querySelector('[data-slot="picked"]').textContent = won(now + total('rest'));
  form.querySelector('[data-slot="left"]').textContent = won(Number(form.querySelector('[data-total]').dataset.total) - now);
}

function savePrepay(form) {
  const marks = new Map();
  for (const el of form.querySelectorAll('[name="paid"]')) {
    const [id, turn] = el.value.split(':');
    if (!marks.has(id)) marks.set(id, new Set(db.transactions.find((t) => t.id === id).prepaid || []));
    marks.get(id)[el.checked ? 'add' : 'delete'](Number(turn));
  }
  for (const el of form.querySelectorAll('[name="rest"]')) {
    const [id, turns] = el.value.split(':');
    // 처음부터 체크하지 않았던 다음 회차 표시는 건드리지 않는다
    if (!el.checked && !el.hasAttribute('data-was')) continue;
    for (const turn of turns.split(',')) marks.get(id)[el.checked ? 'add' : 'delete'](Number(turn));
  }
  sheet.close();
  return change(async () => {
    for (const [id, turns] of marks) await store.update('transactions', id, { prepaid: [...turns] });
  }, '선결제를 반영했습니다.');
}

const itemRow = (t) => `<li><button class="item" data-act="edit" data-id="${t.id}">
  ${icon(t.category)}
  <span class="what"><b class="${t.type}">${t.type === 'income' ? '+' : '-'}${won(t.amount)}</b>
    <small>${esc([t.memo || t.sub || t.category, methodName(t.method_id), t.author].filter(Boolean).join(' · '))}</small></span>
  ${t.count > 1 ? `<span class="tag">할부 ${t.turn}/${t.count}</span>` : ''}${t.type === 'saving' || t.type === 'repay' ? `<span class="tag">${TYPE_LABEL[t.type]}</span>` : ''}
</button></li>`;

function viewList(s) {
  const cash = cashLeft(s, db.methods, db.charges, month);
  const days = unique(s.rows.map((t) => t.date)).sort().reverse();
  const list = days.map((day) => {
    const rows = s.rows.filter((t) => t.date === day);
    const spent = sum(rows.filter((t) => t.type === 'expense'));
    return `<section class="day">
      <h2><span>${Number(day.slice(8))}일 ${weekday(day)}요일</span><span>${spent ? `${won(spent)} 지출` : ''}</span></h2>
      <ul>${rows.map(itemRow).join('')}</ul>
    </section>`;
  }).join('');
  return block('', `${hero(`${monthNo(month)}월에 쓴 돈`, s.expense)}
      ${lines([['수입', `+${won(s.income)}`, 'income'], ['저축', won(s.saving)], ...(s.repay ? [['대출 상환', won(s.repay)]] : []), ...(cash.charged ? [['지역화폐 충전', won(cash.charged)]] : []), ['남은 돈', won(cash.left), cash.left < 0 ? 'minus' : '']])}
      ${viewBills()}`)
    + block('', list || '<p class="empty">이 달의 기록이 없습니다. 아래 "기록하기"를 눌러 첫 항목을 남겨 보세요.</p>');
}

// 도넛과 대분류 목록. 고정지출은 따로 보여 준다
function viewCategories(variable) {
  const groups = groupSum(variable, (t) => t.category);
  if (!groups.length) return '<p class="empty">고정지출을 뺀 지출이 없습니다.</p>';
  const total = sum(groups);
  const color = (i) => COLORS[Math.min(i, COLORS.length - 1)];
  // 여섯 번째부터는 회색 한 조각으로 묶는다
  const slices = groups.length > COLORS.length
    ? [...groups.slice(0, 5), { name: '그 밖', amount: sum(groups.slice(5)) }] : groups;
  let start = 0;
  const stops = slices.map((g, i) => {
    const from = start;
    start += (g.amount / total) * 100;
    return `${color(i)} ${from}% ${start}%`;
  });
  return `<div class="donut-row">
      <div class="donut" role="img" aria-label="대분류별 지출 비율" style="background:conic-gradient(${stops.join(',')})"></div>
      <ul class="legend">${slices.map((g, i) => `<li><i style="background:${color(i)}"></i>${esc(g.name)}</li>`).join('')}</ul>
    </div>
    ${groups.map((g, i) => `<details class="cat"${g.name === focusCat ? ' open' : ''}><summary>${icon(g.name, color(i))}
      <span class="what"><b>${esc(g.name)}</b><small>${Math.round((g.amount / total) * 100)}% · ${won(g.amount)}</small></span></summary>
      ${lines(groupSum(variable.filter((t) => t.category === g.name), (t) => t.sub || '기타').map((x) => [esc(x.name), won(x.amount)]))}
    </details>`).join('')}`;
}

// 지난 날 가운데 고정지출 말고는 쓰지 않은 날 수
function freeDays(variable) {
  const today = toDate(new Date());
  const now = monthOf(today);
  const passed = month < now ? daysIn(month) : month > now ? 0 : Number(today.slice(8));
  const used = new Set(variable.filter((t) => t.date <= today).map((t) => t.date)).size;
  return passed ? `안 쓴 날 ${passed - used}일` : '';
}

// 날짜별 지출(고정지출 제외). 많이 쓴 날일수록 진하게, 누르면 그날 내역
function viewCalendar(variable) {
  const spent = new Map();
  for (const t of variable) spent.set(t.date, (spent.get(t.date) || 0) + Number(t.amount));
  const max = Math.max(1, ...spent.values());
  const today = toDate(new Date());
  const blank = new Date(`${month}-01T00:00`).getDay();
  const cells = Array.from({ length: daysIn(month) }, (_, i) => {
    const date = `${month}-${pad(i + 1)}`;
    const amount = spent.get(date);
    const level = !amount ? '' : amount > max * 0.66 ? 'l3' : amount > max * 0.33 ? 'l2' : 'l1';
    const cls = [date === today ? 'today' : '', date > today ? 'future' : '', level].filter(Boolean).join(' ');
    const short = amount ? `${(amount / 10000).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}만` : '';
    return `<li class="${cls}"><button data-act="day" data-date="${date}" aria-label="${i + 1}일 ${amount ? `${won(amount)} 지출` : '지출 없음'}"><b>${i + 1}</b><small>${short}</small></button></li>`;
  });
  return `<ol class="calendar">${[...'일월화수목금토'].map((d) => `<li class="head">${d}</li>`).join('')}${'<li></li>'.repeat(blank)}${cells.join('')}</ol>`;
}

// 달력에서 고른 날의 내역
function openDay(date) {
  const rows = db.spread.filter((t) => t.date === date);
  openSheet(`<div class="day-sheet">
    ${sheetHead(`${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일 ${weekday(date)}요일`)}
    ${rows.length ? `<ul>${rows.map(itemRow).join('')}</ul>` : '<p class="empty">이 날은 기록이 없습니다.</p>'}
    <div class="actions"><button type="button" class="primary" data-act="add-on" data-date="${date}">이 날짜에 기록하기</button></div>
  </div>`);
}

function viewYear() {
  const year = month.slice(0, 4);
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = `${year}-${pad(i + 1)}`;
    return { m, ...monthSummary(db.spread, m) };
  });
  const max = Math.max(1, ...months.flatMap((x) => [x.income, x.expense, x.saving]));
  const total = (key) => months.reduce((a, x) => a + x[key], 0);
  return block(`${year}년 한눈에`, `<p class="key"><i class="income"></i>수입 <i class="saving"></i>저축 <i class="expense"></i>지출</p>
    <div class="chart">${months.map((x) => `<div title="${monthLabel(x.m)} 수입 ${won(x.income)}, 저축 ${won(x.saving)}, 지출 ${won(x.expense)}">
      <div class="cols">${['income', 'saving', 'expense'].map((k) => `<i class="${k}" style="height:${(x[k] / max) * 100}%"></i>`).join('')}</div>
      <span>${monthNo(x.m)}</span></div>`).join('')}</div>
    ${lines([['총 수입', won(total('income'))], ['총 저축', won(total('saving'))], ...(total('repay') ? [['총 상환', won(total('repay'))]] : []), ['총 지출', won(total('expense'))]])}`);
}

// 월 선택 창: 열두 달을 지출과 함께 보여 주고, 아래에서 그해 통계로 넘어간다
function openMonthPicker(year) {
  const now = monthOf(toDate(new Date()));
  const cells = Array.from({ length: 12 }, (_, i) => {
    const m = `${year}-${pad(i + 1)}`;
    const { expense } = monthSummary(db.spread, m);
    const short = expense ? `${(expense / 10000).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}만` : '';
    return `<li><button type="button" data-act="go-month" data-month="${m}"${m === month ? ' aria-current="true"' : ''}${m === now ? ' class="now"' : ''}
      aria-label="${monthLabel(m)} ${expense ? `${won(expense)} 지출` : '지출 없음'}"><b>${i + 1}월</b><small>${short}</small></button></li>`;
  });
  openSheet(`<div class="month-sheet">
    ${sheetHead('월 선택')}
    <div class="year-step">
      <button type="button" data-act="pick-year" data-year="${year - 1}" aria-label="이전 해">‹</button>
      <strong>${year}년</strong>
      <button type="button" data-act="pick-year" data-year="${year + 1}" aria-label="다음 해">›</button>
    </div>
    <ol class="months">${cells.join('')}</ol>
    <div class="actions"><button type="button" class="primary" data-act="year-stats" data-year="${year}">${year}년 통계 보기</button></div>
  </div>`);
}

// 연간 통계: 합계와 그래프, 아래에 달마다의 금액. 달을 누르면 그 달 홈으로 간다
function viewYearPage() {
  const year = month.slice(0, 4);
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = `${year}-${pad(i + 1)}`;
    return { m, ...monthSummary(db.spread, m) };
  });
  const spent = sum(months.map((x) => ({ amount: x.expense })));
  return block('', hero(`${year}년에 쓴 돈`, spent))
    + viewYear()
    + block('월별', `<ul class="year-list">${months.map((x) => `<li><button data-act="go-month" data-month="${x.m}">
        <b>${monthNo(x.m)}월</b><strong>${won(x.expense)}</strong><small>수입 ${won(x.income)} · 저축 ${won(x.saving)}</small></button></li>`).join('')}</ul>`);
}

// 이 달의 적금·저축: 종류별 합계와 내역
function viewSaving(s) {
  const rows = s.rows.filter((t) => t.type === 'saving').sort((a, b) => a.date.localeCompare(b.date));
  const body = rows.length
    ? `${bars(groupSum(rows, (t) => t.sub || t.category), '')}<ul>${rows.map(itemRow).join('')}</ul>`
    : '<p class="empty">이 달의 적금·저축이 없습니다.</p>';
  return `<div id="saving">${block('적금·저축', body, won(s.saving))}</div>`;
}

function viewStats(s) {
  const expense = s.rows.filter((t) => t.type === 'expense');
  const variable = expense.filter((t) => t.category !== FIXED);
  const before = monthSummary(db.spread, addMonths(month, -1)).expense;
  const diff = s.expense - before;
  const note = before && diff ? `지난달 전체보다 ${won(Math.abs(diff))} ${diff > 0 ? '더' : '덜'} 썼어요` : '';
  return block('', `${hero(`${monthNo(month)}월에 쓴 돈`, s.expense, note)}
      <dl class="trio">${[['수입', s.income, 'income'], ['고정지출', s.fixed], ['비고정지출', s.variable]].map(([k, v, cls]) => `<div><dt>${k}</dt><dd class="${cls || ''}">${won(v)}</dd></div>`).join('')}</dl>`)
    + block('카테고리별 소비', viewCategories(variable), won(s.variable))
    + block('소비 달력', `${viewCalendar(variable)}<p class="hint">고정지출은 뺀 금액입니다.</p>`, freeDays(variable))
    + block('고정지출', bars(groupSum(expense.filter((t) => t.category === FIXED), (t) => t.sub), '이 달의 고정지출이 없습니다.'), won(s.fixed))
    + viewSaving(s)
    + block('지출 방법별', bars(groupSum(s.rows.filter((t) => t.type !== 'income'), (t) => methodName(t.method_id)), '지출 기록이 없습니다.'))

    + block('저축률', `<p class="big">${s.savingRate === null ? '수입을 적으면 계산합니다' : `${s.savingRate}%`}</p>`)
    + viewYear();
}

function viewBudget(s) {
  const actual = new Map(groupSum(s.rows, (t) => t.category).map((c) => [c.name, c.amount]));
  const goals = new Map(db.budgets.map((b) => [b.category, b]));
  const names = unique(TYPES.flatMap(majors));
  // 목표를 정한 분류를 위로 올린다
  const sorted = [...names].sort((a, b) => goals.has(b) - goals.has(a));
  return block('목표 정하기', `<p class="hint">지출은 넘지 않을 금액, 수입과 저축은 채울 금액입니다. 매달 같은 목표가 적용됩니다.</p>
    <form data-form="budget" class="inline">
      <select name="category" aria-label="대분류">${names.map((n) => option(n, n)).join('')}</select>
      <input name="amount" type="number" min="0" step="1" inputmode="numeric" placeholder="금액 (0은 삭제)" aria-label="목표 금액" required>
      <button class="primary">저장</button>
    </form>`)
    + block(`${monthNo(month)}월 진행 상황`, `<ul class="goals">${sorted.map((name) => {
      const goal = goals.get(name);
      const used = actual.get(name) || 0;
      const over = goal && majors('expense').includes(name) && used > goal.amount;
      return `<li>${icon(name)}<div class="what"><b>${esc(name)}</b>
        <small>${won(used)}${goal ? ` / ${won(goal.amount)} (${Math.round((used / goal.amount) * 100)}%)` : ''}</small>
        ${goal ? `<div class="gauge${over ? ' over' : ''}"><i style="width:${Math.min(100, (used / goal.amount) * 100)}%"></i></div>` : ''}
        ${over ? `<small class="minus">${won(used - goal.amount)} 초과</small>` : ''}</div></li>`;
    }).join('')}</ul>`);
}

const balanceText = (x) => (x.balance === null ? '기록 없음' : won(x.balance));

// 올해의 달별 자산과 대출. 아직 오지 않은 달은 비워 둔다
function viewTrend() {
  const year = month.slice(0, 4);
  const last = [month, monthOf(toDate(new Date()))].sort()[1];
  const points = Array.from({ length: 12 }, (_, i) => {
    const m = `${year}-${pad(i + 1)}`;
    const w = m <= last ? worth(db, m) : { owned: 0, debt: 0, net: 0 };
    return { m, owned: w.owned, debt: w.debt, net: w.net };
  });
  const max = Math.max(1, ...points.flatMap((p) => [p.owned, p.debt]));
  return block(`${year}년 흐름`, `<p class="key"><i class="income"></i>자산 <i class="expense"></i>대출</p>
    <div class="chart">${points.map((p) => `<div title="${monthLabel(p.m)} 자산 ${won(p.owned)}, 대출 ${won(p.debt)}, 순자산 ${won(p.net)}">
      <div class="cols"><i class="income" style="height:${(p.owned / max) * 100}%"></i><i class="expense" style="height:${(p.debt / max) * 100}%"></i></div>
      <span>${monthNo(p.m)}</span></div>`).join('')}</div>`);
}

function viewAssets() {
  const w = worth(db, month);
  const top = block('', `${hero('순자산 (자산 - 대출)', w.net)}
    ${lines([['총 자산', won(w.owned)], ['대출 잔액', won(w.debt)], ['유동자산', won(w.liquid)], ['비유동자산', won(w.locked)]])}`);
  if (!w.assets.length) {
    return `${top}${block('', '<p class="empty">아직 적은 자산이 없습니다. "자산 추가"로 예금, 청약, 보증금 같은 항목을 남겨 보세요.</p>')}`;
  }
  const names = unique([...ASSET_CATEGORIES, ...w.assets.map((a) => a.category)]);
  const groups = names.map((name) => {
    const rows = w.assets.filter((a) => a.category === name);
    if (!rows.length) return '';
    return `<section class="day"><h2><span>${esc(name)}</span><span>${won(sum(rows.map((a) => ({ amount: a.balance || 0 }))))}</span></h2>
      <ul>${rows.map((a) => `<li><button class="item" data-act="edit-asset" data-id="${a.id}">
        ${icon(name)}<span class="what"><b>${balanceText(a)}</b><small>${esc([a.name, a.memo].filter(Boolean).join(' · '))}</small></span></button></li>`).join('')}</ul></section>`;
  }).join('');
  return `${top}${block('', `<p class="hint">항목을 누르면 ${monthNo(month)}월 잔액을 적습니다. 새로 적기 전까지는 이전 금액이 이어집니다.</p>${groups}`)}${viewTrend()}`;
}

function viewLoans() {
  const w = worth(db, month);
  const count = w.loans.filter((l) => l.balance > 0).length;
  const top = block('', `${hero('남은 대출', w.debt)}
    ${lines([['월 납입액', won(w.monthly)], ['평균 금리', w.rate === null ? '-' : `${w.rate}%`], ['대출 수', `${count}건`]])}`);
  if (!w.loans.length) {
    return `${top}${block('', '<p class="empty">아직 적은 대출이 없습니다. "대출 추가"로 잔액과 금리, 납입일을 남겨 보세요.</p>')}`;
  }
  const rows = [...w.loans].sort((a, b) => (b.balance || 0) - (a.balance || 0));
  return top + rows.map((l) => {
    const principal = Number(l.principal);
    const paid = principal && l.balance !== null ? Math.max(0, Math.min(100, Math.round(((principal - l.balance) / principal) * 100))) : null;
    const facts = [
      ['금리', `${Number(l.rate)}% ${l.rate_type}`],
      ['납입', [l.pay_day ? `매월 ${l.pay_day}일` : '', Number(l.monthly) ? won(l.monthly) : ''].filter(Boolean).join(', ')],
      ['상환 방법', l.repay],
      ['기간', l.start_date || l.end_date ? `${l.start_date || ''} ~ ${l.end_date || ''}` : ''],
      ['대출 목적', l.purpose],
      ['우대금리·메모', l.memo],
    ].filter(([, v]) => v);
    return block('', `<div class="hero small"><p>${esc([l.name, l.lender].filter(Boolean).join(' · '))}</p>
        <strong>${l.balance === 0 ? '상환 완료' : balanceText(l)}</strong></div>
      ${paid === null ? '' : `<div class="gauge"><i style="width:${paid}%"></i></div><p class="hint">처음 ${won(principal)} 중 ${paid}% 갚음</p>`}
      ${lines(facts.map(([k, v]) => [k, esc(v)]))}
      ${l.balance > 0 ? `<button class="soft" data-act="repay" data-id="${l.id}">상환 기록하기</button>` : ''}
      <button class="soft" data-act="edit-loan" data-id="${l.id}">잔액·정보 수정</button>`);
  }).join('');
}

function viewManage() {
  const del = (table, id) => `<button class="link" data-act="delete" data-table="${table}" data-id="${id}">삭제</button>`;
  const home = store.mode === 'cloud' ? store.home : null;
  const rules = [...db.recurring].sort((a, b) => a.day - b.day);
  const account = home
    ? block(esc(home.name), `<p>초대 코드 <button class="code" data-act="copy-code" aria-label="초대 코드 복사">${esc(home.invite_code)}</button></p>
        <p class="hint">코드를 누르면 복사됩니다. 코드를 받은 사람은 우리 가계부를 모두 보고 고칠 수 있으니 가족에게만 보내세요.</p>
        <button class="link" data-act="rename-home">가계부 이름 수정</button>
        <button class="invite" data-act="invite">초대 링크 보내기</button>
        <button class="link" data-act="password">비밀번호 변경</button>
        <button class="link" data-act="signout">로그아웃</button>`)
    : block('', '<p class="hint">지금은 이 기기에만 저장됩니다. 가족 연동은 README의 설정을 마치면 켜집니다.</p>');
  return account
    + block('결제일 관리', `<p class="hint">정한 날짜가 지나면 앱을 열 때 자동으로 기록됩니다.</p>
      <ul class="rows">${rules.map((r) => `<li>
        <span><b>${r.day}일 ${esc(r.name)}</b><small>${esc([r.category, r.sub, methodName(r.method_id)].filter(Boolean).join(' · '))}</small></span>
        <span class="end"><strong>${r.variable ? '매달 다름' : won(r.amount)}</strong><button class="link" data-act="edit-rule" data-id="${r.id}">수정</button>${del('recurring', r.id)}</span></li>`).join('')}</ul>
      <button class="soft" data-act="add-rule">고정 항목 추가</button>`, won(sum(rules.filter((r) => r.type === 'expense' && !r.variable))))
    + block('기능 설정', `<fieldset><legend>화면 테마</legend><div class="seg">${[['auto', '자동'], ['light', '라이트'], ['dark', '다크']].map(([value, label]) => `<label><input type="radio" name="theme" value="${value}"${(document.documentElement.dataset.themeChoice || 'light') === value ? ' checked' : ''}><span>${label}</span></label>`).join('')}</div></fieldset>
      <p class="hint">자동은 휴대폰의 화면 설정을 따릅니다.<br>이 기기에만 적용됩니다.</p>
      <label class="check toggle"><input type="checkbox" data-act="toggle-wallet"${store.useWallet ? ' checked' : ''}>지역화폐 사용</label>
      <p class="hint">끄면 홈의 지역화폐 칸과 지출 방법에서 숨깁니다. 기록은 지워지지 않고, 다시 켜면 그대로 보입니다.</p>`)
    + block('지출 방법', `<ul class="rows">${shownMethods().map((m) => `<li><span><b>${esc(m.name)}</b><small>${m.credit ? `매달 ${m.pay_day}일 결제, ${m.start_day > 1 ? `${m.start_day}일부터 다음 달 ${m.start_day - 1}일까지` : '1일부터 말일까지'}` : isWallet(m) ? `매달 ${won(m.charge_limit)}까지 충전, ${m.charge_bonus}% 적립` : '바로 결제'}</small></span>
        <span class="end">${m.credit || isWallet(m) ? `<button class="link" data-act="edit-method" data-id="${m.id}">수정</button>` : ''}${del('methods', m.id)}</span></li>`).join('')}</ul>
      <button class="soft" data-act="add-method">지출 방법 추가</button>`)
    + block('분류', `<dl class="groups">${TYPES.flatMap((type) => majors(type).map((major) => `<div><dt>${esc(major)}</dt><dd><ul class="chips">${db.categories.filter((c) => c.type === type && c.category === major).map((c) => `<li>${esc(c.name)}<button data-act="delete" data-table="categories" data-id="${c.id}" aria-label="${esc(c.name)} 삭제">×</button></li>`).join('')}</ul></dd></div>`)).join('')}</dl>
      <form data-form="category" class="inline">
        <select name="type" aria-label="구분">${TYPES.map((t) => option(t, TYPE_LABEL[t])).join('')}</select>
        <input name="category" list="major-list" placeholder="대분류" aria-label="대분류" required maxlength="20">
        <input name="name" placeholder="소분류" aria-label="소분류" required maxlength="20">
        <button class="primary">분류 추가</button>
      </form>
      <datalist id="major-list">${unique(db.categories.map((c) => c.category)).map((m) => option(m, m)).join('')}</datalist>
      <p class="hint">상환은 자산의 대출 목록에서 고르므로 분류를 따로 만들지 않습니다.</p>`)
    + block('엑셀로 내보내기', `<p class="hint">엑셀에서 바로 열 수 있는 CSV 파일을 받습니다.</p>
      <div class="inline">
        <button class="soft" data-act="export" data-range="month">${monthNo(month)}월만 받기</button>
        <button class="soft" data-act="export" data-range="all">전체 받기</button>
      </div>`);
}

/* ---------- 입력 창 ---------- */

const choices = (name, items, selected) => items.map(([value, label]) =>
  `<label><input type="radio" name="${name}" value="${esc(value)}"${value === selected ? ' checked' : ''}><span>${label}</span></label>`).join('');
const categoryChoices = (list, selected) =>
  choices('category', list.map((n) => [n, `${ICONS[n] ? `${ICONS[n]} ` : ''}${esc(n)}`]), selected)
    .replaceAll('type="radio"', 'type="radio" required');
const subChoices = (list, selected) => choices('sub', list.map((n) => [n, esc(n)]), selected);
const sheetHead = (title) =>
  `<div class="sheet-head"><h2>${title}</h2><button type="button" data-act="close" aria-label="닫기">×</button></div>`;
const sheetFoot = (table, id) => `<div class="actions"><button class="primary">저장</button>
  ${id ? `<button type="button" class="link danger" data-act="delete" data-table="${table}" data-id="${id}">삭제</button>` : ''}</div>`;

function openSheet(html) {
  sheet.innerHTML = html;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}

// 할부를 고르면 매달 나가는 금액을 보여 준다
function installmentNote(amount, count) {
  if (count < 2 || !amount) return '';
  const first = installmentShare(amount, count, 1);
  const rest = installmentShare(amount, count, 2);
  return `${first === rest ? `매달 ${won(rest)}씩` : `첫 달 ${won(first)}, 이후 ${won(rest)}씩`} 지출과 카드값에 들어갑니다.`;
}

// rule이 true면 고정 항목, 아니면 일반 기록. group을 주면 그 묶음의 고정지출로 연다
function openEntry(entry, rule = false, date = '', group = '') {
  const today = toDate(new Date());
  const lastMethod = localStorage.getItem(METHOD_KEY);
  const t = entry || {
    type: 'expense',
    category: rule || group ? FIXED : '', // 새 기록의 분류는 직접 고른다
    day: { 15: 15, end: 31 }[group] || 1,
    pay_group: group,
    date: date || (monthOf(today) === month ? today : `${month}-01`),
    method_id: !rule && shownMethods().some((m) => m.id === lastMethod) ? lastMethod : '',
  };
  // 분류를 지운 뒤에도 옛 기록의 분류는 그대로 보여 준다
  const keep = (list, value) => (value && !list.includes(value) ? [...list, value] : list);
  const categories = t.type === 'repay' ? [] : keep(majors(t.type), t.category);
  const category = categories.includes(t.category) ? t.category : '';
  const subList = t.type === 'repay' ? [] : keep(subs(t.type, category), t.sub);
  const loanChoices = db.loans.map((l) => {
    const left = loanBalance(db.balances, db.transactions.filter((x) => x.id !== entry?.id), l.id, monthOf(t.date || today));
    return [l.id, `${esc(l.name)}${left === null ? '' : ` <small>남은 ${won(left)}</small>`}`];
  });
  openSheet(`
    <form data-form="${rule ? 'rule' : 'entry'}" data-id="${entry?.id || ''}"${entry?.pay_group || group ? ' data-picked="1"' : ''}>
      ${sheetHead(rule ? `고정 항목 ${entry ? '수정' : '추가'}` : entry?.id ? '기록 수정' : entry && !entry.fresh ? '복사해서 기록하기' : '기록하기')}
      <fieldset class="seg"><legend class="sr">구분</legend>${choices('type', (rule ? TYPES : ENTRY_TYPES).map((v) => [v, TYPE_LABEL[v]]), t.type)}</fieldset>
      <label class="money"><span class="sr">금액</span>
        <input name="amount" type="text" inputmode="numeric" autocomplete="off" placeholder="0" value="${t.amount ? Number(t.amount).toLocaleString('ko-KR') : ''}"${rule && t.variable ? '' : ' required'} autofocus><b>원</b></label>
      ${rule ? `<div class="fixed-field"><label class="check"><input type="checkbox" name="variable"${t.variable ? ' checked' : ''}>금액이 매달 달라요</label>
        <p class="hint">체크하면 금액은 비워 두어도 됩니다. 매달 금액을 넣으면 기록됩니다.</p></div>` : ''}
      ${rule ? '' : `<fieldset class="loan-field"><legend>어느 대출을 갚나요</legend>${loanChoices.length
    ? `<div class="choices">${choices('loan_id', loanChoices, t.loan_id || (loanChoices.length === 1 ? loanChoices[0][0] : ''))}</div>`
    : '<p class="hint">아직 적은 대출이 없습니다. 자산의 대출 탭에서 먼저 추가해 주세요.</p>'}</fieldset>`}
      <fieldset class="cat-field"><legend>대분류</legend><div class="choices" data-slot="category">${categoryChoices(categories, category)}</div></fieldset>
      <fieldset class="cat-field"><legend>소분류</legend><div class="choices" data-slot="sub">${subChoices(subList, t.sub)}</div></fieldset>
      <fieldset class="fixed-field"><legend>어느 월급에서 나가나요</legend><div class="choices">${choices('pay_group', PAY_GROUPS, payGroup(rule ? t : { pay_group: t.pay_group, date: t.date }))}</div></fieldset>
      ${!rule && !entry?.id ? `<fieldset class="fixed-field"><legend>다음 달에도 나가나요</legend><div class="choices">${choices('repeat', [['', '이번만'], ['same', '매달 같은 금액'], ['wait', '매달 입력 대기']], '')}</div>
        <p class="hint">입력 대기는 금액이 매달 다를 때 고릅니다. 아직 금액을 모르면 비워 두고 저장하세요.</p></fieldset>` : ''}
      ${rule
        ? `<label>내용<input name="name" value="${esc(t.name)}" placeholder="예: 아파트 관리비" required maxlength="40"></label><label>결제일 (매달 며칠, 31은 말일)<input name="day" type="number" min="1" max="31" value="${t.day}" required></label>`
        :`<label>내용<input name="memo" value="${esc(t.memo)}" maxlength="60" placeholder="비워 두면 소분류나 대출 이름으로 표시"></label>
           <label>날짜<input name="date" type="date" value="${t.date}" required></label>`}
      ${rule ? '' : `<fieldset class="loan-field"><legend>지출 방법</legend>${cashMethod()
    ? `<div class="choices"><label><input type="radio" name="repay_method" checked><span>${esc(cashMethod().name)}</span></label></div>`
    : '<p class="hint">지출 방법에 "현금"이 없어 지출 방법 없이 저장합니다.</p>'}</fieldset>`}
      <fieldset class="cat-field"><legend>지출 방법</legend><div class="choices">${[{ id: '', name: '선택 안 함' }, ...shownMethods(t.method_id)].map((m) => `<label><input type="radio" name="method_id" value="${esc(m.id)}"${m.credit ? ' data-credit' : ''}${m.id === (t.method_id || '') ? ' checked' : ''}><span>${esc(m.name)}</span></label>`).join('')}</div></fieldset>
      ${rule ? '' : `<div class="installment-field"><label>할부 (무이자)<select name="installments">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24].map((n) => `<option value="${n}"${n === (Number(t.installments) || 1) ? ' selected' : ''}>${n === 1 ? '일시불' : `${n}개월`}</option>`).join('')}</select></label>
        <p class="hint" data-slot="installment">${installmentNote(Number(t.amount), Number(t.installments))}</p></div>`}


      ${!rule && entry?.id ? `<button type="button" class="soft" data-act="copy" data-id="${entry.id}">이 내역 복사해서 새로 등록</button>` : ''}
      ${sheetFoot(rule ? 'recurring' : 'transactions', entry?.id)}
    </form>`);
}

function openMethod(method) {
  const m = { credit: true, start_day: 1, pay_day: 15, name: '', charge_limit: 0, charge_bonus: 0, ...method };
  openSheet(`
    <form data-form="method" data-id="${method?.id || ''}">
      ${sheetHead(method ? '지출 방법 수정' : '지출 방법 추가')}
      <label>이름<input name="name" value="${esc(m.name)}" required maxlength="20" autofocus></label>
      <label class="check"><input type="checkbox" name="credit"${m.credit ? ' checked' : ''}>신용카드 (결제일에 모아서 결제)</label>
      <div class="pair credit-field">
        <label>이용 시작일<input name="start_day" type="number" min="1" max="28" value="${m.start_day}" required></label>
        <label>결제일<input name="pay_day" type="number" min="1" max="31" value="${m.pay_day}" required></label>
      </div>
      <div class="pair charge-field">
        <label>월 충전 한도 (충전식만)<input name="charge_limit" type="number" min="0" inputmode="numeric" value="${m.charge_limit || 0}"></label>
        <label>충전 적립 (%)<input name="charge_bonus" type="number" min="0" max="100" value="${m.charge_bonus || 0}"></label>
      </div>
      ${sheetFoot()}
    </form>`);
}

// 자산과 대출의 입력 창. 잔액은 화면에서 고른 달에 저장한다
function openHolding(table, item) {
  const loan = table === 'loans';
  const x = item || {};
  const key = loan ? 'loan_id' : 'asset_id';
  const balance = item ? worth(db, month)[table].find((r) => r.id === item.id).balance : null;
  const text = (name, label, extra = '') => `<label>${label}<input name="${name}" value="${esc(x[name])}" ${extra}></label>`;
  const number = (name, label, extra = '') => `<label>${label}<input name="${name}" type="number" min="0" inputmode="numeric" value="${esc(x[name] || '')}" ${extra}></label>`;
  const select = (name, label, values) => `<label>${label}<select name="${name}">${unique([...values, x[name]].filter(Boolean)).map((v) => option(v, v, x[name])).join('')}</select></label>`;
  const balanceField = `<label>${monthNo(month)}월 ${loan ? '남은 금액' : '잔액'}<input name="balance" type="number" min="0" step="1" inputmode="numeric" value="${balance ?? ''}"${item ? '' : ' required'}></label>`;
  const fields = loan
    ? `${text('name', '대출명', 'required maxlength="40" autofocus')}
      <div class="pair">${text('lender', '금융기관', 'maxlength="30"')}${text('purpose', '대출 목적', 'maxlength="40"')}</div>
      <div class="pair">${number('principal', '처음 빌린 금액', 'step="1"')}${balanceField}</div>
      <div class="pair"><label>금리 (연 %)<input name="rate" type="number" min="0" max="100" step="0.01" inputmode="decimal" placeholder="예: 4.25" value="${esc(x.rate || '')}"></label>${select('rate_type', '금리 종류', ['변동', '고정', '혼합'])}</div>
      <div class="pair">${number('pay_day', '납입일 (매월)', 'step="1" min="1" max="31"')}${number('monthly', '월 납입액', 'step="1"')}</div>
      ${select('repay', '상환 방법', ['만기상환', '원리금균등', '원금균등'])}
      <div class="pair">${text('start_date', '시작일', 'type="date"')}${text('end_date', '만기일', 'type="date"')}</div>
      ${text('memo', '우대금리 조건·메모', 'maxlength="100"')}`
    : `${select('category', '종류', ASSET_CATEGORIES)}
      ${text('name', '이름', 'placeholder="예: 비상금 통장" required maxlength="40" autofocus')}
      ${balanceField}
      ${text('memo', '메모 (만기일, 이자 등)', 'maxlength="60"')}`;
  openSheet(`
    <form data-form="holding" data-id="${item?.id || ''}" data-table="${table}" data-key="${key}">
      ${sheetHead(`${loan ? '대출' : '자산'} ${item ? '수정' : '추가'}`)}
      ${fields}
      ${sheetFoot(table, item?.id)}
    </form>`);
}

function saveHolding(form, data) {
  const { id, table, key } = form.dataset;
  const trim = (v) => (v || '').trim();
  const row = table === 'loans'
    ? {
      name: trim(data.name), lender: trim(data.lender), purpose: trim(data.purpose), memo: trim(data.memo),
      principal: Number(data.principal), rate: Number(data.rate), rate_type: data.rate_type, repay: data.repay,
      pay_day: Number(data.pay_day) || null, monthly: Number(data.monthly),
      start_date: data.start_date || null, end_date: data.end_date || null,
    }
    : { category: data.category, name: trim(data.name), memo: trim(data.memo) };
  const at = month;
  const entered = (owner) => (table === 'loans' ? loanBase(data.balance, db.transactions, owner, at) : Number(data.balance));
  sheet.close();
  return change(async () => {
    let owner = id;
    if (owner) await store.update(table, owner, row);
    else owner = await store.insert(table, row);
    if (data.balance === '') return;
    const old = db.balances.find((b) => b[key] === owner && b.month === at);
    if (old) await store.update('balances', old.id, { amount: entered(owner) });
    else await store.insert('balances', { [key]: owner, month: at, amount: entered(owner) });
  }, '저장했습니다.');
}

function download(name, text) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/* ---------- 이벤트 ---------- */

document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-act]');
  if (!el) return;
  const { act, id, table } = el.dataset;
  if (act === 'section') { section = el.dataset.section; tab = SECTIONS[section].tabs[0][0]; render(); scrollTo(0, 0); }
  if (act === 'tab') { tab = el.dataset.tab; render(); scrollTo(0, 0); }
  if (act === 'analyze') {
    section = 'spend'; tab = 'stats'; focusCat = el.dataset.cat || '';
    render(); scrollTo(0, 0);
    app.querySelector('details.cat[open]')?.scrollIntoView({ block: 'center' });
    if (el.dataset.to === 'saving') app.querySelector('#saving').scrollIntoView();
    focusCat = '';
  }
  if (act === 'day') openDay(el.dataset.date);
  if (act === 'prepay') { billsOpen = true; openPrepay(id, el.dataset.month); }
  if (act === 'pick-all' || act === 'pick-day') {
    const boxes = [...(act === 'pick-all' ? el.form : el.closest('fieldset')).querySelectorAll('[name="paid"]')];
    const on = boxes.some((b) => !b.checked);
    for (const b of boxes) b.checked = on;
    showPrepay(el.closest('form'));
  }
  if (act === 'wallet') openWallet(db.methods.find((m) => m.id === id));
  if (act === 'charge') openCharge(db.methods.find((m) => m.id === id));
  if (act === 'pending') openPending(db.recurring.find((r) => r.id === id));
  if (act === 'variable-budget') openVariableBudget();
  if (act === 'copy') {
    // 고정 항목 연결과 선결제 표시는 빼고, 날짜는 오늘로
    const { type, category, sub, amount, method_id, memo, tag, installments, pay_group, loan_id } = db.transactions.find((t) => t.id === id);
    openEntry({ type, category, sub, amount, method_id, memo, tag, installments, pay_group, loan_id, date: toDate(new Date()) });
  }
  if (act === 'adjust') openAdjust(db.methods.find((m) => m.id === id));
  if (act === 'fixed-tab') { fixedTab = fixedTab === el.dataset.group ? '' : el.dataset.group; render(); }
  if (act === 'add-fixed') openEntry(null, true, '', fixedTab);
  if (act === 'edit-rule') openEntry(db.recurring.find((r) => r.id === id), true);
  if (act === 'add-on') openEntry(null, false, el.dataset.date);
  if (act === 'month') { month = addMonths(month, Number(el.dataset.step)); render(); }
  if (act === 'pick-month') openMonthPicker(Number(month.slice(0, 4)));
  if (act === 'pick-year') openMonthPicker(Number(el.dataset.year));
  if (act === 'go-month') {
    month = el.dataset.month;
    if (section === 'year') { section = 'home'; tab = 'home'; }
    sheet.close(); render(); scrollTo(0, 0);
  }
  if (act === 'year-stats') {
    month = `${el.dataset.year}-${month.slice(5)}`;
    section = 'year'; tab = 'year';
    sheet.close(); render(); scrollTo(0, 0);
  }
  if (act === 'add') openEntry();
  if (act === 'repay') {
    const today = toDate(new Date());
    openEntry({ fresh: true, type: 'repay', loan_id: id, date: monthOf(today) === month ? today : `${month}-01` });
  }
  if (act === 'add-rule') openEntry(null, true);
  if (act === 'add-method') openMethod();
  if (act === 'edit-method') openMethod(db.methods.find((m) => m.id === id));
  if (act === 'edit') openEntry(db.transactions.find((t) => t.id === id));
  if (act === 'add-asset') openHolding('assets');
  if (act === 'add-loan') openHolding('loans');
  if (act === 'edit-asset') openHolding('assets', db.assets.find((a) => a.id === id));
  if (act === 'edit-loan') openHolding('loans', db.loans.find((l) => l.id === id));
  if (act === 'close') sheet.close();
  if (act === 'delete' && confirm('삭제할까요? 되돌릴 수 없습니다.')) {
    sheet.close();
    change(() => store.remove(table, id), '삭제했습니다.');
  }
  if (act === 'password') openPassword();
  if (act === 'invite') openInvite();
  if (act === 'rename-home') openRename();
  if (act === 'toggle-wallet') {
    const on = el.checked;
    run(async () => {
      try { await store.setUseWallet(on); } finally { render(); }
    }, on ? '지역화폐를 켰습니다.' : '지역화폐를 껐습니다.');
  }
  if (act === 'copy-code') copyText(store.home.invite_code, '초대 코드를 복사했습니다.');
  if (act === 'copy-invite') { sheet.close(); copyText(inviteText(), '초대 링크를 복사했습니다.'); }
  if (act === 'share-invite') {
    // 공유 창을 그냥 닫은 것은 오류가 아니다
    navigator.share({ text: inviteText() }).catch((error) => { if (error.name !== 'AbortError') toast('보내지 못했습니다. 링크를 복사해 주세요.'); });
  }
  if (act === 'signout') run(async () => { await store.signOut(); localStorage.removeItem(HOME_NAME_KEY); location.reload(); });
  if (act === 'export') {
    const all = el.dataset.range === 'all';
    const rows = all ? db.transactions : monthSummary(db.transactions, month).rows;
    download(`가계부_${all ? '전체' : month}.csv`, toCsv(rows, db.methods));
  }
});

// 금액에 천 단위 쉼표를 붙인다
document.addEventListener('input', (event) => {
  const el = event.target;
  if (el.name !== 'amount' || el.type !== 'text') return;
  const digits = el.value.replace(/\D/g, '').slice(0, 12);
  el.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
  if (el.form?.dataset.form === 'charge') showCharge(el.form);
  if (el.form?.dataset.form === 'adjust') el.form.querySelector('[data-slot="adjust"]').textContent = adjustNote(adjustDiff(el.form));
  if (el.form?.elements.installments) showInstallment(el.form);
});

function showInstallment(form) {
  const amount = Number(form.elements.amount.value.replace(/\D/g, ''));
  form.querySelector('[data-slot="installment"]').textContent = installmentNote(amount, Number(form.elements.installments.value));
}

// 구분이나 대분류를 바꾸면 아래 선택지를 맞춘다
document.addEventListener('change', (event) => {
  const el = event.target;
  const form = el.form;
  if (el.name === 'theme') return setTheme(el.value);
  if (form?.dataset.form === 'prepay') {
    // 남은 할부를 고르면 이번 회차도 함께 고른다
    if (el.name === 'rest' && el.checked) el.closest('label').previousElementSibling.querySelector('input').checked = true;
    return showPrepay(form);
  }
  if (form?.dataset.form === 'charge') return showCharge(form);
  if (!form || !['entry', 'rule'].includes(form.dataset.form)) return;
  // 금액이 매달 다른 고정 항목은 금액 없이 저장할 수 있다
  if (form.dataset.form === 'rule' && ['variable', 'category', 'type'].includes(el.name)) {
    queueMicrotask(() => {
      form.elements.amount.required = !(form.elements.variable.checked && form.elements.category.value === FIXED);
    });
  }
  // 입력 대기로 등록하면 금액 없이 저장할 수 있다
  if (form.dataset.form === 'entry' && form.elements.repeat && ['repeat', 'category', 'type'].includes(el.name)) {
    queueMicrotask(() => {
      form.elements.amount.required = !(form.elements.repeat.value === 'wait' && form.elements.category.value === FIXED);
    });
  }
  // 묶음을 직접 고르기 전까지는 날짜를 따라 바뀐다
  if (el.name === 'pay_group') form.dataset.picked = '1';
  if (['date', 'day'].includes(el.name) && el.value && !form.dataset.picked) {
    form.elements.pay_group.value = payGroup(el.name === 'day' ? { day: el.value } : { date: el.value });
  }
  if (el.name === 'installments') showInstallment(form);
  if (!['type', 'category'].includes(el.name)) return;
  const type = form.elements.type.value;
  // 대분류가 하나뿐인 구분(수입, 저축)은 바로 골라 준다
  const only = majors(type).length === 1 ? majors(type)[0] : '';
  const category = el.name === 'type' ? only : el.value;
  if (el.name === 'type') form.querySelector('[data-slot="category"]').innerHTML = categoryChoices(majors(type), category);
  const list = subs(type, category);
  form.querySelector('[data-slot="sub"]').innerHTML = subChoices(list, '');
});

document.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  const data = Object.fromEntries(new FormData(form));
  const kind = form.dataset.form;
  const { id } = form.dataset;
  const save = (table, row) => (id ? store.update(table, id, row) : store.insert(table, row));

  if (kind === 'auth') return authSubmit(data, event.submitter?.value);
  if (kind === 'password') return savePassword(data);
  if (kind === 'rename') {
    const name = data.name.trim();
    if (!name) return toast('이름을 적어 주세요.');
    sheet.close();
    return run(async () => { await store.renameHome(name); localStorage.setItem(HOME_NAME_KEY, name); render(); }, '이름을 바꿨습니다.');
  }
  if (kind === 'home') return homeSubmit(data, event.submitter?.value);
  if (kind === 'holding') return saveHolding(form, data);
  if (kind === 'prepay') return savePrepay(form);
  if (kind === 'charge') return saveCharge(form, data);
  if (kind === 'pending') return savePending(form, data);
  if (kind === 'adjust') return saveAdjust(form);

  if (kind === 'method') {
    sheet.close();
    return change(() => save('methods', {
      name: data.name.trim(), credit: data.credit === 'on',
      start_day: Number(data.start_day), pay_day: Number(data.pay_day),
      charge_limit: data.credit === 'on' ? 0 : Number(data.charge_limit), charge_bonus: data.credit === 'on' ? 0 : Number(data.charge_bonus),
    }), '저장했습니다.');
  }
  if (kind === 'category') {
    const row = { type: data.type, category: data.category.trim(), name: data.name.trim() };
    if (db.categories.some((c) => c.type === row.type && c.category === row.category && c.name === row.name)) {
      return toast('이미 있는 분류입니다.');
    }
    // 같은 대분류 이름을 두 구분에 쓰면 목표가 섞인다
    if (db.categories.some((c) => c.category === row.category && c.type !== row.type)) {
      return toast('다른 구분에서 이미 쓰는 대분류 이름입니다.');
    }
    return change(() => store.insert('categories', row), '분류를 추가했습니다.');
  }
  if (kind === 'budget') {
    const old = db.budgets.find((b) => b.category === data.category);
    const amount = Number(data.amount.replace(/\D/g, ''));
    sheet.close();
    if (!amount) return old ? change(() => store.remove('budgets', old.id), '목표를 삭제했습니다.') : undefined;
    return change(() => (old
      ? store.update('budgets', old.id, { amount })
      : store.insert('budgets', { category: data.category, amount })), '목표를 저장했습니다.');
  }

  const base = {
    type: data.type, amount: Number(data.amount.replace(/\D/g, '')), category: data.category || '', sub: data.sub || '',
    method_id: data.method_id || null,
  };
  const variable = kind === 'rule' && base.category === FIXED && data.variable === 'on';
  const repeat = kind === 'entry' && !id && base.type === 'expense' && base.category === FIXED ? data.repeat || '' : '';
  const loan = base.type === 'repay' ? db.loans.find((l) => l.id === data.loan_id) : null;
  if (base.type === 'repay') Object.assign(base, { category: REPAY_CATEGORY, sub: loan?.name || '', method_id: cashMethod()?.id || null });
  if (!base.amount && !variable && repeat !== 'wait') return toast('금액을 1원 이상 적어 주세요.');
  if (!base.category) return toast('대분류를 골라 주세요.');
  if (base.type === 'repay') {
    // 열린 창 위에서는 안내가 가려지므로 금액 칸의 안내로 띄운다
    const fail = (message) => {
      const input = form.elements.amount;
      input.setCustomValidity(message);
      input.reportValidity();
      input.addEventListener('input', () => input.setCustomValidity(''), { once: true });
    };
    if (!loan) return fail('갚을 대출을 골라 주세요.');
    const left = loanBalance(db.balances, db.transactions.filter((t) => t.id !== id), loan.id, monthOf(data.date));
    if (left !== null && base.amount > left) return fail(`남은 대출은 ${won(left)}입니다.`);
  }
  sheet.close();
  const group = base.category === FIXED ? data.pay_group || '' : '';
  if (kind === 'rule') {
    const fields = { ...base, pay_group: group, name: data.name.trim(), day: Number(data.day), variable };
    // 수정은 아직 기록하지 않은 달부터 적용된다
    if (id) return change(() => store.update('recurring', id, fields), '고정 항목을 수정했습니다.');
    return change(() => store.insert('recurring', {
      ...fields, start_month: monthOf(toDate(new Date())), last_month: null, active: true,
    }), '고정 항목을 추가했습니다.');
  }
  const credit = db.methods.some((m) => m.id === base.method_id && m.credit);
  const row = {
    ...base, date: data.date, memo: data.memo.trim(), pay_group: group,
    installments: credit && base.type === 'expense' ? Number(data.installments) : 1,
  };
  month = monthOf(row.date);
  // 상환이 아니게 고친 기록은 대출 연결을 지운다
  if (loan) row.loan_id = loan.id;
  else if (db.transactions.find((t) => t.id === id)?.loan_id) row.loan_id = null;
  // 상환의 현금은 다음 지출의 기본값으로 기억하지 않는다
  if (!id && !loan) localStorage.setItem(METHOD_KEY, row.method_id || '');
  // 금액, 카드, 할부가 바뀌면 선결제 표시는 지운다
  const old = db.transactions.find((t) => t.id === id);
  if (old && (Number(old.amount) !== row.amount || old.method_id !== row.method_id || (Number(old.installments) || 1) !== row.installments)) row.prepaid = [];
  // 자동 기록의 묶음을 바꾸면 다음 달부터도 같은 묶음으로
  const rule = db.transactions.find((t) => t.id === id)?.recurring_id;
  if (repeat) {
    // 반복 항목을 먼저 만들고, 이번 달 기록은 그 항목에 연결해 두 번 잡히지 않게 한다
    const waiting = repeat === 'wait';
    return change(async () => {
      const ruleId = await store.insert('recurring', {
        name: (row.memo || row.sub || FIXED).slice(0, 40), type: row.type, amount: row.amount, variable: waiting,
        category: row.category, sub: row.sub, method_id: row.method_id, pay_group: group,
        day: Number(row.date.slice(8)), start_month: month, last_month: waiting ? null : month, active: true,
      });
      if (row.amount) await store.insert('transactions', { ...row, recurring_id: ruleId, recurring_month: month });
    }, row.amount ? '저장하고 매달 항목으로 등록했습니다.' : '입력 대기로 등록했습니다.');
  }
  // 남은 금액을 더 나중 달에 직접 적었다면, 앞선 달의 상환은 이미 반영된 것으로 본다
  const settled = loan && db.balances.some((b) => b.loan_id === loan.id && b.month > month);
  return change(async () => {
    await save('transactions', row);
    if (rule && group && db.recurring.some((r) => r.id === rule)) await store.update('recurring', rule, { pay_group: group });
  }, settled ? '저장했습니다. 이후 달에 남은 금액을 직접 적어 두어 현재 잔액은 그대로입니다.' : '저장했습니다.');
});

/* ---------- 로그인 (가족 연동 모드) ---------- */

const inviteText = () => `우리집 가계부에 초대합니다.\n${APP_URL}#invite=${store.home.invite_code}\n초대 코드: ${store.home.invite_code}`;

const copyText = (text, done) => run(() => navigator.clipboard.writeText(text), done);

// 카카오톡은 휴대폰의 공유 창에서 고른다
function openInvite() {
  // 문자 앱에 본문을 넘기는 형식이 아이폰만 다르다
  const sms = `sms:${/iPhone|iPad/.test(navigator.userAgent) ? '&' : '?'}body=${encodeURIComponent(inviteText())}`;
  openSheet(`
    <div class="share">
      ${sheetHead('초대 링크 보내기')}
      ${navigator.share ? '<button class="primary" data-act="share-invite">카카오톡 등으로 보내기</button>' : ''}
      <button data-act="copy-invite">링크 복사</button>
      <a href="${esc(sms)}">문자 보내기</a>
    </div>`);
}

function openRename() {
  openSheet(`
    <form data-form="rename">
      ${sheetHead('가계부 이름 수정')}
      <label>가계부 이름<input name="name" maxlength="30" value="${esc(store.home.name)}" required autofocus></label>
      <div class="actions"><button class="primary">저장</button></div>
    </form>`);
}

function openPassword() {
  openSheet(`
    <form data-form="password">
      ${sheetHead('비밀번호 변경')}
      <p class="hint">${PASSWORD_RULE}</p>
      <label>새 비밀번호<input name="password" type="password" autocomplete="new-password" required autofocus></label>
      <label>한 번 더<input name="again" type="password" autocomplete="new-password" required></label>
      <div class="actions"><button class="primary">변경</button></div>
    </form>`);
}

// 열린 창 안에서 알려 주면 가려지므로, 조건 검사는 입력칸의 안내로 띄운다
function savePassword(data) {
  const form = sheet.querySelector('form');
  const fail = (name, message) => {
    const input = form.elements[name];
    input.setCustomValidity(message);
    input.reportValidity();
    input.addEventListener('input', () => input.setCustomValidity(''), { once: true });
  };
  if (!strongPassword(data.password)) return fail('password', PASSWORD_RULE);
  if (data.password !== data.again) return fail('again', '두 비밀번호가 다릅니다.');
  sheet.close();
  return run(() => store.changePassword(data.password), '비밀번호를 바꿨습니다.');
}

function showAuth() {
  app.innerHTML = `<form data-form="auth" class="gate">
    <h1>우리집 가계부</h1>
    ${localStorage.getItem(INVITE_KEY) ? '<p class="hint">가족 초대를 받았습니다. 가입하거나 로그인해 주세요.</p>' : ''}
    <label>이메일<input name="email" type="email" autocomplete="email" required></label>
    <label>비밀번호<input name="password" type="password" autocomplete="current-password" required></label>
    <label class="check"><input name="keep" type="checkbox"${keepLogin() ? ' checked' : ''}>자동 로그인</label>
    <p class="hint">가입할 때 비밀번호는 ${PASSWORD_RULE}</p>
    <button class="primary" value="in">로그인</button>
    <button value="up">처음이에요, 가입하기</button>
  </form>`;
}

// 참여 버튼을 먼저 둔다. 휴대폰에서 Enter(이동)를 누르면 첫 버튼이 눌리는데,
// 만들기가 먼저면 초대받은 사람에게 빈 가계부가 새로 생긴다
function showHome() {
  const code = localStorage.getItem(INVITE_KEY) || '';
  app.innerHTML = `<form data-form="home" class="gate">
    <h1>가계부 연결</h1>
    <label>내 이름<input name="display" required maxlength="20"></label>
    <label>가족에게 받은 초대 코드<input name="code" maxlength="10" value="${esc(code)}"></label>
    <button class="primary" value="join">초대 코드로 참여하기</button>
    <p class="hint">초대를 받지 않았다면 새로 만드세요.</p>
    <label>새 가계부 이름<input name="name" value="우리집" maxlength="30"></label>
    <button value="create">새 가계부 만들기</button>
  </form>`;
}

const authSubmit = (data, action) => run(async () => {
  setKeepLogin(data.keep === 'on');
  if (action === 'up') {
    if (!strongPassword(data.password)) return toast(PASSWORD_RULE);
    const session = await store.signUp(data.email, data.password);
    if (!session) return toast('확인 메일을 보냈습니다. 메일의 링크를 누른 뒤 로그인해 주세요.');
  } else {
    await store.signIn(data.email, data.password);
  }
  await start();
});

const homeSubmit = (data, action) => run(async () => {
  if (action === 'join') {
    if (!data.code.trim()) return toast('초대 코드를 입력해 주세요.');
    await store.joinHome(data.code, data.display.trim());
  } else {
    if (data.code.trim() && !confirm('초대 코드를 쓰지 않고 새 가계부를 따로 만들까요?')) return;
    await store.createHome(data.name.trim() || '우리집', data.display.trim());
  }
  await start();
});

async function start() {
  if (store.mode === 'cloud') {
    if (!(await store.session())) return showAuth();
    if (!(await store.findHome())) return showHome();
  localStorage.removeItem(INVITE_KEY); // 이미 가계부에 들어왔으면 초대는 더 필요 없다
  localStorage.setItem(HOME_NAME_KEY, store.home.name); // 다음에 여는 화면에 쓴다
  }
  await refresh();
}

// 다른 가족이 입력한 내용을 화면으로 돌아올 때 다시 불러온다
document.addEventListener('visibilitychange', () => {
  const typing = sheet.open || document.activeElement?.matches('input, select');
  if (!document.hidden && db && !typing) run(refresh);
});

run(async () => {
  store = await createStore();
  await start();
});
