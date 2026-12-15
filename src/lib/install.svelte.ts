interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const install = $state({
  prompt: null as InstallPrompt | null,
  installed: false,
  ios: false
});

// The install prompt can arrive well before the profile dialog opens.
export function watchInstall() {
  install.installed =
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  install.ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function ready(event: Event) {
    event.preventDefault();
    install.prompt = event as InstallPrompt;
  }
  function installed() {
    install.installed = true;
    install.prompt = null;
  }
  window.addEventListener('beforeinstallprompt', ready);
  window.addEventListener('appinstalled', installed);
  return () => {
    window.removeEventListener('beforeinstallprompt', ready);
    window.removeEventListener('appinstalled', installed);
  };
}

export async function installApp() {
  const prompt = install.prompt;
  if (!prompt) return;
  install.prompt = null;
  try {
    await prompt.prompt();
    if ((await prompt.userChoice).outcome === 'accepted') install.installed = true;
  } catch {
    // The profile falls back to the manual instructions when a prompt expires.
  }
}
