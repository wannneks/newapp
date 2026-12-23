import { useCallback, useEffect, useMemo, useState } from 'react';
import { TonConnectButton, useTonAddress, useTonConnectUI } from '@tonconnect/ui-react';
import { tg } from './tg.js';
import { api } from './api.js';

const fmtTime = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

const openExternal = (url) => {
  if (!url) return;
  try {
    if (typeof tg.openLink === 'function') { tg.openLink(url); return; }
    if (typeof tg.openTelegramLink === 'function') { tg.openTelegramLink(url); return; }
  } catch (e) { /* fall through */ }
  window.open(url, '_blank');
};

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

const fmtPrice = (v, cur) => {
  const n = Number(v);
  const s = n.toLocaleString('ru-RU', { maximumFractionDigits: n < 1 ? 4 : 2 });
  return cur === 'RUB' ? `${s} ₽` : `$${s}`;
};

const discounted = (price, discount) => Math.ceil((Number(price) * (100 - (Number(discount) || 0))) / 100);
const STAR_USD = 0.013;
const CUR_NAMES = { STAR: 'Звёзды', RUB: 'Рубли', USD: 'Доллары', TON: 'TON' };
const CALC_CURRENCIES = ['RUB', 'USD', 'EUR', 'USDT', 'TON', 'BTC', 'ETH', 'SOL'];
const sourceLabel = (s) => (s === 'binance' ? 'Binance P2P' : s === 'bybit' ? 'Bybit P2P' : s === 'manual' ? 'P2P маркет' : 'P2P пользователь');

function MarketChart({ points, prevClose, up }) {
  if (!points || points.length < 2) return null;
  const W = 340, H = 190, L = 48, R = 8, T = 10, B = 24;
  const pw = W - L - R, ph = H - T - B;
  const vals = points.map((p) => p[1]);
  if (prevClose != null) vals.push(prevClose);
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = max - min || 1;
  const x = (i) => L + (i / (points.length - 1)) * pw;
  const y = (v) => T + ((max - v) / span) * ph;
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
  const color = up ? '#34c759' : '#ff453a';
  const fmt = (v) => Number(v).toLocaleString('ru-RU', { maximumFractionDigits: v < 10 ? 4 : v < 1000 ? 2 : 0 });
  const fmtT = (ms) => new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const gridY = [T, T + ph / 2, T + ph];
  const gridVals = [max, (max + min) / 2, min];
  const midIdx = Math.floor(points.length / 2);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`}>
      {gridY.map((gy, i) => (
        <g key={i}>
          <line x1={L} x2={W - R} y1={gy} y2={gy} stroke="rgba(255,255,255,0.09)" strokeWidth="1" />
          <text x={L - 6} y={gy + 3} textAnchor="end" fontSize="9" fill="var(--hint)">{fmt(gridVals[i])}</text>
        </g>
      ))}
      {prevClose != null && (
        <line x1={L} x2={W - R} y1={y(prevClose)} y2={y(prevClose)} stroke="var(--hint)" strokeWidth="1" strokeDasharray="4 3" opacity="0.85" />
      )}
      <path d={line} fill="none" stroke={color} strokeWidth="1.6" />
      <text x={L} y={H - 6} fontSize="9" fill="var(--hint)">{fmtT(points[0][0])}</text>
      <text x={L + pw / 2} y={H - 6} fontSize="9" fill="var(--hint)" textAnchor="middle">{fmtT(points[midIdx][0])}</text>
      <text x={W - R} y={H - 6} fontSize="9" fill="var(--hint)" textAnchor="end">{fmtT(points[points.length - 1][0])}</text>
    </svg>
  );
}

const TABS = [
  { id: 'home', label: 'Главная' },
  { id: 'profile', label: 'Профиль' },
  { id: 'flips', label: 'P2P' },
  { id: 'orders', label: 'Ордера' },
  { id: 'wallet', label: 'Кошелёк' },
  { id: 'webinars', label: 'Вебинары' },
  { id: 'tasks', label: 'Задания' },
  { id: 'rates', label: 'Курсы' },
  { id: 'shop', label: 'Магазин' },
];

export default function App() {
  const [state, setState] = useState(null);
  const [tab, setTab] = useState('home');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [rates, setRates] = useState(null);
  const [ratesBusy, setRatesBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [page, setPage] = useState(0);
  const [market, setMarket] = useState(null);
  const [marketSym, setMarketSym] = useState('^GSPC');
  const [marketBusy, setMarketBusy] = useState(false);
  const [walletCur, setWalletCur] = useState(() => {
    try {
      const v = localStorage.getItem('walletCur');
      return ['STAR', 'RUB', 'USD', 'TON'].includes(v) ? v : 'STAR';
    } catch { return 'STAR'; }
  });
  const [currencyModal, setCurrencyModal] = useState(false);
  const [topupCustom, setTopupCustom] = useState('');
  const [flipAsset, setFlipAsset] = useState('BTC');
  const [flipSide, setFlipSide] = useState('buy');
  const [proofDrafts, setProofDrafts] = useState({});
  const [calcAmount, setCalcAmount] = useState('1');
  const [calcFrom, setCalcFrom] = useState('TON');
  const [calcTo, setCalcTo] = useState('USD');
  const [tonAmount, setTonAmount] = useState('');
  const [tonWithdrawAmount, setTonWithdrawAmount] = useState('');
  const [tonWithdrawAddr, setTonWithdrawAddr] = useState('');
  const [gramAmount, setGramAmount] = useState('');
  const [usdtAmount, setUsdtAmount] = useState('');
  const [offerAsset, setOfferAsset] = useState('BTC');
  const [offerSide, setOfferSide] = useState('sell');
  const [offerPrice, setOfferPrice] = useState('');
  const [offerMin, setOfferMin] = useState('');
  const [offerMax, setOfferMax] = useState('');
  const [offerLink, setOfferLink] = useState('');
  const userFriendlyAddress = useTonAddress();
  const [tonConnectUI] = useTonConnectUI();

  const startApp = useMemo(() => {
    const p = new URLSearchParams(location.search);
    const dev = p.get('dev');
    if (dev) sessionStorage.setItem('dev', dev);
    return tg.initDataUnsafe?.start_param || p.get('startapp') || '';
  }, []);

  const refresh = useCallback(async () => {
    try {
      setState(await api(`/api/state?start=${encodeURIComponent(startApp)}`));
    } catch (e) {
      setMsg(e.message);
    }
  }, [startApp]);

  useEffect(() => { refresh(); }, [tab, refresh]);

  useEffect(() => {
    const onWake = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    return () => {
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [refresh]);

  useEffect(() => {
    const t = setInterval(refresh, 30000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const loadRates = useCallback(async (force) => {
    setRatesBusy(true);
    try {
      setRates(await api(`/api/rates${force ? '?refresh=1' : ''}`));
    } catch (e) {
      setMsg(e.message === 'rates_unavailable' ? 'Курсы сейчас недоступны, попробуйте позже' : e.message);
    } finally {
      setRatesBusy(false);
    }
  }, []);

  useEffect(() => {
    loadRates(false);
  }, [loadRates]);

  const loadMarket = useCallback(async (sym, force) => {
    setMarketBusy(true);
    try {
      setMarket(await api(`/api/market?symbol=${encodeURIComponent(sym)}${force ? '&refresh=1' : ''}`));
    } catch (e) {
      setMsg(e.message === 'market_unavailable' ? 'Данные рынка временно недоступны' : e.message);
    } finally {
      setMarketBusy(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'home') loadMarket(marketSym, false);
  }, [tab, marketSym, loadMarket]);

  async function act(body) {
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await api('/api/action', { method: 'POST', body: JSON.stringify(body) });
      setState(r.state);
      if (r.started) setMsg('Таймер запущен ⏱');
      else if (body.kind === 'quiz') setMsg(r.correct ? `Верно! +${r.gained} искр` : 'Неверно. Попробуй завтра');
      else setMsg(`+${r.gained} искр`);
      if (body.kind === 'read' && r.started) setTab('journal');
    } catch (e) {
      setMsg(e.message === 'not_ready' ? 'Время ещё не вышло' : e.message === 'no_course' ? 'В Ежедневнике пока нет курсов' : e.message);
    } finally {
      setBusy(false);
    }
  }

  async function checkSub(id) {
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await api('/api/sub', { method: 'POST', body: JSON.stringify({ id }) });
      setState(r.state);
      setMsg(`+${r.gained} искр за подписку`);
    } catch (e) {
      const text = {
        not_subscribed: 'Подписка не найдена. Подпишись и нажми «Проверить» ещё раз',
        check_failed: 'Не удалось проверить подписку. Бот должен быть админом канала',
        already_done: 'Уже выполнено',
      }[e.message];
      setMsg(text || e.message);
    } finally {
      setBusy(false);
    }
  }

  async function buy(item) {
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      const res = await api('/api/invoice', { method: 'POST', body: JSON.stringify({ item }) });
      if (res.mock) {
        await refresh();
        setMsg('Тестовая покупка выдана ✅');
        setBusy(false);
        return;
      }
      tg.openInvoice(res.url, async (status) => {
        setBusy(false);
        if (status === 'paid') {
          setMsg('Оплачено ✅');
          await refresh();
        } else if (status === 'failed') {
          setMsg('Оплата не прошла');
        }
      });
    } catch (e) {
      setMsg(e.message);
      setBusy(false);
    }
  }

  async function startDeal(f) {
    openExternal(f.link);
    if (busy) return;
    setBusy(true);
    try {
      const r = await api('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          source: f.source,
          asset: f.asset,
          side: f.side,
          price: f.price,
          advertiser: f.advertiser,
          link: f.link,
        }),
      });
      setState(r.state);
      setMsg('Ордер создан — после обмена отметь сделку в «Ордерах»');
    } catch (e) {
      setMsg('Ссылка открыта, но ордер сохранить не удалось');
    } finally {
      setBusy(false);
    }
  }

  async function submitProof(id) {
    const proof = String(proofDrafts[id] || '').trim();
    if (!proof) {
      setMsg('Укажи ID ордера или ссылку на сделку');
      return;
    }
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await api('/api/orders/complete', { method: 'POST', body: JSON.stringify({ id, proof }) });
      setState(r.state);
      setMsg('Отправлено на проверку');
    } catch (e) {
      setMsg(e.message === 'proof_required' ? 'Укажи ID ордера или ссылку на сделку' : e.message);
    } finally {
      setBusy(false);
    }
  }

  async function depositTon() {
    if (busy) return;
    const amount = Number(tonAmount);
    if (!userFriendlyAddress) {
      setMsg('Сначала подключите TON-кошелёк');
      return;
    }
    if (userFriendlyAddress.toLowerCase() === String(state.ton.wallet).toLowerCase()) {
      setMsg('Это кошелёк получателя (для приёма TON). Подключите другой кошелёк, с которого будете пополнять.');
      return;
    }
    if (!Number.isFinite(amount) || amount < state.ton.depositMin || amount > state.ton.max) {
      setMsg(`Сумма от ${state.ton.depositMin} до ${state.ton.max} TON`);
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      await tonConnectUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 300,
        messages: [{ address: state.ton.wallet, amount: String(Math.round(amount * 1e9)) }],
      });
      await api('/api/ton/deposit', { method: 'POST', body: JSON.stringify({ amount, wallet: userFriendlyAddress }) });
      setMsg('Транзакция отправлена, ждём подтверждения сети…');
      setTonAmount('');
      setTimeout(refresh, 6000);
    } catch (e) {
      const raw = e && e.message ? String(e.message) : '';
      if (/insufficient balance/i.test(raw)) {
        setMsg('Недостаточно TON на кошельке. Нужно чуть больше суммы — на комиссию сети.');
      } else if (/reject|cancel/i.test(raw)) {
        setMsg('Отправка отменена');
      } else {
        setMsg(raw || 'Не удалось отправить TON');
      }
    } finally {
      setBusy(false);
    }
  }

  async function withdrawTon() {
    if (busy) return;
    const amount = Number(tonWithdrawAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setMsg('Укажите сумму TON');
      return;
    }
    if (!tonWithdrawAddr.trim()) {
      setMsg('Укажите TON-адрес');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const r = await api('/api/ton/withdraw', {
        method: 'POST',
        body: JSON.stringify({ amount, address: tonWithdrawAddr.trim() }),
      });
      setState(r.state);
      setMsg('Заявка на вывод создана');
      setTonWithdrawAmount('');
      setTonWithdrawAddr('');
    } catch (e) {
      const map = {
        not_enough_ton: 'Недостаточно TON на балансе',
        amount_range: `Сумма от ${state.ton.withdrawMin} до ${state.ton.max} TON`,
        address_required: 'Укажите TON-адрес',
      };
      setMsg(map[e.message] || e.message);
    } finally {
      setBusy(false);
    }
  }

  async function createOffer() {
    if (busy) return;
    const price = Number(offerPrice);
    if (!Number.isFinite(price) || price <= 0) {
      setMsg('Укажите цену в USD');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const r = await api('/api/p2p/offer', {
        method: 'POST',
        body: JSON.stringify({
          asset: offerAsset,
          side: offerSide,
          price,
          min_amount: offerMin === '' ? null : Number(offerMin),
          max_amount: offerMax === '' ? null : Number(offerMax),
          link: offerLink,
        }),
      });
      setState(r.state);
      setMsg('Предложение выставлено');
      setOfferPrice('');
      setOfferMin('');
      setOfferMax('');
      setOfferLink('');
    } catch (e) {
      const map = {
        too_many_offers: 'Максимум 5 активных предложений',
        bad_offer: 'Проверьте цену и лимиты',
      };
      setMsg(map[e.message] || e.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteOffer(id) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api('/api/p2p/offer/delete', { method: 'POST', body: JSON.stringify({ id }) });
      setState(r.state);
      setMsg('Предложение удалено');
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function buyUsdt() {
    const amount = Number(usdtAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setMsg('Укажите количество USDT');
      return;
    }
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await api('/api/usdt/buy', { method: 'POST', body: JSON.stringify({ amount }) });
      setState(r.state);
      setMsg(`Куплено ${amount} USDT`);
      setUsdtAmount('');
    } catch (e) {
      setMsg(e.message === 'not_enough_ton' ? 'Недостаточно TON на балансе' : e.message);
    } finally {
      setBusy(false);
    }
  }

  async function buyGram() {
    const amount = Number(gramAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setMsg('Укажите количество GRAM');
      return;
    }
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await api('/api/gram/buy', { method: 'POST', body: JSON.stringify({ amount }) });
      setState(r.state);
      setMsg(`Куплено ${amount} GRAM`);
      setGramAmount('');
    } catch (e) {
      setMsg(e.message === 'not_enough_ton' ? 'Недостаточно TON на балансе' : e.message);
    } finally {
      setBusy(false);
    }
  }

  async function payBalance(item) {
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await api('/api/buy-with-balance', { method: 'POST', body: JSON.stringify({ item }) });
      setState(r.state);
      setMsg(`Оплачено с баланса: −${r.paid} ⭐`);
    } catch (e) {
      const text = {
        not_enough_balance: 'Недостаточно средств на балансе',
        already_owned: 'Уже куплено',
        unknown_item: 'Товар не найден',
      }[e.message];
      setMsg(text || e.message);
    } finally {
      setBusy(false);
    }
  }

  async function redeem() {
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await api('/api/redeem', { method: 'POST', body: JSON.stringify({ asset: 'ton' }) });
      setState(r.state);
      setMsg('Заявка на выплату создана');
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!state) {
    return (
      <div className="wrap">
        <div className="empty">
          {msg === 'unauthorized'
            ? 'Открой приложение через Telegram. Для теста в браузере добавь в адрес ?dev=12345 (и DEV_AUTH=1 в .env).'
            : `Загрузка… ${msg}`}
        </div>
      </div>
    );
  }

  const u = state.user;
  const boosted = u.boost_until > Date.now();
  const refLink = state.referral.link;
  const usdRub = Number(rates?.pairs?.find((p) => p.code === 'USD')?.value) || 83;
  const tonUsd = Number((rates?.crypto || []).find((c) => c.code === 'TON')?.usd);
  const inCur = (bal, cur) => {
    if (cur === 'RUB') return `${Math.round((bal || 0) * STAR_USD * usdRub).toLocaleString('ru-RU')} ₽`;
    if (cur === 'USD') return `$${((bal || 0) * STAR_USD).toFixed(2)}`;
    if (cur === 'TON') {
      return tonUsd ? `${((bal || 0) * STAR_USD / tonUsd).toLocaleString('ru-RU', { maximumFractionDigits: 4 })} TON` : '— TON';
    }
    return `${bal || 0} ⭐`;
  };
  const altCur = walletCur === 'STAR' ? 'RUB' : 'STAR';
  const avatarUrl = tg.initDataUnsafe?.user?.photo_url || '';

  const rubPer = { RUB: 1 };
  const usdVal = Number(rates?.pairs?.find((p) => p.code === 'USD')?.value);
  const eurVal = Number(rates?.pairs?.find((p) => p.code === 'EUR')?.value);
  if (usdVal) { rubPer.USD = usdVal; rubPer.USDT = usdVal; }
  if (eurVal) rubPer.EUR = eurVal;
  for (const c of rates?.crypto || []) {
    if (Number(c.rub)) rubPer[c.code] = Number(c.rub);
  }
  const calcAmountNum = Number(calcAmount);
  const calcResult = Number.isFinite(calcAmountNum) && rubPer[calcFrom] && rubPer[calcTo]
    ? (calcAmountNum * rubPer[calcFrom]) / rubPer[calcTo]
    : null;

  return (
    <div className="wrap">
      <div className="hero">
        <div className="hero-top">
          <span className="who">Привет, {u.first_name || 'друг'} 👋</span>
          <span className="lvl">Ур. {u.level}</span>
        </div>
        <div className="balance" onClick={() => setTab('wallet')}>
          Баланс: <b>{inCur(u.balance || 0, walletCur)}</b> <span>≈ {inCur(u.balance || 0, altCur)}</span>
        </div>
        <div className="stats">
          <div className="stat"><b>{u.streak}</b><span>серия 🔥</span></div>
          <div className="stat"><b>{u.sparks}</b><span>искры ⚡</span></div>
          <div className="stat"><b>{u.freezes}</b><span>заморозки 🧊</span></div>
        </div>
        {boosted && <div className="badge">Буст ×2 активен до {new Date(u.boost_until).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</div>}
      </div>

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'tab active' : 'tab'} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>

      {msg && <div className="toast">{msg}</div>}

      {tab === 'profile' && (
        <div className="list">
          <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            {avatarUrl ? (
              <img src={avatarUrl} alt="" style={{ width: 56, height: 56, borderRadius: '50%', objectFit: 'cover' }} />
            ) : (
              <div style={{ width: 56, height: 56, borderRadius: '50%', background: '#2b3442', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 700 }}>
                {(u.first_name || 'П')[0].toUpperCase()}
              </div>
            )}
            <div>
              <div className="title">{u.first_name || 'Пользователь'}</div>
              <div className="sub">{u.username ? '@' + u.username : 'ID ' + u.id}</div>
              <div className="sub">Уровень {u.level} · до следующего: {7 - (u.longest % 7)} дн. серии</div>
            </div>
          </div>
          <div className="card">
            <div className="title">Статистика</div>
            <div className="stats" style={{ marginTop: 10 }}>
              <div className="stat"><b>{u.sparks}</b><span>искры</span></div>
              <div className="stat"><b>{u.balance || 0}</b><span>баланс ⭐</span></div>
              <div className="stat"><b>{(u.ton || 0).toLocaleString('ru-RU')}</b><span>TON</span></div>
            </div>
            <div className="sub" style={{ marginTop: 10 }}>
              Telegram ID: {u.id} · серия: {u.streak} дн. · рекорд: {u.longest} дн.
            </div>
          </div>
          <div className="card">
            <div className="title">Реферальная программа</div>
            <div className="sub">Приглашено: {state.referral.count}. За друга после чекина: +50 тебе, +25 ему.</div>
            {refLink ? (
              <>
                <div className="sub" style={{ wordBreak: 'break-all', marginTop: 6 }}>{refLink}</div>
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(refLink);
                        setMsg('Ссылка скопирована');
                      } catch {
                        setMsg('Не удалось скопировать ссылку');
                      }
                    }}
                  >Скопировать ссылку</button>
                  <button
                    style={{ background: '#2b3442' }}
                    onClick={() => tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(refLink)}&text=${encodeURIComponent('Копи привычки и собирай искры 🔥')}`)}
                  >Позвать друга</button>
                </div>
              </>
            ) : (
              <div className="sub">Ссылка появится после настройки BOT_USERNAME.</div>
            )}
          </div>
          <div className="note">Профиль строится из данных Telegram. Внутренний баланс не выводится и не обменивается на реальные деньги.</div>
        </div>
      )}

      {tab === 'home' && (
        <div className="list">
          <div className="chips">
            {MARKET_SYMBOLS.map((s) => (
              <button
                key={s.symbol}
                className={s.symbol === marketSym ? 'chip active' : 'chip'}
                onClick={() => setMarketSym(s.symbol)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <div className="card">
            {market && market.symbol === marketSym ? (
              <>
                <div className="row">
                  <div>
                    <div className="title">{market.name}</div>
                    <div className="sub">{market.symbol}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="title">{fmtPrice(market.price, market.currency)}</div>
                    {market.changePct != null && (
                      <div className="sub" style={{ color: market.changePct >= 0 ? '#34c759' : '#ff453a' }}>
                        {market.changePct >= 0 ? '+' : ''}{Number(market.changePct).toFixed(2)}% за день
                      </div>
                    )}
                  </div>
                </div>
                <MarketChart points={market.points} prevClose={market.prevClose} up={(market.changePct || 0) >= 0} />
                {market.prevClose != null && (
                  <div className="sub">
                    Пунктир — закрытие предыдущего дня: {fmtPrice(market.prevClose, market.currency)}
                  </div>
                )}
                <div className="sub">Источник: {market.source} · данные с задержкой, не инвестиционная рекомендация</div>
                <button disabled={marketBusy} onClick={() => loadMarket(marketSym, true)}>
                  {marketBusy ? 'Обновляем…' : 'Обновить график'}
                </button>
              </>
            ) : (
              <div className="sub">{marketBusy ? 'Загрузка графика…' : 'Выберите инструмент'}</div>
            )}
          </div>
          {state.about && (
            <div className="card">
              <div className="title">О боте</div>
              <div className="sub" style={{ whiteSpace: 'pre-wrap' }}>{state.about}</div>
            </div>
          )}
        </div>
      )}

      {tab === 'tasks' && (
        <div className="list">
          {state.tasks.map((t) => {
            const timed = !!t.duration;
            const left = t.started_at ? Math.max(0, Math.ceil((t.started_at + (t.duration || 0) * 1000 - now) / 1000)) : 0;
            return (
              <div className="card row" key={t.kind}>
                <div>
                  <div className="title">{t.title}</div>
                  <div className="sub">+{t.reward} искр</div>
                </div>
                {t.done
                  ? <span className="done">Готово ✓</span>
                  : timed && t.started_at && left > 0
                    ? <span className="done">⏱ {fmtTime(left)}</span>
                    : <button disabled={busy} onClick={() => act({ kind: t.kind })}>
                        {timed ? (t.started_at ? 'Забрать награду' : 'Начать') : 'Выполнить'}
                      </button>}
              </div>
            );
          })}
          <div className="card">
            <div className="title">Викторина дня</div>
            <div className="sub">{state.quiz.question}</div>
            {state.quiz.done
              ? <span className="done">{state.quiz.correct ? 'Верно ✓' : 'Неверно ✗'}</span>
              : state.quiz.options.map((opt, i) => (
                <button key={i} className="opt" disabled={busy} onClick={() => act({ kind: 'quiz', option: i })}>{opt}</button>
              ))}
          </div>
          {state.subs.length > 0 && <div className="title" style={{ marginTop: 6 }}>Подписки</div>}
          {state.subs.map((s) => (
            <div className="card" key={`sub-${s.id}`}>
              <div className="row">
                <div>
                  <div className="title">{s.title}</div>
                  <div className="sub">+{s.reward} искр</div>
                </div>
                {s.done && <span className="done">Готово ✓</span>}
              </div>
              {!s.done && (
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button disabled={busy} onClick={() => tg.openTelegramLink(s.link)}>Подписаться</button>
                  <button disabled={busy} onClick={() => checkSub(s.id)}>Проверить</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'journal' && (
        <div className="list">
          {state.courses.length === 0 ? (
            <div className="card"><div className="sub">Бесплатные курсы появятся позже.</div></div>
          ) : (() => {
            const i = Math.min(page, state.courses.length - 1);
            const c = state.courses[i];
            return (
              <>
                <div className="card">
                  <div className="title">{c.title}</div>
                  {c.day && <div className="sub">🗓 {c.day}</div>}
                  <div className="sub" style={{ whiteSpace: 'pre-wrap' }}>{c.body}</div>
                </div>
                <div className="row">
                  <button disabled={i <= 0} onClick={() => setPage(i - 1)}>← Назад</button>
                  <span className="done">{i + 1} / {state.courses.length}</span>
                  <button disabled={i >= state.courses.length - 1} onClick={() => setPage(i + 1)}>Далее →</button>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {tab === 'rates' && (
        <div className="list">
          <div className="card">
            <div className="title">Крипто-калькулятор</div>
            <div className="sub">Перевод между рублями, долларами, евро, USDT, TON, BTC, ETH и SOL по текущим курсам.</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <input
                type="number"
                inputMode="decimal"
                value={calcAmount}
                onChange={(e) => setCalcAmount(e.target.value)}
                placeholder="Сумма"
                style={{ flex: 1, minWidth: 0, background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 10px', fontSize: 14 }}
              />
              <select
                value={calcFrom}
                onChange={(e) => setCalcFrom(e.target.value)}
                style={{ background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 6px', fontSize: 13 }}
              >
                {CALC_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
              <span className="sub">в</span>
              <select
                value={calcTo}
                onChange={(e) => setCalcTo(e.target.value)}
                style={{ flex: 1, background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 6px', fontSize: 13 }}
              >
                {CALC_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="title" style={{ marginTop: 10 }}>
              {calcResult != null
                ? `= ${Number(calcResult).toLocaleString('ru-RU', { maximumFractionDigits: 6 })} ${calcTo}`
                : 'Курсы ещё загружаются…'}
            </div>
          </div>
          <div className="card">
            <div className="title">Курсы валют к рублю</div>
            <div className="sub">
              {rates ? `Источник: ${rates.source === 'cbr' ? 'ЦБ РФ' : 'open.er-api.com'} · ${rates.date || 'сегодня'}` : 'Загрузка…'}
            </div>
            <button disabled={ratesBusy} onClick={() => loadRates(true)}>
              {ratesBusy ? 'Обновляем…' : 'Обновить курс'}
            </button>
          </div>
          {(rates?.pairs || []).map((p) => (
            <div className="card row" key={p.code}>
              <div>
                <div className="title">{p.code}</div>
                <div className="sub">{p.name}</div>
              </div>
              <div className="title">{p.value.toLocaleString('ru-RU')} ₽</div>
            </div>
          ))}
          {rates && (rates.crypto || []).length > 0 && <div className="title" style={{ marginTop: 6 }}>Криптовалюта</div>}
          {rates && rates.crypto && rates.crypto.length === 0 && (
            <div className="card"><div className="sub">Крипта сейчас недоступна — нажми «Обновить курс» позже.</div></div>
          )}
          {(rates?.crypto || []).map((c) => (
            <div className="card row" key={c.code}>
              <div>
                <div className="title">{c.code}</div>
                <div className="sub">{c.name}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="title">${Number(c.usd).toLocaleString('ru-RU')}</div>
                <div className="sub">{Number(c.rub).toLocaleString('ru-RU')} ₽</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'flips' && (
        <div className="list">
          <div className="chips">
            {['BTC', 'ETH', 'SOL', 'USDT', 'TON'].map((a) => (
              <button key={a} className={flipAsset === a ? 'chip active' : 'chip'} onClick={() => setFlipAsset(a)}>{a}</button>
            ))}
          </div>
          <div className="card">
            <div style={{ display: 'flex', gap: 8 }}>
              <button className={flipSide === 'buy' ? 'chip active' : 'chip'} onClick={() => setFlipSide('buy')}>Купить</button>
              <button className={flipSide === 'sell' ? 'chip active' : 'chip'} onClick={() => setFlipSide('sell')}>Продать</button>
            </div>
            <div className="sub" style={{ marginTop: 8 }}>
              Авто-лента P2P-предложений Binance и Bybit. Цены в USD, обновление каждые ~2 минуты; неактуальные предложения снимаются.
            </div>
            <div className="sub">Не инвестиционная рекомендация. Ссылка ведёт на биржу.</div>
          </div>

          <div className="card">
            <div className="title">Выставить своё предложение</div>
            <div className="chips" style={{ marginTop: 8 }}>
              {['BTC', 'ETH', 'SOL', 'USDT', 'TON'].map((a) => (
                <button key={a} className={offerAsset === a ? 'chip active' : 'chip'} onClick={() => setOfferAsset(a)}>{a}</button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <button className={offerSide === 'sell' ? 'chip active' : 'chip'} onClick={() => setOfferSide('sell')}>Продаю</button>
              <button className={offerSide === 'buy' ? 'chip active' : 'chip'} onClick={() => setOfferSide('buy')}>Покупаю</button>
            </div>
            <div style={{ marginTop: 8 }}>
              <input
                type="number"
                inputMode="decimal"
                value={offerPrice}
                onChange={(e) => setOfferPrice(e.target.value)}
                placeholder="Цена, USD"
                style={{ width: '100%', boxSizing: 'border-box', background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 10px', fontSize: 13 }}
              />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <input
                type="number"
                inputMode="decimal"
                value={offerMin}
                onChange={(e) => setOfferMin(e.target.value)}
                placeholder="Мин. сумма, USD"
                style={{ flex: 1, minWidth: 0, background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 10px', fontSize: 13 }}
              />
              <input
                type="number"
                inputMode="decimal"
                value={offerMax}
                onChange={(e) => setOfferMax(e.target.value)}
                placeholder="Макс. сумма, USD"
                style={{ flex: 1, minWidth: 0, background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 10px', fontSize: 13 }}
              />
            </div>
            <div style={{ marginTop: 8 }}>
              <input
                value={offerLink}
                onChange={(e) => setOfferLink(e.target.value)}
                placeholder="Ссылка на сделку (необязательно)"
                style={{ width: '100%', boxSizing: 'border-box', background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 10px', fontSize: 13 }}
              />
            </div>
            <div style={{ marginTop: 8 }}>
              <button disabled={busy} onClick={createOffer}>Выставить в P2P</button>
            </div>
            <div className="sub">Твои предложения показываются в маркете первыми.</div>
          </div>

          {(state.myOffers || []).length > 0 && (
            <div className="card">
              <div className="title">Мои предложения</div>
              {(state.myOffers || []).map((o) => (
                <div className="row" key={o.id} style={{ marginTop: 8 }}>
                  <div>
                    <div className="title">
                      {o.asset} · {o.side === 'sell' ? 'Продажа' : 'Покупка'} · ${Number(o.price).toLocaleString('ru-RU')}
                    </div>
                    <div className="sub">
                      от ${Number(o.min_amount || 0).toLocaleString('ru-RU')} до ${Number(o.max_amount || 0).toLocaleString('ru-RU')}
                    </div>
                  </div>
                  <button disabled={busy} onClick={() => deleteOffer(o.id)} style={{ background: '#b33' }}>Удалить</button>
                </div>
              ))}
            </div>
          )}

          {(() => {
            const list = (state.flips || []).filter((f) => f.asset === flipAsset && f.side === flipSide);
            if (!list.length) {
              return <div className="card"><div className="sub">Сейчас предложений нет. Лента обновится автоматически.</div></div>;
            }
            return list.map((f, idx) => (
              <div className="card" key={`${f.source}-${f.asset}-${f.side}-${idx}`}>
                <div className="row">
                  <div>
                    <div className="title">{f.asset} · {sourceLabel(f.source)}</div>
                    <div className="sub">{f.side === 'buy' ? 'Продавец' : 'Покупатель'}: {f.advertiser || '—'}</div>
                    <div className="sub">
                      лимит ${Number(f.min_amount || 0).toLocaleString('ru-RU')} – ${Number(f.max_amount || 0).toLocaleString('ru-RU')}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="title">${Number(f.price).toLocaleString('ru-RU', { maximumFractionDigits: f.price < 10 ? 4 : 2 })}</div>
                    <div className="sub">≈ {Math.round(f.price * usdRub).toLocaleString('ru-RU')} ₽</div>
                  </div>
                </div>
                <div style={{ marginTop: 10 }}>
                  <button onClick={() => startDeal(f)}>{f.link ? 'К сделке ↗' : 'Создать ордер'}</button>
                </div>
              </div>
            ));
          })()}
        </div>
      )}

      {tab === 'orders' && (
        <div className="list">
          <div className="card">
            <div className="title">Ордера</div>
            <div className="sub">
              Здесь все сделки, открытые через «P2P». После обмена на бирже укажи ID ордера / ссылку на сделку — админ подтвердит её.
            </div>
          </div>
          {(state.orders || []).length === 0 && (
            <div className="card"><div className="sub">Ордеров пока нет — открой предложение во «Флипе».</div></div>
          )}
          {(state.orders || []).map((o) => {
            const statusText = o.status === 'done' ? 'Проведена ✓'
              : o.status === 'pending' ? 'На проверке'
                : o.status === 'rejected' ? 'Отклонена'
                  : 'Открыта';
            const statusColor = o.status === 'done' ? '#34c759'
              : o.status === 'rejected' ? '#ff453a'
                : 'var(--hint)';
            return (
              <div className="card" key={o.id}>
                <div className="row">
                  <div>
                    <div className="title">{o.asset} · {o.side === 'buy' ? 'Покупка' : 'Продажа'}</div>
                    <div className="sub">{sourceLabel(o.source)} · {o.advertiser || '—'}</div>
                    <div className="sub">{new Date(o.created_at).toLocaleString('ru-RU')}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="title">${Number(o.price).toLocaleString('ru-RU', { maximumFractionDigits: o.price < 10 ? 4 : 2 })}</div>
                    <div className="sub" style={{ color: statusColor }}>{statusText}</div>
                  </div>
                </div>
                {o.proof && <div className="sub">Подтверждение: {o.proof}</div>}
                {o.status === 'open' && (
                  <>
                    <div style={{ marginTop: 10 }}>
                      <input
                        value={proofDrafts[o.id] || ''}
                        onChange={(e) => setProofDrafts({ ...proofDrafts, [o.id]: e.target.value })}
                        placeholder="ID ордера или ссылка на сделку"
                        style={{ width: '100%', boxSizing: 'border-box', background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 10px', fontSize: 13 }}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <button disabled={busy} onClick={() => submitProof(o.id)}>Отправить на проверку</button>
                      {o.link && (
                        <button disabled={busy} onClick={() => openExternal(o.link)} style={{ background: '#2b3442' }}>
                          К сделке ↗
                        </button>
                      )}
                    </div>
                  </>
                )}
                {o.status === 'rejected' && o.link && (
                  <div style={{ marginTop: 8 }}>
                    <button disabled={busy} onClick={() => openExternal(o.link)} style={{ background: '#2b3442' }}>
                      К сделке ↗
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'wallet' && (
        <div className="list">
          <div className="card">
            <div className="title">Кошелёк</div>
            <div className="sub">Баланс: <span style={{ color: 'var(--text)', fontWeight: 600 }}>{inCur(u.balance || 0, walletCur)}</span></div>
            <div className="sub">В других валютах: {inCur(u.balance || 0, altCur)}</div>
            <div className="sub">TON: <span style={{ color: 'var(--text)', fontWeight: 600 }}>{(u.ton || 0).toLocaleString('ru-RU')} TON</span></div>
            <div className="sub">GRAM: <span style={{ color: 'var(--text)', fontWeight: 600 }}>{(u.gram || 0).toLocaleString('ru-RU')} GRAM</span></div>
            <div className="sub">USDT: <span style={{ color: 'var(--text)', fontWeight: 600 }}>{(u.usdt || 0).toLocaleString('ru-RU')} USDT</span></div>
            <div className="sub">Курс условный: 1 ⭐ ≈ $0.013. Баланс внутренний.</div>
            <div className="sub">Скидка при оплате с баланса: {state.wallet.discount}%</div>
            <div className="currency-switch" onClick={() => setCurrencyModal(true)}>
              <span>Валюта: <b>{CUR_NAMES[walletCur] || 'Звёзды'}</b></span>
              <span style={{ color: 'var(--accent)' }}>Сменить ›</span>
            </div>
            <div className="sub">Баланс показывается в выбранной валюте. Вывод и обмен на реальные деньги невозможны.</div>
          </div>
          <div className="card" id="topup">
            <div className="title">Пополнить баланс</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
              {state.wallet.topupAmounts.map((a) => (
                <button key={a} disabled={busy} onClick={() => buy(`topup:${a}`)}>{a} ⭐</button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <input
                type="number"
                min={state.wallet.topupMin}
                max={state.wallet.topupMax}
                value={topupCustom}
                onChange={(e) => setTopupCustom(e.target.value)}
                placeholder="Своя сумма, ⭐"
                style={{ flex: 1, minWidth: 0, background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 10px', fontSize: 13 }}
              />
              <button
                disabled={busy}
                onClick={() => {
                  const n = Number(topupCustom);
                  if (!Number.isInteger(n) || n < state.wallet.topupMin || n > state.wallet.topupMax) {
                    setMsg(`Сумма от ${state.wallet.topupMin} до ${state.wallet.topupMax} ⭐`);
                    return;
                  }
                  buy(`topup:${n}`);
                }}
              >Пополнить</button>
            </div>
            <div className="sub">Любое целое число от {state.wallet.topupMin} до {state.wallet.topupMax} ⭐.</div>
          </div>
          <div className="card">
            <div className="title">TON-кошелёк</div>
            <div className="sub">Подключите TON-кошелёк (Tonkeeper / MyTonWallet) через TON Connect, чтобы пополнять TON-баланс.</div>
            <div style={{ marginTop: 8 }}><TonConnectButton /></div>
            {userFriendlyAddress
              ? <div className="sub" style={{ wordBreak: 'break-all' }}>Подключён: {userFriendlyAddress}</div>
              : <div className="sub">Кошелёк не подключён</div>}
            <div className="sub" style={{ marginTop: 8 }}>
              Пополнение: от {state.ton.depositMin} до {state.ton.max} TON · комиссия {state.ton.feesEnabled ? state.ton.depositFee : 0}%. Баланс TON: {(u.ton || 0).toLocaleString('ru-RU')} TON.
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <input
                type="number"
                inputMode="decimal"
                value={tonAmount}
                onChange={(e) => setTonAmount(e.target.value)}
                placeholder={`Сумма TON (от ${state.ton.depositMin})`}
                style={{ flex: 1, minWidth: 0, background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 10px', fontSize: 13 }}
              />
              <button disabled={busy || !userFriendlyAddress} onClick={depositTon}>Пополнить</button>
            </div>
            <div className="sub" style={{ marginTop: 6, wordBreak: 'break-all' }}>Отправка на кошелёк: {state.ton.wallet}</div>
          </div>

          <div className="card">
            <div className="title">Вывод TON</div>
            <div className="sub">
              Комиссия {state.ton.feesEnabled ? state.ton.withdrawFee : 0}% · мин {state.ton.withdrawMin} · макс {state.ton.max} TON. Выплата выполняется вручную.
            </div>
            <div style={{ marginTop: 8 }}>
              <input
                type="number"
                inputMode="decimal"
                value={tonWithdrawAmount}
                onChange={(e) => setTonWithdrawAmount(e.target.value)}
                placeholder="Сумма к выводу, TON"
                style={{ width: '100%', boxSizing: 'border-box', background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 10px', fontSize: 13 }}
              />
            </div>
            <div style={{ marginTop: 8 }}>
              <input
                value={tonWithdrawAddr}
                onChange={(e) => setTonWithdrawAddr(e.target.value)}
                placeholder="Ваш TON-адрес (UQ...)"
                style={{ width: '100%', boxSizing: 'border-box', background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 10px', fontSize: 13 }}
              />
            </div>
            <div style={{ marginTop: 8 }}>
              <button disabled={busy} onClick={withdrawTon}>Оставить заявку на вывод</button>
            </div>
            {(state.tonWithdrawals || []).length > 0 && (
              <div style={{ marginTop: 10 }}>
                {(state.tonWithdrawals || []).map((w) => (
                  <div className="sub" key={w.id}>
                    #{w.id} · {Number(w.amount).toLocaleString('ru-RU')} TON · {w.status === 'pending' ? 'на обработке' : w.status === 'sent' ? 'отправлено' : 'отклонено'} · {w.address.slice(0, 6)}…{w.address.slice(-4)}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <div className="title">Купить GRAM</div>
            <div className="sub">
              Курс: 1 GRAM = {state.ton.gramPrice} TON · комиссия {state.ton.feesEnabled ? state.ton.gramFee : 0}%. Оплата с TON-баланса.
            </div>
            <div className="sub">
              У тебя: {(u.ton || 0).toLocaleString('ru-RU')} TON · {(u.gram || 0).toLocaleString('ru-RU')} GRAM
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <input
                type="number"
                inputMode="decimal"
                value={gramAmount}
                onChange={(e) => setGramAmount(e.target.value)}
                placeholder="Сколько GRAM купить"
                style={{ flex: 1, minWidth: 0, background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 10px', fontSize: 13 }}
              />
              <button disabled={busy} onClick={buyGram}>Купить</button>
            </div>
            {Number(gramAmount) > 0 && (() => {
              const cost = Math.round(Number(gramAmount) * Number(state.ton.gramPrice) * 1e6) / 1e6;
              const gramFeePct = state.ton.feesEnabled ? Number(state.ton.gramFee) : 0;
              const fee = Math.round(cost * gramFeePct * 100) / 10000;
              const total = Math.round((cost + fee) * 1e6) / 1e6;
              return <div className="sub">Стоимость: {cost} TON + комиссия {fee} TON = {total} TON</div>;
            })()}
          </div>

          <div className="card">
            <div className="title">Купить USDT</div>
            <div className="sub">
              Курс: 1 USDT = {state.ton.usdtPrice} TON · комиссия {state.ton.feesEnabled ? state.ton.usdtFee : 0}%. Оплата с TON-баланса.
            </div>
            <div className="sub">
              У тебя: {(u.ton || 0).toLocaleString('ru-RU')} TON · {(u.usdt || 0).toLocaleString('ru-RU')} USDT
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <input
                type="number"
                inputMode="decimal"
                value={usdtAmount}
                onChange={(e) => setUsdtAmount(e.target.value)}
                placeholder="Сколько USDT купить"
                style={{ flex: 1, minWidth: 0, background: '#0f1115', color: 'var(--text)', border: '1px solid #2a2f3a', borderRadius: 10, padding: '9px 12px', fontSize: 16 }}
              />
              <button disabled={busy} onClick={buyUsdt}>Купить</button>
            </div>
            {Number(usdtAmount) > 0 && (() => {
              const cost = Math.round(Number(usdtAmount) * Number(state.ton.usdtPrice) * 1e6) / 1e6;
              const usdtFeePct = state.ton.feesEnabled ? Number(state.ton.usdtFee) : 0;
              const fee = Math.round(cost * usdtFeePct * 100) / 10000;
              const total = Math.round((cost + fee) * 1e6) / 1e6;
              return <div className="sub">Стоимость: {cost} TON + комиссия {fee} TON = {total} TON</div>;
            })()}
          </div>

          {currencyModal && (
            <div className="modal-backdrop" onClick={() => setCurrencyModal(false)}>
              <div className="modal" onClick={(e) => e.stopPropagation()}>
                <div className="title" style={{ marginBottom: 6 }}>Валюта</div>
                {['RUB', 'USD', 'TON', 'STAR'].map((cur) => (
                  <div
                    key={cur}
                    className="currency-row"
                    onClick={() => {
                      setWalletCur(cur);
                      try { localStorage.setItem('walletCur', cur); } catch { /* ignore */ }
                    }}
                  >
                    <span className="currency-name">{CUR_NAMES[cur]}</span>
                    <span className="currency-val">
                      {inCur(u.balance || 0, cur)}{' '}
                      <span className={walletCur === cur ? 'radio-on' : 'radio'}>{walletCur === cur ? '●' : '○'}</span>
                    </span>
                  </div>
                ))}
                <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                  <button style={{ flex: 1, background: '#2b3442' }} onClick={() => setCurrencyModal(false)}>Кошелёк</button>
                  <button
                    style={{ flex: 1 }}
                    onClick={() => {
                      setCurrencyModal(false);
                      setTimeout(() => document.getElementById('topup')?.scrollIntoView({ behavior: 'smooth' }), 60);
                    }}
                  >Пополнить</button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'shop' && (
        <div className="list">
          {state.shop.map((item) => {
            const bprice = discounted(item.price, state.wallet.discount);
            return (
              <div className="card" key={item.id}>
                <div className="row">
                  <div>
                    <div className="title">{item.title}</div>
                    <div className="sub">{item.desc}</div>
                  </div>
                  <button disabled={busy} onClick={() => buy(item.id)}>{item.price} ⭐</button>
                </div>
                <div style={{ marginTop: 10 }}>
                  <button disabled={busy || u.balance < bprice} onClick={() => payBalance(item.id)} style={{ background: '#2b3442' }}>
                    С баланса · {bprice} ⭐
                  </button>
                </div>
              </div>
            );
          })}
          <div className="note">Покупки проходят через Telegram Stars или с внутреннего баланса. Искры нельзя купить — только заработать.</div>
        </div>
      )}

      {tab === 'webinars' && (
        <div className="list">
          {state.webinars.length === 0 && (
            <div className="card"><div className="sub">Закрытых вебинаров пока нет.</div></div>
          )}
          {state.webinars.map((w) => (
            <div className="card" key={w.id}>
              <div className="title">{w.title}</div>
              {w.starts_at && <div className="sub">🗓 {w.starts_at}</div>}
              {w.description && <div className="sub">{w.description}</div>}
              {w.owned
                ? (w.link
                  ? <button disabled={busy} onClick={() => openExternal(w.link)}>Открыть вебинар</button>
                  : <div className="sub">Доступ открыт — ссылка появится позже.</div>)
                : (
                  <>
                    <button disabled={busy} onClick={() => buy(`webinar:${w.id}`)}>Купить доступ · {w.price} ⭐</button>
                    <div style={{ marginTop: 10 }}>
                      <button
                        disabled={busy || u.balance < discounted(w.price, state.wallet.discount)}
                        onClick={() => payBalance(`webinar:${w.id}`)}
                        style={{ background: '#2b3442' }}
                      >
                        С баланса · {discounted(w.price, state.wallet.discount)} ⭐
                      </button>
                    </div>
                  </>
                )}
            </div>
          ))}
        </div>
      )}

      {tab === 'season' && (
        <div className="list">
          <div className="card">
            <div className="title">Конвертация в TON</div>
            <div className="sub">
              1 TON = {state.redeem.rate} искр. Минимум: {state.redeem.min} искр и серия {state.redeem.minStreak} дней.
            </div>
            <div className="sub">У тебя: {u.sparks} искр, лучшая серия: {u.longest} дн. Заявок в обработке: {state.redeem.pending}.</div>
            <button disabled={busy || !state.redeem.unlocked || u.sparks < state.redeem.min} onClick={redeem}>
              {state.redeem.unlocked ? 'Оставить заявку на вывод' : `Открой после серии ${state.redeem.minStreak} дней`}
            </button>
          </div>
          <div className="card">
            <div className="title">Друзья</div>
            <div className="sub">
              Приглашено: {state.referral.count}. За друга, который сделает чекин: +50 искр тебе, +25 ему.
            </div>
            <div className="sub">
              Ссылка открывает чат с ботом — он пришлёт кнопку «Открыть приложение».
            </div>
            {refLink
              ? <button disabled={busy} onClick={() => tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(refLink)}&text=${encodeURIComponent('Копи привычки и собирай искры 🔥')}`)}>Позвать друга</button>
              : <div className="sub">Ссылка появится после настройки BOT_USERNAME.</div>}
          </div>
          <div className="note">Внутренние искры не являются токеном и не продаются. Заявки на TON обрабатываются вручную (MVP).</div>
        </div>
      )}
    </div>
  );
}
