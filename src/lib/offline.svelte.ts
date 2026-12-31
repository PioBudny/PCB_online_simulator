// Offline version: the service worker (src/offline/sw.js) keeps the whole site in the browser, and the page can be
// installed as an app (a window of its own, a start menu / home screen icon).

type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

export const offline = $state({
  /** Every file is kept in the browser: the page opens without internet. */
  ready: false,
  /** The browser offers its install window (Chrome, Edge). */
  installable: false,
  /** Running as the installed app. */
  installed: false,
});
let prompt: InstallPrompt | null = null;

/** Registers the service worker (built site only: the dev server changes files all the time). */
export function startOffline() {
  offline.installed = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // shown from Options → Install as an app instead of at once
    prompt = e as InstallPrompt;
    offline.installable = true;
  });
  addEventListener('appinstalled', () => ((prompt = null), (offline.installable = false), (offline.installed = true)));
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register('./sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => (offline.ready = true))
    .catch(() => {});
}

/** Opens the browser's install window; false where the browser has none (then the user is told how to do it). */
export async function install(): Promise<boolean> {
  if (!prompt) return false;
  const p = prompt;
  await p.prompt();
  const { outcome } = await p.userChoice;
  if (outcome === 'accepted') (prompt = null), (offline.installable = false);
  return true;
}
