import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { DEFAULT_CATEGORIES, DEFAULT_METHODS } from './defaults.js';

export const TABLES = ['transactions', 'categories', 'methods', 'recurring', 'budgets', 'loans', 'assets', 'balances', 'charges'];

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

// 이 기기의 브라우저에만 저장
function localStore() {
  const KEY = 'gagyebu.v2';
  const read = () => {
    const saved = localStorage.getItem(KEY);
    // 예전에 저장한 가계부에는 나중에 생긴 목록이 없다
    if (saved) {
      const db = { ...Object.fromEntries(TABLES.map((t) => [t, []])), ...JSON.parse(saved) };
      for (const m of db.methods) {
        if (m.name === '지역화폐' && m.charge_limit === undefined) Object.assign(m, { charge_limit: 300000, charge_bonus: 10 });
      }
      return db;
    }
    const fresh = Object.fromEntries(TABLES.map((t) => [t, []]));
    fresh.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c, id: uid() }));
    fresh.methods = DEFAULT_METHODS.map((m) => ({ ...m, id: uid() }));
    localStorage.setItem(KEY, JSON.stringify(fresh));
    return fresh;
  };
  const write = (db) => localStorage.setItem(KEY, JSON.stringify(db));
  return {
    mode: 'local',
    get useWallet() { return localStorage.getItem('gagyebu.useWallet') !== 'off'; },
    async setUseWallet(on) { localStorage.setItem('gagyebu.useWallet', on ? 'on' : 'off'); },
    async load() { return read(); },
    async insert(table, row) {
      const db = read();
      const id = uid();
      db[table].push({ ...row, id });
      write(db);
      return id;
    },
    async update(table, id, patch) {
      const db = read();
      db[table] = db[table].map((r) => (r.id === id ? { ...r, ...patch } : r));
      write(db);
    },
    async remove(table, id) {
      const db = read();
      db[table] = db[table].filter((r) => r.id !== id);
      if (table === 'methods') {
        for (const t of [...db.transactions, ...db.recurring]) if (t.method_id === id) t.method_id = null;
        db.charges = db.charges.filter((c) => c.method_id !== id);
      }
      if (table === 'loans') for (const t of db.transactions) if (t.loan_id === id) t.loan_id = null;
      const owner = { loans: 'loan_id', assets: 'asset_id' }[table];
      if (owner) db.balances = db.balances.filter((b) => b[owner] !== id);
      write(db);
    },
    async addRecurring(rows, marks) {
      const db = read();
      for (const row of rows) {
        const exists = db.transactions.some(
          (t) => t.recurring_id === row.recurring_id && t.recurring_month === row.recurring_month,
        );
        if (!exists) db.transactions.push({ ...row, id: uid() });
      }
      for (const m of marks) {
        db.recurring = db.recurring.map((r) => (r.id === m.id ? { ...r, last_month: m.last_month } : r));
      }
      write(db);
    },
  };
}

// 자동 로그인: 켜면 이 기기에 로그인을 남기고, 끄면 앱(탭)을 닫을 때까지만 유지한다
const KEEP_KEY = 'gagyebu.keepLogin';
export const keepLogin = () => localStorage.getItem(KEEP_KEY) !== 'off';
export const setKeepLogin = (on) => localStorage.setItem(KEEP_KEY, on ? 'on' : 'off');
const sessionStore = {
  getItem: (key) => localStorage.getItem(key) ?? sessionStorage.getItem(key),
  setItem: (key, value) => {
    const [use, drop] = keepLogin() ? [localStorage, sessionStorage] : [sessionStorage, localStorage];
    use.setItem(key, value);
    drop.removeItem(key);
  },
  removeItem: (key) => { localStorage.removeItem(key); sessionStorage.removeItem(key); },
};

// Supabase에 저장해 가족과 함께 사용
async function cloudStore() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { storage: sessionStore } });
  const ok = ({ data, error }) => {
    if (error) throw new Error(error.message);
    return data;
  };
  let home = null; // { household_id, display_name, name, invite_code }

  // 한 번에 1000건까지만 내려오므로 끝까지 나눠 받는다
  async function all(table) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const page = ok(await sb.from(table).select('*')
        .eq('household_id', home.household_id).order('id').range(from, from + 999));
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  }

  return {
    mode: 'cloud',
    get home() { return home; },
    async session() { return ok(await sb.auth.getSession()).session; },
    async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
    async signUp(email, password) { return ok(await sb.auth.signUp({ email, password })).session; },
    async changePassword(password) { ok(await sb.auth.updateUser({ password })); },
    async signOut() { ok(await sb.auth.signOut()); home = null; },
    async findHome() {
      const session = await this.session();
      const rows = ok(await sb.from('members')
        .select('household_id, display_name, households(name, invite_code, use_wallet)')
        .eq('user_id', session.user.id).limit(1));
      home = rows[0]
        ? { household_id: rows[0].household_id, display_name: rows[0].display_name, ...rows[0].households }
        : null;
      return home;
    },
    async createHome(name, displayName) {
      ok(await sb.rpc('create_household', {
        p_name: name, p_display_name: displayName,
        p_categories: DEFAULT_CATEGORIES, p_methods: DEFAULT_METHODS,
      }));
    },
    async joinHome(code, displayName) {
      ok(await sb.rpc('join_household', { p_code: code, p_display_name: displayName }));
    },
    get useWallet() { return home?.use_wallet !== false; },
    async setUseWallet(on) {
      const rows = ok(await sb.from('households').update({ use_wallet: on }).eq('id', home.household_id).select('use_wallet'));
      if (!rows.length) throw new Error('설정을 바꿀 권한이 없습니다');
      home = { ...home, use_wallet: on };
    },
    async renameHome(name) {
      const rows = ok(await sb.from('households').update({ name }).eq('id', home.household_id).select('name'));
      if (!rows.length) throw new Error('이름을 바꿀 권한이 없습니다');
      home = { ...home, name };
    },
    async load() {
      const lists = await Promise.all(TABLES.map(all));
      return Object.fromEntries(TABLES.map((t, i) => [t, lists[i]]));
    },
    async insert(table, row) {
      const author = table === 'transactions' ? { author: home.display_name } : {};
      return ok(await sb.from(table)
        .insert({ ...row, ...author, household_id: home.household_id }).select('id').single()).id;
    },
    async update(table, id, patch) { ok(await sb.from(table).update(patch).eq('id', id)); },
    async remove(table, id) { ok(await sb.from(table).delete().eq('id', id)); },
    async addRecurring(rows, marks) {
      if (rows.length) {
        // 가족이 동시에 열어도 같은 달 항목이 두 번 생기지 않는다
        ok(await sb.from('transactions').upsert(
          rows.map((r) => ({ ...r, household_id: home.household_id })),
          { onConflict: 'recurring_id,recurring_month', ignoreDuplicates: true },
        ));
      }
      for (const m of marks) await this.update('recurring', m.id, { last_month: m.last_month });
    },
  };
}

export async function createStore() {
  return SUPABASE_URL && SUPABASE_ANON_KEY ? cloudStore() : localStore();
}
