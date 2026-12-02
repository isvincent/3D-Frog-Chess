/**
 * PWA：Service Worker 註冊、新版本提示、安裝按鈕、離線狀態提示。
 */
export function initPWA({ toast, installButton }) {
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  /* ---------- 安裝到主畫面 ---------- */
  let deferredPrompt = null;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (installButton) installButton.hidden = false;
  });

  installButton?.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') toast('🐸 正在安裝荷塘青蛙棋…');
    deferredPrompt = null;
    installButton.hidden = true;
  });

  window.addEventListener('appinstalled', () => {
    if (installButton) installButton.hidden = true;
    toast('✅ 已安裝！可以從主畫面直接開啟，也能離線遊玩。');
  });

  // iOS Safari 沒有 beforeinstallprompt，於說明視窗顯示手動安裝教學
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const iosTip = document.getElementById('ios-install-tip');
  if (iosTip) iosTip.hidden = !(isIOS && !isStandalone);

  /* ---------- 連線狀態 ---------- */
  window.addEventListener('offline', () => toast('📴 目前離線：已快取的內容仍可繼續遊玩'));
  window.addEventListener('online', () => toast('📶 已恢復連線'));

  /* ---------- Service Worker ---------- */
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;

  const register = async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });

      const promptUpdate = (worker) => {
        toast('🆕 有新版本可用', {
          action: '立即更新',
          duration: 0,
          onAction: () => worker.postMessage({ type: 'SKIP_WAITING' })
        });
      };

      if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg.waiting);

      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed') {
            if (navigator.serviceWorker.controller) promptUpdate(nw);
            else toast('📦 已完成離線快取，下次沒網路也能玩！');
          }
        });
      });

      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) return;
        reloading = true;
        location.reload();
      });

      // 每小時檢查一次更新（長時間開著的平板 / 教室電腦）
      setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
    } catch (err) {
      console.warn('Service Worker 註冊失敗：', err);
    }
  };

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
