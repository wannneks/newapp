import http from 'node:http';
import dns from 'node:dns';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

try { process.loadEnvFile('.env'); } catch { /* .env may be absent */ }
dns.setDefaultResultOrder('ipv4first');

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ADMIN_HTML = (() => {
  try { return fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8'); }
  catch { return '<h1>admin.html missing</h1>'; }
})();
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const TWELVEDATA_KEY = process.env.TWELVEDATA_KEY || '';
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || '';
const BOT_USERNAME = process.env.BOT_USERNAME || '';
const APP_NAME = process.env.APP_NAME || 'app';
const WEBAPP_URL = process.env.WEBAPP_URL || '';
const MOCK_PAYMENTS = process.env.MOCK_PAYMENTS === '1';
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const OWNER_IDS = new Set(String(process.env.OWNER_ID || '').split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isSafeInteger(n) && n > 0));
const DEV_AUTH = process.env.DEV_AUTH === '1';
const PORT = Number(process.env.PORT || 8080);
const OFF = Number(process.env.TZ_OFFSET_HOURS ?? 3) * 3600_000;
const MAX_AGE = Number(process.env.INITDATA_MAX_AGE || 86400);

const DB_PATH = process.env.DB_PATH || path.join(ROOT, '..', 'data.sqlite');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  sparks INTEGER NOT NULL DEFAULT 0,
  balance INTEGER NOT NULL DEFAULT 0,
  ton INTEGER NOT NULL DEFAULT 0,
  gram REAL NOT NULL DEFAULT 0,
  usdt REAL NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  longest INTEGER NOT NULL DEFAULT 0,
  last_day TEXT,
  freezes INTEGER NOT NULL DEFAULT 0,
  boost_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS actions (
  user_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  value INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, day, kind)
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  item TEXT NOT NULL,
  stars INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  payload TEXT NOT NULL,
  charge_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  sparks INTEGER NOT NULL,
  asset TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS referrals (
  invited INTEGER PRIMARY KEY,
  inviter INTEGER NOT NULL,
  rewarded INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS webinars (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  starts_at TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL DEFAULT 100,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS webinar_access (
  user_id INTEGER NOT NULL,
  webinar_id INTEGER NOT NULL,
  paid_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, webinar_id)
);
CREATE TABLE IF NOT EXISTS subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  channel TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '',
  reward INTEGER NOT NULL DEFAULT 10,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sub_done (
  user_id INTEGER NOT NULL,
  sub_id INTEGER NOT NULL,
  done_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, sub_id)
);
CREATE TABLE IF NOT EXISTS task_timers (
  user_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, day, kind)
);
CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  day TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS flip_offers (
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  asset TEXT NOT NULL,
  fiat TEXT NOT NULL,
  side TEXT NOT NULL,
  price REAL NOT NULL,
  min_amount REAL,
  max_amount REAL,
  available REAL,
  advertiser TEXT,
  link TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (source, external_id)
);
CREATE TABLE IF NOT EXISTS manual_offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  asset TEXT NOT NULL,
  fiat TEXT NOT NULL DEFAULT 'USD',
  side TEXT NOT NULL,
  price REAL NOT NULL,
  min_amount REAL,
  max_amount REAL,
  advertiser TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS trade_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  source TEXT NOT NULL,
  asset TEXT NOT NULL,
  side TEXT NOT NULL,
  price REAL NOT NULL,
  advertiser TEXT,
  link TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  proof TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE TABLE IF NOT EXISTS ton_deposits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  from_raw TEXT NOT NULL DEFAULT '',
  from_friendly TEXT NOT NULL,
  wallet TEXT NOT NULL DEFAULT '',
  amount REAL NOT NULL,
  fee_percent REAL NOT NULL,
  credit REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  tx_hash TEXT,
  created_at INTEGER NOT NULL,
  credited_at INTEGER
);
CREATE TABLE IF NOT EXISTS ton_withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  address TEXT NOT NULL,
  amount REAL NOT NULL,
  fee REAL NOT NULL,
  total REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  processed_at INTEGER
);
CREATE TABLE IF NOT EXISTS admin_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_user INTEGER NOT NULL,
  to_user INTEGER NOT NULL,
  currency TEXT NOT NULL,
  amount REAL NOT NULL,
  created_at INTEGER NOT NULL
);
`);

const ABOUT_DEFAULT = 'CEO BROKER — мини-приложение, где привычки превращаются в капитал: выполняй ежедневные задания, держи серию, получай искры, следи за рынком и открывай доступ к закрытым вебинарам. Материалы носят образовательный характер и не являются инвестиционной рекомендацией.';
const aboutText = () => {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'about'").get();
  return (row && row.value) || ABOUT_DEFAULT;
};
const TOPUP_AMOUNTS = [50, 100, 250, 500];
const setSetting = (key, value) => db
  .prepare("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
  .run(key, String(value));
const walletDiscount = () => {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'wallet_discount'").get();
  const n = row ? Number(row.value) : 10;
  return Number.isFinite(n) ? Math.max(0, Math.min(90, n)) : 10;
};
const numSetting = (key, def) => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  const n = row ? Number(row.value) : def;
  return Number.isFinite(n) ? n : def;
};
const TON_WALLET_DEFAULT = process.env.TON_WALLET || 'UQDe-ZxdK4AydaTqx970psnFBXkgJRkHMO-NEQCy0FKj7Ho0';
const tonSettings = () => ({
  wallet: (db.prepare("SELECT value FROM settings WHERE key = 'ton_wallet'").get() || {}).value || TON_WALLET_DEFAULT,
  depositFee: numSetting('ton_deposit_fee', 5),
  withdrawFee: numSetting('ton_withdraw_fee', 5),
  depositMin: numSetting('ton_deposit_min', 0.1),
  withdrawMin: numSetting('ton_withdraw_min', 3),
  min: numSetting('ton_deposit_min', 0.1),
  max: numSetting('ton_max', 150),
  gramPrice: numSetting('gram_price_ton', 1),
  gramFee: numSetting('gram_fee', 5),
  usdtPrice: numSetting('usdt_price_ton', 1),
  usdtFee: numSetting('usdt_fee', 5),
  feesEnabled: numSetting('fees_enabled', 1) !== 0,
});

const OLD_TON_WALLET = 'UQCYuK0NhXTrYcT5VMJxyu30pWwfRXIB8Ti1pehvX94hS8gc';
const storedTonWallet = db.prepare("SELECT value FROM settings WHERE key = 'ton_wallet'").get();
if (!storedTonWallet || storedTonWallet.value === OLD_TON_WALLET) {
  setSetting('ton_wallet', TON_WALLET_DEFAULT);
}
const userColNames = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!userColNames.includes('balance')) db.exec('ALTER TABLE users ADD COLUMN balance INTEGER NOT NULL DEFAULT 0');
if (!userColNames.includes('ton')) db.exec('ALTER TABLE users ADD COLUMN ton INTEGER NOT NULL DEFAULT 0');
if (!userColNames.includes('gram')) db.exec('ALTER TABLE users ADD COLUMN gram REAL NOT NULL DEFAULT 0');
if (!userColNames.includes('usdt')) db.exec('ALTER TABLE users ADD COLUMN usdt REAL NOT NULL DEFAULT 0');
const depositColNames = db.prepare('PRAGMA table_info(ton_deposits)').all().map((c) => c.name);
if (!depositColNames.includes('wallet')) db.exec("ALTER TABLE ton_deposits ADD COLUMN wallet TEXT NOT NULL DEFAULT ''");
const offerColNames = db.prepare('PRAGMA table_info(manual_offers)').all().map((c) => c.name);
if (!offerColNames.includes('user_id')) db.exec('ALTER TABLE manual_offers ADD COLUMN user_id INTEGER');
const orderColNames = db.prepare('PRAGMA table_info(trade_orders)').all().map((c) => c.name);
if (!orderColNames.includes('proof')) db.exec("ALTER TABLE trade_orders ADD COLUMN proof TEXT NOT NULL DEFAULT ''");

// ---------- time helpers (day boundary uses TZ_OFFSET_HOURS) ----------
const dayOf = (ms = Date.now()) => new Date(ms + OFF).toISOString().slice(0, 10);
const prevDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10);
const dayIndex = (d) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86400_000);

// ---------- game config ----------
const TASKS = [
  { kind: 'checkin', title: 'Ежедневный чекин', reward: 10 },
  { kind: 'study', title: 'Учёба / работа 30 минут', reward: 15, duration: 30 * 60 },
];

const QUIZ = [
  { q: 'Что такое Seed-фраза кошелька?', options: ['Пароль от биржи', 'Набор слов для восстановления доступа', 'Адрес кошелька', 'Комиссия сети'], answer: 1 },
  { q: 'Какой блокчейн Telegram использует для криптоопераций в мини-аппах?', options: ['Ethereum', 'Solana', 'TON', 'Bitcoin'], answer: 2 },
  { q: 'Что нельзя делать с seed-фразой?', options: ['Хранить офлайн', 'Передавать третьим лицам', 'Записать на бумагу', 'Хранить в сейфе'], answer: 1 },
  { q: 'Что такое комиссия сети (gas)?', options: ['Плата за хранение', 'Плата за обработку транзакции', 'Налог биржи', 'Бонус майнерам'], answer: 1 },
  { q: 'Что такое стейкинг?', options: ['Блокировка монет для поддержки сети', 'Покупка NFT', 'Вывод на карту', 'Кредит под залог'], answer: 0 },
  { q: 'Как безопаснее всего хранить крупную сумму крипты?', options: ['На бирже', 'В горячем кошельке в браузере', 'На холодном (аппаратном) кошельке', 'В переписке Telegram'], answer: 2 },
  { q: 'Что означает DYOR?', options: ['Do Your Own Research', 'Dump Your Own Risk', 'Daily Yield On Rewards', 'Decentralized Yearly Operation'], answer: 0 },
  { q: 'Что такое фиатные деньги?', options: ['Криптовалюта', 'Обычные деньги (рубль, доллар)', 'Токены проекта', 'NFT'], answer: 1 },
];
const quizFor = (d) => QUIZ[dayIndex(d) % QUIZ.length];

const SHOP = {
  freeze: { id: 'freeze', title: 'Заморозка серии', desc: 'Спасает серию при одном пропущенном дне', price: 25 },
  boost: { id: 'boost', title: 'Буст ×2 на 24 часа', desc: 'Удваивает искры за задания', price: 30 },
};

const QUIZ_REWARD = 25;
const REF_INVITER_BONUS = 50;
const REF_INVITED_BONUS = 25;
const MIN_REDEEM = 500;
const SPARKS_PER_TON = 1000;
const REDEEM_MIN_STREAK = 14;
const REDEEM_ASSETS = ['ton'];

// ---------- auth ----------
function verifyInitData(initData, botToken) {
  if (!initData) { console.warn('[auth] empty initData'); return null; }
  if (!botToken) { console.warn('[auth] BOT_TOKEN is empty'); return null; }
  const p = new URLSearchParams(initData);
  const hash = p.get('hash');
  if (!hash) { console.warn('[auth] no hash in initData'); return null; }
  const authDate = Number(p.get('auth_date'));
  const user = p.get('user');

  const withSig = new URLSearchParams(initData);
  withSig.delete('hash');
  const withoutSig = new URLSearchParams(withSig);
  withoutSig.delete('signature');

  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calc = (params) => crypto.createHmac('sha256', secret)
    .update([...params.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n'))
    .digest('hex');

  const expected = Buffer.from(hash);
  const ok = [calc(withoutSig), calc(withSig)].some((h) => {
    const a = Buffer.from(h);
    return a.length === expected.length && crypto.timingSafeEqual(a, expected);
  });
  if (!ok) {
    console.warn('[auth] hash mismatch', JSON.stringify({
      hasSignature: p.has('signature'),
      fields: [...new Set(p.keys())],
      ageSec: Math.round(Date.now() / 1000 - (authDate || 0)),
    }));
    return null;
  }
  if (!authDate || Date.now() / 1000 - authDate > MAX_AGE) {
    console.warn('[auth] expired auth_date', authDate);
    return null;
  }
  try { return JSON.parse(user || 'null'); } catch { console.warn('[auth] bad user json'); return null; }
}

const getUser = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);

function awardReferral(invited, inviter) {
  const info = db.prepare('INSERT OR IGNORE INTO referrals(invited, inviter, rewarded, created_at) VALUES(?,?,1,?)')
    .run(invited, inviter, Date.now());
  if (!info.changes) return false;
  db.prepare('UPDATE users SET sparks = sparks + ? WHERE id=?').run(REF_INVITER_BONUS, inviter);
  db.prepare('UPDATE users SET sparks = sparks + ? WHERE id=?').run(REF_INVITED_BONUS, invited);
  return true;
}

function authenticate(req) {
  let tg = null;
  const dev = req.headers['x-dev-user'];
  if (DEV_AUTH && dev) {
    tg = { id: Number(dev), first_name: 'Dev', username: 'dev' };
  } else {
    tg = verifyInitData(String(req.headers.authorization || '').replace(/^tma\s+/i, ''), BOT_TOKEN);
  }
  if (!tg || !Number.isSafeInteger(tg.id)) return null;
  let row = getUser(tg.id);
  if (!row) {
    db.prepare('INSERT INTO users(id, username, first_name, created_at) VALUES(?,?,?,?)')
      .run(tg.id, tg.username || null, tg.first_name || null, Date.now());
    row = getUser(tg.id);
  }
  return row;
}

// ---------- state ----------
function stateFor(user, day) {
  const acts = db.prepare('SELECT kind, value FROM actions WHERE user_id = ? AND day = ?').all(user.id, day);
  const done = Object.fromEntries(acts.map((a) => [a.kind, a.value]));
  const quiz = quizFor(day);
  const pending = db.prepare("SELECT COUNT(*) AS n FROM redemptions WHERE user_id = ? AND status = 'pending'").get(user.id).n;
  const timers = db.prepare('SELECT kind, started_at FROM task_timers WHERE user_id = ? AND day = ?').all(user.id, day);
  const started = Object.fromEntries(timers.map((t) => [t.kind, t.started_at]));
  return {
    day,
    user: {
      id: user.id,
      first_name: user.first_name,
      username: user.username,
      sparks: user.sparks,
      balance: user.balance || 0,
      ton: user.ton || 0,
      gram: user.gram || 0,
      usdt: user.usdt || 0,
      streak: user.streak,
      longest: user.longest,
      freezes: user.freezes,
      boost_until: user.boost_until,
      level: Math.floor(user.longest / 7) + 1,
    },
    tasks: TASKS.map((t) => ({ ...t, done: t.kind in done, started_at: started[t.kind] || null })),
    quiz: { question: quiz.q, options: quiz.options, done: 'quiz' in done, correct: done.quiz === 1 },
    shop: Object.values(SHOP),
    redeem: {
      min: MIN_REDEEM,
      rate: SPARKS_PER_TON,
      minStreak: REDEEM_MIN_STREAK,
      unlocked: user.longest >= REDEEM_MIN_STREAK,
      pending,
      assets: REDEEM_ASSETS,
    },
    courses: db.prepare('SELECT id, title, body, day FROM courses WHERE active = 1 ORDER BY id DESC').all(),
    flips: (() => {
      const auto = db.prepare(`SELECT source, asset, fiat, side, price, min_amount, max_amount, available, advertiser, link, updated_at
        FROM flip_offers`).all().map((o) => ({ ...o, priority: 3 }));
      const manual = db.prepare(`SELECT id, user_id, asset, fiat, side, price, min_amount, max_amount, advertiser, link, created_at AS updated_at
        FROM manual_offers WHERE active = 1`).all().map((o) => ({
        ...o,
        source: o.user_id ? 'user' : 'manual',
        available: null,
        priority: o.user_id === user.id ? 0 : (o.user_id ? 1 : 2),
      }));
      return [...manual, ...auto].sort((a, b) => a.asset.localeCompare(b.asset)
        || a.side.localeCompare(b.side)
        || a.priority - b.priority
        || a.price - b.price);
    })(),
    myOffers: db.prepare(`SELECT id, asset, fiat, side, price, min_amount, max_amount, advertiser, link, created_at
      FROM manual_offers WHERE user_id = ? ORDER BY id DESC`).all(user.id),
    orders: db.prepare(`SELECT id, source, asset, side, price, advertiser, link, status, proof, created_at, completed_at
      FROM trade_orders WHERE user_id = ? ORDER BY id DESC LIMIT 100`).all(user.id),
    ton: tonSettings(),
    tonWithdrawals: db.prepare(`SELECT id, address, amount, fee, total, status, created_at, processed_at
      FROM ton_withdrawals WHERE user_id = ? ORDER BY id DESC LIMIT 20`).all(user.id),
    about: aboutText(),
    wallet: { discount: walletDiscount(), topupAmounts: TOPUP_AMOUNTS, topupMin: 10, topupMax: 10000 },
    subs: db.prepare(`SELECT s.id, s.title, s.link, s.reward,
        (SELECT 1 FROM sub_done d WHERE d.user_id = ? AND d.sub_id = s.id) AS done
      FROM subs s WHERE s.active = 1 ORDER BY s.id DESC`).all(user.id).map((s) => ({
      id: s.id, title: s.title, link: s.link, reward: s.reward, done: !!s.done,
    })),
    webinars: db.prepare(`SELECT w.id, w.title, w.description, w.starts_at, w.price, w.link,
        (SELECT 1 FROM webinar_access a WHERE a.user_id = ? AND a.webinar_id = w.id) AS owned
      FROM webinars w WHERE w.active = 1 ORDER BY w.id DESC`).all(user.id).map((w) => ({
      id: w.id,
      title: w.title,
      description: w.description,
      starts_at: w.starts_at,
      price: w.price,
      owned: !!w.owned,
      link: w.owned ? w.link : undefined,
    })),
    referral: {
      count: db.prepare('SELECT COUNT(*) AS n FROM referrals WHERE inviter = ?').get(user.id).n,
      link: BOT_USERNAME ? `https://t.me/${BOT_USERNAME}?start=ref_${user.id}` : '',
    },
  };
}

// ---------- api handlers ----------
async function stateHandler(req, res) {
  const day = dayOf();
  try { await verifyTonDeposits(req.user.id); } catch (e) { console.warn('[ton] verify error:', e.message); }
  const m = String(new URL(req.url, 'http://localhost').searchParams.get('start') || '').match(/^ref_(\d+)$/);
  if (m) {
    const inviter = Number(m[1]);
    if (inviter !== req.user.id && Number.isSafeInteger(inviter) && getUser(inviter)) {
      awardReferral(req.user.id, inviter);
    }
  }
  json(res, 200, stateFor(getUser(req.user.id), day));
}

async function actionHandler(req, res) {
  const body = await readBody(req);
  const kind = String(body.kind || '');
  const day = dayOf();
  const user = getUser(req.user.id);
  const task = TASKS.find((t) => t.kind === kind);
  const isQuiz = kind === 'quiz';
  if (!task && !isQuiz) return json(res, 400, { error: 'unknown_action' });

  if (db.prepare('SELECT 1 AS x FROM actions WHERE user_id=? AND day=? AND kind=?').get(user.id, day, kind)) {
    return json(res, 409, { error: 'already_done' });
  }

  if (kind === 'read' && !db.prepare('SELECT 1 AS x FROM courses WHERE active=1 LIMIT 1').get()) {
    return json(res, 409, { error: 'no_course' });
  }

  if (task && task.duration) {
    const timer = db.prepare('SELECT started_at FROM task_timers WHERE user_id=? AND day=? AND kind=?').get(user.id, day, kind);
    if (!timer) {
      db.prepare('INSERT OR IGNORE INTO task_timers(user_id, day, kind, started_at) VALUES(?,?,?,?)')
        .run(user.id, day, kind, Date.now());
      return json(res, 200, { ok: true, started: true, state: stateFor(getUser(user.id), day) });
    }
    const readyAt = timer.started_at + task.duration * 1000;
    if (Date.now() < readyAt) {
      return json(res, 409, {
        error: 'not_ready',
        remaining: Math.ceil((readyAt - Date.now()) / 1000),
        state: stateFor(getUser(user.id), day),
      });
    }
  }

  let base = 0, correct = 0;
  if (task) {
    base = task.reward;
  } else {
    const quiz = quizFor(day);
    correct = Number(body.option) === quiz.answer ? 1 : 0;
    base = correct ? QUIZ_REWARD : 0;
  }

  const mult = user.boost_until > Date.now() ? 2 : 1;
  let amount = base * mult;
  let streak = user.streak, longest = user.longest, freezes = user.freezes;

  if (kind === 'checkin') {
    if (user.last_day === prevDay(day)) {
      streak = user.streak + 1;
    } else if (user.last_day === prevDay(prevDay(day)) && user.freezes > 0) {
      streak = user.streak + 1;
      freezes -= 1;
    } else {
      streak = 1;
    }
    longest = Math.max(longest, streak);
  }

  try {
    db.exec('BEGIN');
    db.prepare('INSERT INTO actions(user_id, day, kind, value) VALUES(?,?,?,?)')
      .run(user.id, day, kind, isQuiz ? correct : 1);
    if (kind === 'checkin') {
      db.prepare('UPDATE users SET streak=?, longest=?, last_day=?, freezes=? WHERE id=?')
        .run(streak, longest, day, freezes, user.id);
    }
    if (amount > 0) db.prepare('UPDATE users SET sparks = sparks + ? WHERE id=?').run(amount, user.id);
    if (kind === 'checkin') {
      const ref = db.prepare('SELECT inviter FROM referrals WHERE invited=? AND rewarded=0').get(user.id);
      if (ref) {
        db.prepare('UPDATE referrals SET rewarded=1 WHERE invited=?').run(user.id);
        db.prepare('UPDATE users SET sparks = sparks + ? WHERE id=?').run(REF_INVITER_BONUS, ref.inviter);
        db.prepare('UPDATE users SET sparks = sparks + ? WHERE id=?').run(REF_INVITED_BONUS, user.id);
        amount += REF_INVITED_BONUS;
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    console.error('action failed', e);
    return json(res, 500, { error: 'server_error' });
  }

  json(res, 200, {
    ok: true,
    correct: isQuiz ? !!correct : undefined,
    gained: amount,
    state: stateFor(getUser(user.id), day),
  });
}

async function invoiceHandler(req, res) {
  const body = await readBody(req);
  const requested = String(body.item || '');
  let item = SHOP[requested];
  if (!item && requested.startsWith('webinar:')) {
    const w = db.prepare('SELECT * FROM webinars WHERE id=? AND active=1').get(Number(requested.slice(8)));
    if (w) item = { id: requested, title: w.title, desc: w.description || 'Доступ к закрытому вебинару', price: w.price };
  }
  if (!item && requested.startsWith('topup:')) {
    const amount = Number(requested.slice(6));
    if (Number.isInteger(amount) && amount >= 10 && amount <= 10000) {
      item = { id: requested, title: 'Пополнение баланса', desc: `+${amount} на внутренний баланс`, price: amount };
    }
  }
  if (!item) return json(res, 400, { error: 'unknown_item' });
  console.log('[invoice]', item.id, 'mock=' + MOCK_PAYMENTS);
  if (!BOT_TOKEN) return json(res, 503, { error: 'bot_not_configured' });

  const info = db.prepare('INSERT INTO orders(user_id, item, stars, status, payload, created_at) VALUES(?,?,?,?,?,?)')
    .run(req.user.id, item.id, item.price, 'pending', 'pending', Date.now());
  const orderId = Number(info.lastInsertRowid);
  const payload = `order:${orderId}`;
  db.prepare('UPDATE orders SET payload=? WHERE id=?').run(payload, orderId);

  if (MOCK_PAYMENTS) {
    db.prepare('UPDATE orders SET status=? WHERE id=?').run('paid', orderId);
    grantItem(req.user.id, item.id);
    console.warn('[mock] paid order', orderId, item.id);
    return json(res, 200, { mock: true });
  }

  try {
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/createInvoiceLink`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: item.title,
        description: item.desc,
        payload,
        currency: 'XTR',
        prices: [{ label: item.title, amount: item.price }],
      }),
    });
    const j = await r.json();
    if (!j.ok) {
      db.prepare('DELETE FROM orders WHERE id=?').run(orderId);
      return json(res, 502, { error: j.description || 'telegram_error' });
    }
    json(res, 200, { url: j.result });
  } catch (e) {
    db.prepare('DELETE FROM orders WHERE id=?').run(orderId);
    console.error('invoice failed', e);
    json(res, 502, { error: 'telegram_unreachable' });
  }
}

async function subHandler(req, res) {
  const body = await readBody(req);
  const sub = db.prepare('SELECT * FROM subs WHERE id=? AND active=1').get(Number(body.id));
  if (!sub) return json(res, 400, { error: 'unknown_sub' });
  if (db.prepare('SELECT 1 AS x FROM sub_done WHERE user_id=? AND sub_id=?').get(req.user.id, sub.id)) {
    return json(res, 409, { error: 'already_done' });
  }
  if (!BOT_TOKEN) return json(res, 503, { error: 'check_failed' });
  const r = await tgCall('getChatMember', { chat_id: sub.channel, user_id: req.user.id });
  if (!r || !r.ok) {
    console.warn('[sub] getChatMember failed:', r && r.description);
    return json(res, 502, { error: 'check_failed' });
  }
  const status = r.result && r.result.status;
  const member = ['creator', 'administrator', 'member'].includes(status) || (status === 'restricted' && r.result.is_member);
  if (!member) return json(res, 403, { error: 'not_subscribed' });
  const info = db.prepare('INSERT OR IGNORE INTO sub_done(user_id, sub_id, done_at) VALUES(?,?,?)')
    .run(req.user.id, sub.id, Date.now());
  if (info.changes) {
    db.prepare('UPDATE users SET sparks = sparks + ? WHERE id=?').run(sub.reward, req.user.id);
  }
  json(res, 200, { ok: true, gained: info.changes ? sub.reward : 0, state: stateFor(getUser(req.user.id), dayOf()) });
}

async function createOrderHandler(req, res) {
  const b = await readBody(req);
  const source = String(b.source || '');
  const asset = String(b.asset || '').slice(0, 20);
  const side = b.side === 'sell' ? 'sell' : 'buy';
  const price = Number(b.price);
  if (!['binance', 'bybit', 'manual', 'user'].includes(source) || !asset || !Number.isFinite(price) || price <= 0) {
    return json(res, 400, { error: 'bad_offer' });
  }
  const advertiser = String(b.advertiser || '').slice(0, 80);
  const link = String(b.link || '').slice(0, 500);
  const existing = db.prepare(`SELECT id FROM trade_orders
    WHERE user_id=? AND source=? AND asset=? AND side=? AND status='open' AND ABS(price - ?) < 0.000001 AND created_at > ?`)
    .get(req.user.id, source, asset, side, price, Date.now() - 10 * 60_000);
  if (existing) {
    return json(res, 200, { ok: true, id: existing.id, state: stateFor(getUser(req.user.id), dayOf()) });
  }
  const info = db.prepare(`INSERT INTO trade_orders(user_id, source, asset, side, price, advertiser, link, status, created_at)
    VALUES (?,?,?,?,?,?,?,'open',?)`).run(req.user.id, source, asset, side, price, advertiser, link, Date.now());
  json(res, 200, { ok: true, id: Number(info.lastInsertRowid), state: stateFor(getUser(req.user.id), dayOf()) });
}

async function completeOrderHandler(req, res) {
  const b = await readBody(req);
  const id = Number(b.id);
  const order = db.prepare('SELECT * FROM trade_orders WHERE id=? AND user_id=?').get(id, req.user.id);
  if (!order) return json(res, 404, { error: 'order_not_found' });
  const proof = String(b.proof || '').trim().slice(0, 500);
  if (!proof) return json(res, 400, { error: 'proof_required' });
  if (order.status === 'done') return json(res, 409, { error: 'already_done' });
  db.prepare("UPDATE trade_orders SET status='pending', proof=?, completed_at=NULL WHERE id=?").run(proof, id);
  json(res, 200, { ok: true, state: stateFor(getUser(req.user.id), dayOf()) });
}

async function tonAccountRaw(address) {
  try {
    const r = await fetch(`https://tonapi.io/v2/accounts/${encodeURIComponent(address)}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    return j && j.address ? String(j.address) : null;
  } catch (e) {
    console.warn('[ton] account lookup failed:', e.message);
    return null;
  }
}

let tonVerifying = false;
async function verifyTonDeposits(userId) {
  if (tonVerifying) return;
  tonVerifying = true;
  try {
    const pending = userId
      ? db.prepare("SELECT * FROM ton_deposits WHERE status='pending' AND user_id=?").all(userId)
      : db.prepare("SELECT * FROM ton_deposits WHERE status='pending'").all();
    if (!pending.length) return;
    const txCache = new Map();
    const rawCache = new Map();
    for (const dep of pending) {
      const targetWallet = dep.wallet || tonSettings().wallet;
      let txs = txCache.get(targetWallet);
      if (!txs) {
        try {
          const r = await fetch(`https://tonapi.io/v2/blockchain/accounts/${encodeURIComponent(targetWallet)}/transactions?limit=50`, {
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(8000),
          });
          if (!r.ok) {
            console.warn('[ton] tonapi status', r.status);
            txCache.set(targetWallet, []);
            continue;
          }
          const j = await r.json();
          txs = (j && j.transactions) || [];
        } catch (e) {
          console.warn('[ton] tx fetch failed:', e.message);
          txs = [];
        }
        txCache.set(targetWallet, txs);
      }
      let fromRaw = rawCache.get(dep.from_friendly);
      if (fromRaw === undefined) {
        fromRaw = await tonAccountRaw(dep.from_friendly);
        rawCache.set(dep.from_friendly, fromRaw);
      }
      if (!fromRaw) continue;
      for (const tx of txs) {
        const msg = tx.in_msg;
        if (!msg || msg.msg_type !== 'int_msg' || !msg.source || msg.source.address !== fromRaw) continue;
        const valueTon = Number(msg.value) / 1e9;
        if (!Number.isFinite(valueTon) || Math.abs(valueTon - dep.amount) > 0.001) continue;
        if (tx.utime && tx.utime * 1000 < dep.created_at - 180_000) continue;
        if (db.prepare('SELECT 1 AS x FROM ton_deposits WHERE tx_hash=?').get(tx.hash)) continue;
        try {
          db.exec('BEGIN');
          const info = db.prepare("UPDATE ton_deposits SET status='credited', tx_hash=?, credited_at=? WHERE id=? AND status='pending'")
            .run(tx.hash, Date.now(), dep.id);
          if (info.changes) db.prepare('UPDATE users SET ton = ton + ? WHERE id=?').run(dep.credit, dep.user_id);
          db.exec('COMMIT');
          if (info.changes) console.log('[ton] deposit credited', dep.id, dep.user_id, dep.credit);
        } catch (e) {
          try { db.exec('ROLLBACK'); } catch { /* ignore */ }
          console.warn('[ton] credit failed:', e.message);
        }
        break;
      }
    }
    db.prepare("UPDATE ton_deposits SET status='rejected' WHERE status='pending' AND created_at < ?")
      .run(Date.now() - 24 * 3600_000);
  } catch (e) {
    console.warn('[ton] verify failed:', e.message);
  } finally {
    tonVerifying = false;
  }
}

async function tonDepositHandler(req, res) {
  const b = await readBody(req);
  const amount = Number(b.amount);
  const wallet = String(b.wallet || '').trim();
  const cfg = tonSettings();
  if (!wallet) return json(res, 400, { error: 'wallet_required' });
  if (!Number.isFinite(amount) || amount < cfg.depositMin || amount > cfg.max) {
    return json(res, 400, { error: 'amount_range', min: cfg.depositMin, max: cfg.max });
  }
  const depositFeePct = cfg.feesEnabled ? cfg.depositFee : 0;
  const fee = Math.round(amount * depositFeePct * 100) / 10000;
  const credit = Math.round((amount - fee) * 1e6) / 1e6;
  const raw = await tonAccountRaw(wallet);
  const info = db.prepare(`INSERT INTO ton_deposits(user_id, from_raw, from_friendly, wallet, amount, fee_percent, credit, status, created_at)
    VALUES (?,?,?,?,?,?,?,'pending',?)`).run(req.user.id, raw || '', wallet, cfg.wallet, amount, depositFeePct, credit, Date.now());
  setTimeout(() => { verifyTonDeposits().catch(() => {}); }, 6000);
  json(res, 200, { ok: true, id: Number(info.lastInsertRowid), amount, fee, credit });
}

async function tonWithdrawHandler(req, res) {
  const b = await readBody(req);
  const amount = Number(b.amount);
  const address = String(b.address || '').trim();
  const cfg = tonSettings();
  if (!address) return json(res, 400, { error: 'address_required' });
  if (!Number.isFinite(amount) || amount < cfg.withdrawMin || amount > cfg.max) {
    return json(res, 400, { error: 'amount_range', min: cfg.withdrawMin, max: cfg.max });
  }
  const withdrawFeePct = cfg.feesEnabled ? cfg.withdrawFee : 0;
  const fee = Math.round(amount * withdrawFeePct * 100) / 10000;
  const total = Math.round((amount + fee) * 1e6) / 1e6;
  const user = getUser(req.user.id);
  if ((user.ton || 0) + 1e-9 < total) return json(res, 400, { error: 'not_enough_ton' });
  try {
    db.exec('BEGIN');
    db.prepare('UPDATE users SET ton = ton - ? WHERE id=?').run(total, user.id);
    db.prepare(`INSERT INTO ton_withdrawals(user_id, address, amount, fee, total, status, created_at)
      VALUES (?,?,?,?,?,'pending',?)`).run(user.id, address, amount, fee, total, Date.now());
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    console.warn('[ton] withdraw failed:', e.message);
    return json(res, 500, { error: 'server_error' });
  }
  json(res, 200, { ok: true, state: stateFor(getUser(user.id), dayOf()) });
}

async function createUserOfferHandler(req, res) {
  const b = await readBody(req);
  const asset = String(b.asset || '').trim().toUpperCase().slice(0, 12);
  const side = b.side === 'sell' ? 'sell' : 'buy';
  const price = Number(b.price);
  const minAmount = b.min_amount != null && b.min_amount !== '' ? Number(b.min_amount) : null;
  const maxAmount = b.max_amount != null && b.max_amount !== '' ? Number(b.max_amount) : null;
  if (!asset || !Number.isFinite(price) || price <= 0) return json(res, 400, { error: 'bad_offer' });
  if (minAmount != null && (!Number.isFinite(minAmount) || minAmount < 0)) return json(res, 400, { error: 'bad_offer' });
  if (maxAmount != null && (!Number.isFinite(maxAmount) || maxAmount < 0)) return json(res, 400, { error: 'bad_offer' });
  if (minAmount != null && maxAmount != null && minAmount > maxAmount) return json(res, 400, { error: 'bad_offer' });
  const count = db.prepare('SELECT COUNT(*) AS n FROM manual_offers WHERE user_id=? AND active=1').get(req.user.id).n;
  if (count >= 5) return json(res, 409, { error: 'too_many_offers' });
  const advertiser = String(req.user.username || req.user.first_name || 'Пользователь').slice(0, 80);
  const link = String(b.link || '').slice(0, 500);
  db.prepare(`INSERT INTO manual_offers(user_id, asset, fiat, side, price, min_amount, max_amount, advertiser, link, active, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,1,?)`).run(req.user.id, asset, 'USD', side, price, minAmount, maxAmount, advertiser, link, Date.now());
  json(res, 200, { ok: true, state: stateFor(getUser(req.user.id), dayOf()) });
}

async function deleteUserOfferHandler(req, res) {
  const b = await readBody(req);
  const info = db.prepare('DELETE FROM manual_offers WHERE id=? AND user_id=?').run(Number(b.id), req.user.id);
  if (!info.changes) return json(res, 404, { error: 'offer_not_found' });
  json(res, 200, { ok: true, state: stateFor(getUser(req.user.id), dayOf()) });
}

async function buyUsdtHandler(req, res) {
  const b = await readBody(req);
  const amount = Number(b.amount);
  const cfg = tonSettings();
  if (!Number.isFinite(amount) || amount <= 0) return json(res, 400, { error: 'bad_amount' });
  const cost = Math.round(amount * cfg.usdtPrice * 1e6) / 1e6;
  const usdtFeePct = cfg.feesEnabled ? cfg.usdtFee : 0;
  const fee = Math.round(cost * usdtFeePct * 100) / 10000;
  const total = Math.round((cost + fee) * 1e6) / 1e6;
  const user = getUser(req.user.id);
  if ((user.ton || 0) + 1e-9 < total) return json(res, 400, { error: 'not_enough_ton' });
  try {
    db.exec('BEGIN');
    db.prepare('UPDATE users SET ton = ton - ?, usdt = usdt + ? WHERE id=?').run(total, amount, user.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    console.warn('[usdt] buy failed:', e.message);
    return json(res, 500, { error: 'server_error' });
  }
  json(res, 200, { ok: true, cost, fee, total, state: stateFor(getUser(user.id), dayOf()) });
}

async function buyGramHandler(req, res) {
  const b = await readBody(req);
  const amount = Number(b.amount);
  const cfg = tonSettings();
  if (!Number.isFinite(amount) || amount <= 0) return json(res, 400, { error: 'bad_amount' });
  const cost = Math.round(amount * cfg.gramPrice * 1e6) / 1e6;
  const gramFeePct = cfg.feesEnabled ? cfg.gramFee : 0;
  const fee = Math.round(cost * gramFeePct * 100) / 10000;
  const total = Math.round((cost + fee) * 1e6) / 1e6;
  const user = getUser(req.user.id);
  if ((user.ton || 0) + 1e-9 < total) return json(res, 400, { error: 'not_enough_ton' });
  try {
    db.exec('BEGIN');
    db.prepare('UPDATE users SET ton = ton - ?, gram = gram + ? WHERE id=?').run(total, amount, user.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    console.warn('[gram] buy failed:', e.message);
    return json(res, 500, { error: 'server_error' });
  }
  json(res, 200, { ok: true, cost, fee, total, state: stateFor(getUser(user.id), dayOf()) });
}

async function buyBalanceHandler(req, res) {
  const body = await readBody(req);
  const requested = String(body.item || '');
  let base = null;

  if (SHOP[requested]) {
    base = SHOP[requested].price;
  } else if (requested.startsWith('webinar:')) {
    const w = db.prepare('SELECT * FROM webinars WHERE id=? AND active=1').get(Number(requested.slice(8)));
    if (!w) return json(res, 400, { error: 'unknown_item' });
    if (db.prepare('SELECT 1 AS x FROM webinar_access WHERE user_id=? AND webinar_id=?').get(req.user.id, w.id)) {
      return json(res, 409, { error: 'already_owned' });
    }
    base = w.price;
  } else {
    return json(res, 400, { error: 'unknown_item' });
  }

  const discount = walletDiscount();
  const price = Math.ceil((base * (100 - discount)) / 100);
  const user = getUser(req.user.id);
  if ((user.balance || 0) < price) return json(res, 400, { error: 'not_enough_balance' });

  try {
    db.exec('BEGIN');
    db.prepare('UPDATE users SET balance = balance - ? WHERE id=?').run(price, user.id);
    grantItem(user.id, requested);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    console.error('balance purchase failed', e);
    return json(res, 500, { error: 'server_error' });
  }
  json(res, 200, { ok: true, paid: price, discount, state: stateFor(getUser(user.id), dayOf()) });
}

async function redeemHandler(req, res) {
  const body = await readBody(req);
  const asset = String(body.asset || '');
  if (!REDEEM_ASSETS.includes(asset)) return json(res, 400, { error: 'asset_not_supported' });
  const user = getUser(req.user.id);
  if (user.longest < REDEEM_MIN_STREAK) return json(res, 403, { error: 'milestone_locked' });
  if (user.sparks < MIN_REDEEM) return json(res, 400, { error: 'not_enough_sparks' });
  try {
    db.exec('BEGIN');
    db.prepare('UPDATE users SET sparks = sparks - ? WHERE id=?').run(MIN_REDEEM, user.id);
    db.prepare('INSERT INTO redemptions(user_id, sparks, asset, created_at) VALUES(?,?,?,?)')
      .run(user.id, MIN_REDEEM, asset, Date.now());
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    console.error('redeem failed', e);
    return json(res, 500, { error: 'server_error' });
  }
  json(res, 200, { ok: true, state: stateFor(getUser(user.id), dayOf()) });
}

const RATE_CODES = {
  USD: 'Доллар США',
  EUR: 'Евро',
};
const CRYPTO = {
  bitcoin: 'BTC',
  ethereum: 'ETH',
  solana: 'SOL',
  'the-open-network': 'TON',
};
const CRYPTO_NAMES = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', TON: 'Toncoin' };
let ratesCache = { ts: 0, data: null };

async function loadTonPrice() {
  try {
    const r = await fetch('https://tonapi.io/v2/rates?tokens=ton&currencies=usd,rub', {
      headers: { 'user-agent': 'sparks-app/1.0', accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.warn('[rates] tonapi status', r.status);
    const j = await r.json();
    const p = j && j.rates && j.rates.TON && j.rates.TON.prices;
    if (p && Number(p.USD)) {
      return { code: 'TON', name: 'Toncoin', usd: Number(p.USD), rub: Number(p.RUB) || 0 };
    }
  } catch (e) {
    console.warn('[rates] tonapi failed:', e.message);
  }
  return null;
}

async function loadCrypto(usdRub) {
  let list = [];
  try {
    const ids = Object.keys(CRYPTO).join(',');
    const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd,rub`, {
      headers: { 'user-agent': 'sparks-app/1.0', accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.warn('[rates] coingecko status', r.status);
    const j = await r.json();
    list = Object.entries(CRYPTO)
      .map(([id, code]) => ({ code, name: CRYPTO_NAMES[code], usd: j[id] && j[id].usd, rub: j[id] && j[id].rub }))
      .filter((c) => c.usd);
  } catch (e) {
    console.warn('[rates] coingecko failed:', e.message);
  }

  if (!list.length) {
    try {
      const symbols = { BTC: 'BTCUSDT', ETH: 'ETHUSDT', SOL: 'SOLUSDT' };
      const entries = await Promise.all(Object.entries(symbols).map(async ([code, sym]) => {
        const r = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${sym}`, {
          headers: { 'user-agent': 'sparks-app/1.0' },
          signal: AbortSignal.timeout(8000),
        });
        const j = await r.json();
        const usd = Number(j.price);
        if (!Number.isFinite(usd) || usd <= 0) return null;
        return { code, name: CRYPTO_NAMES[code], usd, rub: usdRub ? Math.round(usd * usdRub * 100) / 100 : 0 };
      }));
      list = entries.filter(Boolean);
    } catch (e) {
      console.warn('[rates] binance failed:', e.message);
    }
  }

  if (!list.some((c) => c.code === 'TON')) {
    const ton = await loadTonPrice();
    if (ton) {
      if (!ton.rub && usdRub) ton.rub = Math.round(ton.usd * usdRub * 100) / 100;
      list.push(ton);
    }
  }

  return list;
}

async function loadRatesUpstream() {
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD', {
      headers: { 'user-agent': 'sparks-app/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    const j = await r.json();
    if (j && j.result === 'success' && j.rates && j.rates.RUB) {
      const pairs = Object.entries(RATE_CODES)
        .filter(([code]) => j.rates[code])
        .map(([code, name]) => ({ code, name, value: Math.round((j.rates.RUB / j.rates[code]) * 100) / 100 }));
      return { source: 'open.er-api', date: j.time_last_update_utc || '', updatedAt: Date.now(), pairs };
    }
  } catch (e) {
    console.warn('[rates] open.er-api failed:', e.message);
  }

  const r = await fetch('https://www.cbr.ru/scripts/XML_daily.asp', {
    headers: { 'user-agent': 'sparks-app/1.0' },
    signal: AbortSignal.timeout(8000),
  });
  const xml = await r.text();
  const date = (xml.match(/<ValCurs[^>]*Date="([^"]+)"/) || [])[1] || '';
  const found = {};
  for (const m of xml.matchAll(/<Valute[^>]*>([\s\S]*?)<\/Valute>/g)) {
    const b = m[1];
    const code = (b.match(/<CharCode>([^<]+)<\/CharCode>/) || [])[1];
    const nominal = Number((b.match(/<Nominal>([^<]+)<\/Nominal>/) || [])[1]);
    const val = Number(((b.match(/<Value>([^<]+)<\/Value>/) || [])[1] || '').replace(',', '.'));
    if (code && nominal && val) found[code] = val / nominal;
  }
  const pairs = Object.entries(RATE_CODES)
    .filter(([code]) => found[code])
    .map(([code, name]) => ({ code, name, value: Math.round(found[code] * 100) / 100 }));
  if (!pairs.length) throw new Error('rates_empty');
  return { source: 'cbr', date, updatedAt: Date.now(), pairs };
}

async function getRates(force) {
  if (!force && ratesCache.data && Date.now() - ratesCache.ts < 30 * 60 * 1000) return ratesCache.data;
  const data = await loadRatesUpstream();
  const usdRub = (data.pairs.find((p) => p.code === 'USD') || {}).value || 0;
  data.crypto = await loadCrypto(usdRub);
  ratesCache = { ts: Date.now(), data };
  return data;
}

async function ratesHandler(req, res) {
  const force = new URL(req.url, 'http://localhost').searchParams.get('refresh') === '1';
  try {
    json(res, 200, await getRates(force));
  } catch (e) {
    console.warn('[rates] failed:', e.message);
    json(res, 502, { error: 'rates_unavailable' });
  }
}

const MARKET_SYMBOLS = [
  { symbol: '^GSPC', label: 'S&P 500' },
  { symbol: '^IXIC', label: 'NASDAQ' },
  { symbol: '^DJI', label: 'Dow Jones' },
  { symbol: 'AAPL', label: 'Apple' },
  { symbol: 'TSLA', label: 'Tesla' },
  { symbol: 'NVDA', label: 'Nvidia' },
  { symbol: 'BTC-USD', label: 'Bitcoin' },
  { symbol: 'ETH-USD', label: 'Ethereum' },
];
const marketCache = new Map();

const MARKET_CRYPTO_IDS = { 'BTC-USD': 'bitcoin', 'ETH-USD': 'ethereum' };
const YAHOO_HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
const MARKET_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  accept: 'application/json,text/plain,*/*',
  'accept-language': 'en-US,en;q=0.9',
};

async function fetchYahooSymbol(sym, item) {
  let lastError = 'unknown';
  for (const host of YAHOO_HOSTS) {
    try {
      const r = await fetch(`https://${host}/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=5m&includePrePost=false`, {
        headers: MARKET_HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) {
        lastError = `${host} status ${r.status}`;
        console.warn('[market]', sym, lastError);
        continue;
      }
      const j = await r.json();
      const result = j && j.chart && j.chart.result && j.chart.result[0];
      const meta = (result && result.meta) || {};
      const ts = (result && result.timestamp) || [];
      const closes = (result && result.indicators && result.indicators.quote && result.indicators.quote[0] && result.indicators.quote[0].close) || [];
      const points = [];
      for (let i = 0; i < ts.length; i++) {
        if (closes[i] != null) points.push([ts[i] * 1000, closes[i]]);
      }
      if (!points.length) {
        lastError = `${host} no points`;
        continue;
      }
      return {
        symbol: sym,
        label: item.label,
        name: meta.shortName || meta.longName || item.label,
        currency: meta.currency || '',
        price: meta.regularMarketPrice != null ? meta.regularMarketPrice : points[points.length - 1][1],
        prevClose: meta.chartPreviousClose != null ? meta.chartPreviousClose : (meta.previousClose != null ? meta.previousClose : null),
        changePct: meta.regularMarketChangePercent != null ? meta.regularMarketChangePercent : null,
        points,
        source: 'Yahoo Finance',
        delayed: true,
        updatedAt: Date.now(),
      };
    } catch (e) {
      const cause = e && e.cause ? ` (${e.cause.code || e.cause.message || e.cause})` : '';
      lastError = `${host} ${e.message}${cause}`;
      console.warn('[market]', sym, lastError);
    }
  }
  throw new Error(lastError);
}

const TWELVE_SYMBOLS = {
  '^GSPC': ['SPX', 'SPY'],
  '^IXIC': ['IXIC', 'QQQ'],
  '^DJI': ['DJI', 'DIA'],
  'AAPL': ['AAPL'],
  'TSLA': ['TSLA'],
  'NVDA': ['NVDA'],
  'BTC-USD': ['BTC/USD'],
  'ETH-USD': ['ETH/USD'],
};

async function fetchTwelveSymbol(sym, item) {
  if (!TWELVEDATA_KEY) throw new Error('no TWELVEDATA_KEY');
  const candidates = TWELVE_SYMBOLS[sym] || [sym];
  let lastError = 'no data';
  for (const tsym of candidates) {
    try {
      const r = await fetch(
        `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(tsym)}&interval=5min&outputsize=80&timezone=UTC&apikey=${encodeURIComponent(TWELVEDATA_KEY)}`,
        { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) },
      );
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || j.status === 'error' || !Array.isArray(j.values) || j.values.length < 2) {
        lastError = `${tsym}: ${(j && (j.message || j.status)) || ('http ' + r.status)}`;
        continue;
      }
      const points = j.values.slice().reverse().map((v) => {
        const t = Date.parse(String(v.datetime).replace(' ', 'T') + 'Z');
        return [Number.isFinite(t) ? t : Date.now(), Number(v.close)];
      }).filter(([, p]) => Number.isFinite(p));
      if (points.length < 2) { lastError = `${tsym}: bad points`; continue; }
      const first = points[0][1];
      const last = points[points.length - 1][1];
      const etf = ['SPY', 'QQQ', 'DIA'].includes(tsym);
      return {
        symbol: sym,
        label: item.label,
        name: etf ? `${item.label} (ETF ${tsym})` : item.label,
        currency: 'USD',
        price: last,
        prevClose: first,
        changePct: first ? ((last - first) / first) * 100 : null,
        points,
        source: 'Twelve Data',
        delayed: false,
        updatedAt: Date.now(),
      };
    } catch (e) {
      lastError = `${tsym}: ${e.message}`;
    }
  }
  throw new Error('twelvedata ' + lastError);
}

async function fetchCryptoChart(sym, item) {
  const id = MARKET_CRYPTO_IDS[sym];
  if (!id) throw new Error('no crypto fallback');
  const r = await fetch(`https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=usd&days=1`, {
    headers: { 'user-agent': MARKET_HEADERS['user-agent'], accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error('coingecko status ' + r.status);
  const j = await r.json();
  const points = (j.prices || []).map(([t, p]) => [t, p]).filter(([, p]) => p != null);
  if (points.length < 2) throw new Error('coingecko no points');
  const first = points[0][1];
  const last = points[points.length - 1][1];
  return {
    symbol: sym,
    label: item.label,
    name: item.label,
    currency: 'USD',
    price: last,
    prevClose: first,
    changePct: first ? ((last - first) / first) * 100 : null,
    points,
    source: 'CoinGecko',
    delayed: false,
    updatedAt: Date.now(),
  };
}

async function marketHandler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const sym = String(url.searchParams.get('symbol') || '');
  const item = MARKET_SYMBOLS.find((m) => m.symbol === sym);
  if (!item) return json(res, 400, { error: 'unknown_symbol' });

  const force = url.searchParams.get('refresh') === '1';
  const cached = marketCache.get(sym);
  if (!force && cached && Date.now() - cached.ts < 60_000) return json(res, 200, cached.data);

  try {
    let data = null;
    try {
      data = await fetchYahooSymbol(sym, item);
    } catch (e) {
      console.warn('[market] yahoo failed for', sym, '-', e.message);
    }
    if (!data && TWELVEDATA_KEY) {
      try {
        data = await fetchTwelveSymbol(sym, item);
      } catch (e) {
        console.warn('[market] twelvedata failed for', sym, '-', e.message);
      }
    }
    if (!data && MARKET_CRYPTO_IDS[sym]) {
      data = await fetchCryptoChart(sym, item);
    }
    if (!data) throw new Error('all sources unavailable');
    marketCache.set(sym, { ts: Date.now(), data });
    json(res, 200, data);
  } catch (e) {
    console.warn('[market] failed:', sym, e.message);
    if (cached) return json(res, 200, { ...cached.data, stale: true });
    json(res, 502, { error: 'market_unavailable' });
  }
}

async function ownerCommand(msg, name, arg) {
  const reply = (text) => tgCall('sendMessage', { chat_id: msg.chat.id, text });
  const id = msg.from.id;
  if (name === 'admin' || name === 'help') {
    return reply(`Твой Telegram ID: ${id}\n\nКоманды владельца:\n/give_sparks 999999\n/give_stars 500\n/give_ton 10\n/give_gram 100\n/give_usdt 100\n/give_freeze 5\n/give_boost 24\n/set_streak 30\n/set_level 10\n/give_sub 1\n/give_webinar 1`);
  }
  if (!OWNER_IDS.has(id)) return reply('Команда доступна только владельцу.');

  db.prepare('INSERT OR IGNORE INTO users(id, first_name, created_at) VALUES(?,?,?)')
    .run(id, msg.from.first_name || null, Date.now());

  const n = Number(arg);
  const value = Math.floor(n);
  const valid = Number.isFinite(n) && value >= 0;
  let done = null;

  switch (name) {
    case 'give_sparks':
      if (valid) {
        db.prepare('UPDATE users SET sparks = sparks + ? WHERE id=?').run(value, id);
        done = `+${value} искр`;
      }
      break;
    case 'give_stars':
      if (valid) {
        db.prepare('UPDATE users SET balance = balance + ? WHERE id=?').run(value, id);
        done = `+${value} ⭐ на баланс`;
      }
      break;
    case 'give_ton':
      if (valid) {
        db.prepare('UPDATE users SET ton = ton + ? WHERE id=?').run(value, id);
        done = `+${value} TON`;
      }
      break;
    case 'give_gram':
      if (valid) {
        db.prepare('UPDATE users SET gram = gram + ? WHERE id=?').run(value, id);
        done = `+${value} GRAM`;
      }
      break;
    case 'give_usdt':
      if (valid) {
        db.prepare('UPDATE users SET usdt = usdt + ? WHERE id=?').run(value, id);
        done = `+${value} USDT`;
      }
      break;
    case 'give_freeze':
      if (valid) {
        db.prepare('UPDATE users SET freezes = freezes + ? WHERE id=?').run(value, id);
        done = `+${value} заморозок`;
      }
      break;
    case 'give_boost':
      if (valid && value > 0) {
        db.prepare('UPDATE users SET boost_until = MAX(boost_until, ?) + ? WHERE id=?')
          .run(Date.now(), value * 3600_000, id);
        done = `буст на ${value} ч`;
      }
      break;
    case 'set_streak':
      if (valid) {
        db.prepare('UPDATE users SET streak = ?, longest = MAX(longest, ?) WHERE id=?').run(value, value, id);
        done = `серия = ${value}`;
      }
      break;
    case 'set_level':
      if (valid && value >= 1) {
        db.prepare('UPDATE users SET longest = MAX(longest, ?) WHERE id=?').run((value - 1) * 7, id);
        done = `уровень = ${value}`;
      }
      break;
    case 'give_sub':
      if (valid) {
        const sub = db.prepare('SELECT * FROM subs WHERE id=?').get(value);
        if (sub) {
          const info = db.prepare('INSERT OR IGNORE INTO sub_done(user_id, sub_id, done_at) VALUES(?,?,?)')
            .run(id, sub.id, Date.now());
          if (info.changes) db.prepare('UPDATE users SET sparks = sparks + ? WHERE id=?').run(sub.reward, id);
          done = `подписка #${sub.id} засчитана`;
        }
      }
      break;
    case 'give_webinar':
      if (valid) {
        const w = db.prepare('SELECT * FROM webinars WHERE id=?').get(value);
        if (w) {
          db.prepare('INSERT OR IGNORE INTO webinar_access(user_id, webinar_id, paid_at) VALUES(?,?,?)')
            .run(id, w.id, Date.now());
          done = `доступ к вебинару #${w.id} выдан`;
        }
      }
      break;
    default:
      return reply('Неизвестная команда. Список: /admin');
  }

  return reply(done ? `${done} ✅` : 'Не понял число. Пример: /give_sparks 999999');
}

// ---------- P2P flip feed (Binance / Bybit, USD) ----------
const FLIP_ASSETS = ['BTC', 'ETH', 'SOL', 'USDT'];
const FLIP_FIAT = 'USD';
const FLIP_PER_GROUP = 3;
const FLIP_POLL_MS = 120_000;
const FLIP_STALE_MS = 15 * 60_000;
const FLIP_HEADERS = {
  'content-type': 'application/json',
  'user-agent': MARKET_HEADERS['user-agent'],
};

function saveFlipSource(source, rows) {
  try {
    db.exec('BEGIN');
    db.prepare('DELETE FROM flip_offers WHERE source=?').run(source);
    const ins = db.prepare(`INSERT OR REPLACE INTO flip_offers
      (source, external_id, asset, fiat, side, price, min_amount, max_amount, available, advertiser, link, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
    const now = Date.now();
    for (const r of rows) {
      ins.run(source, r.external_id, r.asset, r.fiat, r.side, r.price,
        r.min_amount ?? null, r.max_amount ?? null, r.available ?? null,
        r.advertiser || '', r.link || '', now);
    }
    db.exec('COMMIT');
    console.log('[flips]', source, 'offers:', rows.length);
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    console.warn('[flips] save failed:', source, e.message);
  }
}

async function fetchBinanceP2P() {
  const out = [];
  let ok = 0;
  for (const asset of FLIP_ASSETS) {
    for (const [tradeType, side] of [['BUY', 'buy'], ['SELL', 'sell']]) {
      try {
        const r = await fetch('https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search', {
          method: 'POST',
          headers: FLIP_HEADERS,
          body: JSON.stringify({ page: 1, rows: 20, payTypes: [], asset, tradeType, fiat: FLIP_FIAT }),
          signal: AbortSignal.timeout(10000),
        });
        if (!r.ok) { console.warn('[flips] binance', asset, tradeType, 'status', r.status); continue; }
        const j = await r.json();
        ok++;
        const mapped = (j && j.data ? j.data : []).map((x) => {
          const adv = x.adv || {};
          const advertiser = x.advertiser || {};
          return {
            external_id: String(adv.advNo || ''),
            asset,
            fiat: FLIP_FIAT,
            side,
            price: Number(adv.price),
            min_amount: Number(adv.minSingleTransAmount),
            max_amount: Number(adv.maxSingleTransAmount),
            available: Number(adv.tradableQuantity || adv.surplusAmount),
            advertiser: advertiser.nickName || '',
            link: advertiser.userNo
              ? `https://p2p.binance.com/en/advertiserDetail?advertiserNo=${advertiser.userNo}`
              : `https://p2p.binance.com/en/trade/all-payments/${asset}?fiat=${FLIP_FIAT}`,
          };
        }).filter((x) => x.external_id && Number.isFinite(x.price) && x.price > 0);
        const sorted = side === 'buy'
          ? mapped.sort((a, b) => a.price - b.price)
          : mapped.sort((a, b) => b.price - a.price);
        out.push(...sorted.slice(0, FLIP_PER_GROUP));
      } catch (e) {
        console.warn('[flips] binance', asset, tradeType, 'failed:', e.message);
      }
    }
  }
  return { ok, rows: out };
}

async function fetchBybitP2P() {
  const out = [];
  let ok = 0;
  for (const asset of FLIP_ASSETS) {
    for (const [apiSide, side] of [['0', 'buy'], ['1', 'sell']]) {
      try {
        const r = await fetch('https://api2.bybit.com/fiat/otc/item/online', {
          method: 'POST',
          headers: FLIP_HEADERS,
          body: JSON.stringify({ userId: '', tokenId: asset, currencyId: FLIP_FIAT, paymentMethod: '', side: apiSide, size: '20', page: '1' }),
          signal: AbortSignal.timeout(10000),
        });
        if (!r.ok) { console.warn('[flips] bybit', asset, side, 'status', r.status); continue; }
        const j = await r.json();
        ok++;
        const items = (j && j.result && j.result.items) || [];
        const mapped = items.map((it) => ({
          external_id: String(it.id || ''),
          asset,
          fiat: FLIP_FIAT,
          side,
          price: Number(it.price),
          min_amount: Number(it.minAmount),
          max_amount: Number(it.maxAmount),
          available: Number(it.quantity),
          advertiser: it.nickName || '',
          link: `https://www.bybit.com/fiat/trade/otc/?actionType=${apiSide}&token=${asset}&fiat=${FLIP_FIAT}`,
        })).filter((x) => x.external_id && Number.isFinite(x.price) && x.price > 0);
        const sorted = side === 'buy'
          ? mapped.sort((a, b) => a.price - b.price)
          : mapped.sort((a, b) => b.price - a.price);
        out.push(...sorted.slice(0, FLIP_PER_GROUP));
      } catch (e) {
        console.warn('[flips] bybit', asset, side, 'failed:', e.message);
      }
    }
  }
  return { ok, rows: out };
}

let flipRefreshing = false;
async function refreshFlips() {
  if (flipRefreshing) return;
  flipRefreshing = true;
  try {
    const [b, by] = await Promise.all([fetchBinanceP2P(), fetchBybitP2P()]);
    if (b.ok) saveFlipSource('binance', b.rows);
    if (by.ok) saveFlipSource('bybit', by.rows);
    db.prepare('DELETE FROM flip_offers WHERE updated_at < ?').run(Date.now() - FLIP_STALE_MS);
  } catch (e) {
    console.warn('[flips] refresh failed:', e.message);
  } finally {
    flipRefreshing = false;
  }
}

async function webhookHandler(req, res) {
  if (WEBHOOK_SECRET && req.headers['x-telegram-bot-api-secret-token'] !== WEBHOOK_SECRET) {
    return send(res, 401);
  }
  const upd = await readBody(req);

  if (upd.pre_checkout_query) {
    fetch(`https://api.telegram.org/bot${BOT_TOKEN}/answerPreCheckoutQuery`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pre_checkout_query_id: upd.pre_checkout_query.id, ok: true }),
    }).catch(() => {});
  }

  const msg = upd.message;
  if (msg && msg.text && msg.chat && msg.chat.type === 'private' && msg.from) {
    const start = /^\/start(?:\s+(\S+))?/.exec(msg.text);
    if (start) {
      const ref = String(start[1] || '').match(/^ref_(\d+)$/);
      if (ref) {
        const inviter = Number(ref[1]);
        if (inviter !== msg.from.id && getUser(inviter)) {
          db.prepare('INSERT OR IGNORE INTO users(id, first_name, created_at) VALUES(?,?,?)')
            .run(msg.from.id, msg.from.first_name || null, Date.now());
          awardReferral(msg.from.id, inviter);
        }
      }
      const body = {
        chat_id: msg.chat.id,
        text: ref
          ? 'Тебя пригласили в «Искры». Открой приложение и сделай первый чекин: получишь +25 искр, а пригласивший — +50.'
          : 'Привет! Это «Искры» — копилка привычек. Выполняй задания, копи серию и зарабатывай искры.',
      };
      if (WEBAPP_URL) {
        body.reply_markup = { inline_keyboard: [[{ text: 'Открыть приложение', web_app: { url: WEBAPP_URL } }]] };
      }
      await tgCall('sendMessage', body);
    } else {
      const cmd = /^\/([a-zA-Z_]+)(?:\s+(\S+))?/.exec(msg.text.trim());
      if (cmd) await ownerCommand(msg, cmd[1].toLowerCase(), cmd[2]);
    }
  }

  const sp = upd.message?.successful_payment;
  if (sp) {
    const orderId = Number(String(sp.invoice_payload || '').replace(/^order:/, ''));
    const order = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
    if (order && order.status === 'pending') {
      try {
        db.exec('BEGIN');
        db.prepare('UPDATE orders SET status=?, charge_id=? WHERE id=?')
          .run('paid', sp.telegram_payment_charge_id || null, orderId);
        grantItem(order.user_id, order.item);
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        console.error('payment grant failed', e);
        return send(res, 500);
      }
    }
  }
  send(res, 200);
}

// ---------- plumbing ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const PUB = path.join(ROOT, '..', 'public');

function json(res, status, data) {
  const buf = Buffer.from(JSON.stringify(data));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length });
  res.end(buf);
}

function send(res, status) {
  const buf = Buffer.from(status === 200 ? 'ok' : 'error');
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'content-length': buf.length });
  res.end(buf);
}

function grantItem(userId, itemId) {
  if (itemId === 'freeze') {
    db.prepare('UPDATE users SET freezes = freezes + 1 WHERE id=?').run(userId);
  } else if (itemId === 'boost') {
    db.prepare('UPDATE users SET boost_until = MAX(boost_until, ?) + ? WHERE id=?')
      .run(Date.now(), 86400_000, userId);
  } else if (itemId.startsWith('webinar:')) {
    db.prepare('INSERT OR IGNORE INTO webinar_access(user_id, webinar_id, paid_at) VALUES(?,?,?)')
      .run(userId, Number(itemId.slice(8)), Date.now());
  } else if (itemId.startsWith('topup:')) {
    const amount = Number(itemId.slice(6));
    if (Number.isInteger(amount) && amount >= 10 && amount <= 10000) {
      db.prepare('UPDATE users SET balance = balance + ? WHERE id=?').run(amount, userId);
    }
  }
}

async function tgCall(method, payload) {
  if (!BOT_TOKEN) return null;
  try {
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const j = await r.json().catch(() => null);
    if (j && !j.ok) console.warn('[tg]', method, j.description);
    return j;
  } catch (e) {
    console.warn('[tg]', method, 'failed', e.message);
    return null;
  }
}

function readBody(req, limit = 100_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('bad_json')); }
    });
    req.on('error', reject);
  });
}

async function adminApi(req, res, url) {
  const list = () => db.prepare('SELECT * FROM webinars ORDER BY id DESC').all();
  if (url.pathname === '/api/admin/webinars' && req.method === 'GET') {
    return json(res, 200, { webinars: list() });
  }
  if (url.pathname === '/api/admin/webinars/save' && req.method === 'POST') {
    const b = await readBody(req);
    const title = String(b.title || '').trim();
    if (!title) return json(res, 400, { error: 'title_required' });
    const vals = [
      title,
      String(b.description || ''),
      String(b.starts_at || ''),
      String(b.link || ''),
      Math.max(1, Number(b.price) || 100),
      b.active === 0 || b.active === false ? 0 : 1,
    ];
    let savedId;
    if (b.id) {
      db.prepare('UPDATE webinars SET title=?, description=?, starts_at=?, link=?, price=?, active=? WHERE id=?')
        .run(...vals, Number(b.id));
      savedId = Number(b.id);
    } else {
      const info = db.prepare('INSERT INTO webinars(title, description, starts_at, link, price, active, created_at) VALUES(?,?,?,?,?,?,?)')
        .run(...vals, Date.now());
      savedId = Number(info.lastInsertRowid);
    }
    console.log('[admin] webinar saved', savedId, title, 'active=' + vals[5]);
    return json(res, 200, { ok: true, webinars: list() });
  }
  if (url.pathname === '/api/admin/webinars/delete' && req.method === 'POST') {
    const b = await readBody(req);
    db.prepare('DELETE FROM webinars WHERE id=?').run(Number(b.id));
    return json(res, 200, { ok: true, webinars: list() });
  }

  const subList = () => db.prepare('SELECT * FROM subs ORDER BY id DESC').all();
  if (url.pathname === '/api/admin/subs' && req.method === 'GET') {
    return json(res, 200, { subs: subList() });
  }
  if (url.pathname === '/api/admin/subs/save' && req.method === 'POST') {
    const b = await readBody(req);
    let channel = String(b.channel || '').trim();
    if (channel.includes('t.me/')) {
      channel = '@' + channel.split('t.me/')[1].replace(/^s\//, '').split(/[?#/]/)[0];
    } else if (channel && !channel.startsWith('@') && !/^-?\d+$/.test(channel)) {
      channel = '@' + channel;
    }
    if (!channel) return json(res, 400, { error: 'channel_required' });
    let link = String(b.link || '').trim();
    if (!link && channel.startsWith('@')) link = `https://t.me/${channel.slice(1)}`;
    const title = String(b.title || '').trim() || 'Подписаться на канал';
    const vals = [title, channel, link, Math.max(1, Number(b.reward) || 10), b.active === 0 || b.active === false ? 0 : 1];
    if (b.id) {
      db.prepare('UPDATE subs SET title=?, channel=?, link=?, reward=?, active=? WHERE id=?').run(...vals, Number(b.id));
    } else {
      db.prepare('INSERT INTO subs(title, channel, link, reward, active, created_at) VALUES(?,?,?,?,?,?)')
        .run(...vals, Date.now());
    }
    return json(res, 200, { ok: true, subs: subList() });
  }
  if (url.pathname === '/api/admin/subs/delete' && req.method === 'POST') {
    const b = await readBody(req);
    db.prepare('DELETE FROM subs WHERE id=?').run(Number(b.id));
    return json(res, 200, { ok: true, subs: subList() });
  }

  const courseList = () => db.prepare('SELECT * FROM courses ORDER BY id DESC').all();
  if (url.pathname === '/api/admin/courses' && req.method === 'GET') {
    return json(res, 200, { courses: courseList() });
  }
  if (url.pathname === '/api/admin/courses/save' && req.method === 'POST') {
    const b = await readBody(req);
    const title = String(b.title || '').trim();
    if (!title) return json(res, 400, { error: 'title_required' });
    const vals = [title, String(b.body || ''), String(b.day || ''), b.active === 0 || b.active === false ? 0 : 1];
    let savedId;
    if (b.id) {
      db.prepare('UPDATE courses SET title=?, body=?, day=?, active=? WHERE id=?').run(...vals, Number(b.id));
      savedId = Number(b.id);
    } else {
      const info = db.prepare('INSERT INTO courses(title, body, day, active, created_at) VALUES(?,?,?,?,?)')
        .run(...vals, Date.now());
      savedId = Number(info.lastInsertRowid);
    }
    console.log('[admin] course saved', savedId, title, 'active=' + vals[3]);
    return json(res, 200, { ok: true, courses: courseList() });
  }
  if (url.pathname === '/api/admin/courses/delete' && req.method === 'POST') {
    const b = await readBody(req);
    db.prepare('DELETE FROM courses WHERE id=?').run(Number(b.id));
    return json(res, 200, { ok: true, courses: courseList() });
  }

  if (url.pathname === '/api/admin/about' && req.method === 'GET') {
    return json(res, 200, { about: aboutText() });
  }
  if (url.pathname === '/api/admin/about/save' && req.method === 'POST') {
    const b = await readBody(req);
    db.prepare("INSERT INTO settings(key, value) VALUES('about', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(String(b.about || '').slice(0, 4000));
    return json(res, 200, { ok: true, about: aboutText() });
  }

  if (url.pathname === '/api/admin/wallet' && req.method === 'GET') {
    return json(res, 200, { discount: walletDiscount() });
  }
  if (url.pathname === '/api/admin/wallet/save' && req.method === 'POST') {
    const b = await readBody(req);
    const discount = Math.max(0, Math.min(90, Number(b.discount) || 0));
    setSetting('wallet_discount', discount);
    return json(res, 200, { ok: true, discount });
  }

  const orderList = () => db.prepare(`SELECT o.*, u.first_name, u.username FROM trade_orders o
    LEFT JOIN users u ON u.id = o.user_id ORDER BY o.id DESC LIMIT 200`).all();
  if (url.pathname === '/api/admin/orders' && req.method === 'GET') {
    return json(res, 200, { orders: orderList() });
  }
  if (url.pathname === '/api/admin/orders/complete' && req.method === 'POST') {
    const b = await readBody(req);
    db.prepare("UPDATE trade_orders SET status='done', completed_at=? WHERE id=?").run(Date.now(), Number(b.id));
    return json(res, 200, { ok: true, orders: orderList() });
  }
  if (url.pathname === '/api/admin/orders/reject' && req.method === 'POST') {
    const b = await readBody(req);
    db.prepare("UPDATE trade_orders SET status='rejected', completed_at=NULL WHERE id=?").run(Number(b.id));
    return json(res, 200, { ok: true, orders: orderList() });
  }
  if (url.pathname === '/api/admin/orders/delete' && req.method === 'POST') {
    const b = await readBody(req);
    db.prepare('DELETE FROM trade_orders WHERE id=?').run(Number(b.id));
    return json(res, 200, { ok: true, orders: orderList() });
  }

  const offerList = () => db.prepare(`SELECT o.*, u.first_name, u.username FROM manual_offers o
    LEFT JOIN users u ON u.id = o.user_id ORDER BY o.id DESC`).all();
  if (url.pathname === '/api/admin/offers' && req.method === 'GET') {
    return json(res, 200, { offers: offerList() });
  }
  if (url.pathname === '/api/admin/offers/save' && req.method === 'POST') {
    const b = await readBody(req);
    const asset = String(b.asset || '').trim().toUpperCase().slice(0, 12);
    const side = b.side === 'sell' ? 'sell' : 'buy';
    const price = Number(b.price);
    if (!asset || !Number.isFinite(price) || price <= 0) return json(res, 400, { error: 'bad_offer' });
    const vals = [
      asset,
      'USD',
      side,
      price,
      b.min_amount != null && b.min_amount !== '' ? Number(b.min_amount) : null,
      b.max_amount != null && b.max_amount !== '' ? Number(b.max_amount) : null,
      String(b.advertiser || '').slice(0, 80),
      String(b.link || '').slice(0, 500),
      b.active === 0 || b.active === false ? 0 : 1,
    ];
    if (b.id) {
      db.prepare(`UPDATE manual_offers SET asset=?, fiat=?, side=?, price=?, min_amount=?, max_amount=?, advertiser=?, link=?, active=? WHERE id=?`)
        .run(...vals, Number(b.id));
    } else {
      db.prepare(`INSERT INTO manual_offers(asset, fiat, side, price, min_amount, max_amount, advertiser, link, active, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).run(...vals, Date.now());
    }
    return json(res, 200, { ok: true, offers: offerList() });
  }
  if (url.pathname === '/api/admin/offers/delete' && req.method === 'POST') {
    const b = await readBody(req);
    db.prepare('DELETE FROM manual_offers WHERE id=?').run(Number(b.id));
    return json(res, 200, { ok: true, offers: offerList() });
  }

  if (url.pathname === '/api/admin/ton/settings' && req.method === 'GET') {
    return json(res, 200, { settings: tonSettings() });
  }
  const transferCols = { stars: 'balance', sparks: 'sparks', ton: 'ton', usdt: 'usdt', gram: 'gram' };
  if (url.pathname === '/api/admin/transfer' && req.method === 'POST') {
    const b = await readBody(req);
    const from = Number(b.from);
    const to = Number(b.to);
    const currency = String(b.currency || '');
    const col = transferCols[currency];
    const amount = Number(b.amount);
    if (!col) return json(res, 400, { error: 'bad_currency' });
    if (!Number.isInteger(from) || !Number.isInteger(to) || from <= 0 || to <= 0) return json(res, 400, { error: 'bad_users' });
    if (from === to) return json(res, 400, { error: 'same_user' });
    if (!Number.isFinite(amount) || amount <= 0) return json(res, 400, { error: 'bad_amount' });
    if ((currency === 'stars' || currency === 'sparks') && !Number.isInteger(amount)) {
      return json(res, 400, { error: 'bad_amount' });
    }
    const sender = getUser(from);
    const receiver = getUser(to);
    if (!sender || !receiver) return json(res, 404, { error: 'user_not_found' });
    if ((sender[col] || 0) + 1e-9 < amount) return json(res, 400, { error: 'not_enough' });
    try {
      db.exec('BEGIN');
      db.prepare(`UPDATE users SET ${col} = ${col} - ? WHERE id=?`).run(amount, from);
      db.prepare(`UPDATE users SET ${col} = ${col} + ? WHERE id=?`).run(amount, to);
      db.prepare('INSERT INTO admin_transfers(from_user, to_user, currency, amount, created_at) VALUES (?,?,?,?,?)')
        .run(from, to, currency, amount, Date.now());
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      console.warn('[transfer] failed:', e.message);
      return json(res, 500, { error: 'server_error' });
    }
    return json(res, 200, { ok: true, transfer: { from, to, currency, amount } });
  }
  if (url.pathname === '/api/admin/transfers' && req.method === 'GET') {
    return json(res, 200, {
      transfers: db.prepare(`SELECT t.*, f.first_name AS from_name, f.username AS from_username,
          u.first_name AS to_name, u.username AS to_username
        FROM admin_transfers t
        LEFT JOIN users f ON f.id = t.from_user
        LEFT JOIN users u ON u.id = t.to_user
        ORDER BY t.id DESC LIMIT 100`).all(),
    });
  }
  if (url.pathname === '/api/admin/ton/fees' && req.method === 'POST') {
    const b = await readBody(req);
    const enabled = b.enabled === 0 || b.enabled === false || b.enabled === '0' ? 0 : 1;
    setSetting('fees_enabled', enabled);
    return json(res, 200, { ok: true, settings: tonSettings() });
  }
  if (url.pathname === '/api/admin/ton/settings/save' && req.method === 'POST') {
    const b = await readBody(req);
    const wallet = String(b.wallet || '').trim();
    const depositFee = Math.max(0, Math.min(50, Number(b.depositFee) || 0));
    const withdrawFee = Math.max(0, Math.min(50, Number(b.withdrawFee) || 0));
    const depositMin = Math.max(0.01, Number(b.depositMin) || 0.1);
    const withdrawMin = Math.max(0.01, Number(b.withdrawMin) || 3);
    const max = Math.max(Math.max(depositMin, withdrawMin), Number(b.max) || 150);
    const gramPrice = Math.max(0.000001, Number(b.gramPrice) || 1);
    const gramFee = Math.max(0, Math.min(50, Number(b.gramFee) || 0));
    const usdtPrice = Math.max(0.000001, Number(b.usdtPrice) || 1);
    const usdtFee = Math.max(0, Math.min(50, Number(b.usdtFee) || 0));
    const feesEnabled = b.feesEnabled === 0 || b.feesEnabled === false || b.feesEnabled === '0' ? 0 : 1;
    setSetting('ton_wallet', wallet);
    setSetting('ton_deposit_fee', depositFee);
    setSetting('ton_withdraw_fee', withdrawFee);
    setSetting('ton_deposit_min', depositMin);
    setSetting('ton_withdraw_min', withdrawMin);
    setSetting('ton_max', max);
    setSetting('gram_price_ton', gramPrice);
    setSetting('gram_fee', gramFee);
    setSetting('usdt_price_ton', usdtPrice);
    setSetting('usdt_fee', usdtFee);
    setSetting('fees_enabled', feesEnabled);
    return json(res, 200, { ok: true, settings: tonSettings() });
  }
  const tonWithdrawalsList = () => db.prepare(`SELECT w.*, u.first_name, u.username FROM ton_withdrawals w
    LEFT JOIN users u ON u.id = w.user_id ORDER BY w.id DESC LIMIT 200`).all();
  if (url.pathname === '/api/admin/ton/withdrawals' && req.method === 'GET') {
    return json(res, 200, { withdrawals: tonWithdrawalsList() });
  }
  if (url.pathname === '/api/admin/ton/withdrawals/complete' && req.method === 'POST') {
    const b = await readBody(req);
    db.prepare("UPDATE ton_withdrawals SET status='sent', processed_at=? WHERE id=? AND status='pending'")
      .run(Date.now(), Number(b.id));
    return json(res, 200, { ok: true, withdrawals: tonWithdrawalsList() });
  }
  if (url.pathname === '/api/admin/ton/withdrawals/reject' && req.method === 'POST') {
    const b = await readBody(req);
    const id = Number(b.id);
    const w = db.prepare("SELECT * FROM ton_withdrawals WHERE id=? AND status='pending'").get(id);
    if (w) {
      try {
        db.exec('BEGIN');
        db.prepare("UPDATE ton_withdrawals SET status='rejected', processed_at=? WHERE id=?").run(Date.now(), id);
        db.prepare('UPDATE users SET ton = ton + ? WHERE id=?').run(w.total, w.user_id);
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        console.warn('[ton] reject failed:', e.message);
        return json(res, 500, { error: 'server_error' });
      }
    }
    return json(res, 200, { ok: true, withdrawals: tonWithdrawalsList() });
  }
  if (url.pathname === '/api/admin/ton/deposits' && req.method === 'GET') {
    return json(res, 200, {
      deposits: db.prepare('SELECT * FROM ton_deposits ORDER BY id DESC LIMIT 200').all(),
    });
  }

  return json(res, 404, { error: 'not_found' });
}

const AUTHED = {
  'GET /api/state': stateHandler,
  'GET /api/rates': ratesHandler,
  'GET /api/market': marketHandler,
  'POST /api/action': actionHandler,
  'POST /api/invoice': invoiceHandler,
  'POST /api/sub': subHandler,
  'POST /api/orders': createOrderHandler,
  'POST /api/orders/complete': completeOrderHandler,
  'POST /api/ton/deposit': tonDepositHandler,
  'POST /api/ton/withdraw': tonWithdrawHandler,
  'POST /api/gram/buy': buyGramHandler,
  'POST /api/usdt/buy': buyUsdtHandler,
  'POST /api/p2p/offer': createUserOfferHandler,
  'POST /api/p2p/offer/delete': deleteUserOfferHandler,
  'POST /api/buy-with-balance': buyBalanceHandler,
  'POST /api/redeem': redeemHandler,
};

async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const key = `${req.method} ${url.pathname}`;

  try {
    if (key === 'GET /api/health') {
      return json(res, 200, {
        ok: true,
        mock: MOCK_PAYMENTS,
        botToken: !!BOT_TOKEN,
        webappUrl: !!WEBAPP_URL,
        adminEnabled: !!ADMIN_KEY,
        twelvedata: !!TWELVEDATA_KEY,
        ownerCommands: OWNER_IDS.size > 0,
      });
    }
    if (key === 'POST /api/telegram/webhook') return await webhookHandler(req, res);

    if (req.method === 'GET' && url.pathname === '/tonconnect-manifest.json') {
      const base = WEBAPP_URL || `https://${req.headers.host}`;
      const buf = Buffer.from(JSON.stringify({ url: base, name: 'CEO BROKER', iconUrl: `${base}/icon.png` }));
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
        'content-length': buf.length,
      });
      res.end(buf);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/admin') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(ADMIN_HTML);
      return;
    }
    if (url.pathname.startsWith('/api/admin/')) {
      if (!ADMIN_KEY) return json(res, 404, { error: 'admin_disabled' });
      const provided = req.headers['x-admin-key'] || url.searchParams.get('key') || '';
      if (provided !== ADMIN_KEY) return json(res, 401, { error: 'forbidden' });
      return await adminApi(req, res, url);
    }

    const fn = AUTHED[key];
    if (fn) {
      const user = authenticate(req);
      if (!user) return json(res, 401, { error: 'unauthorized' });
      req.user = user;
      return await fn(req, res);
    }

    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'not_found' });

    if (req.method === 'GET') {
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const file = path.resolve(PUB, rel);
      if (file.startsWith(PUB + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        const ext = path.extname(file);
        const headers = { 'content-type': MIME[ext] || 'application/octet-stream' };
        if (ext === '.html') headers['cache-control'] = 'no-store';
        res.writeHead(200, headers);
        fs.createReadStream(file).pipe(res);
        return;
      }
      const index = path.join(PUB, 'index.html');
      if (fs.existsSync(index)) {
        res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
        fs.createReadStream(index).pipe(res);
        return;
      }
    }
    send(res, 404);
  } catch (e) {
    console.error('request failed', e);
    if (!res.headersSent) json(res, e.message === 'bad_json' ? 400 : 500, { error: e.message === 'bad_json' ? 'bad_json' : 'server_error' });
  }
}

http.createServer(handler).listen(PORT, () => {
  console.log(`sparks app listening on :${PORT}`);
});

refreshFlips();
setInterval(refreshFlips, FLIP_POLL_MS);
setInterval(() => { verifyTonDeposits().catch(() => {}); }, 30000);
