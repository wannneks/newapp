// Safe wrapper: works in Telegram and in a plain browser (telegram-web-app.js may be blocked).
const raw = typeof window !== 'undefined' && window.Telegram && window.Telegram.WebApp;

export const tg = raw || {
  initData: '',
  initDataUnsafe: {},
  ready() {},
  expand() {},
  openInvoice() { alert('Оплата Stars доступна только внутри Telegram'); },
  openTelegramLink(url) { window.open(url, '_blank'); },
  openLink(url) { window.open(url, '_blank'); },
};
