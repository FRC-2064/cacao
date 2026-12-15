import { api } from '../../convex/_generated/api';
import { sessionHash } from './auth/google.svelte';
import { getConvexClient } from './convex/client';

export function supportsPush() {
  return (
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function notificationsEnabled() {
  if (Notification.permission !== 'granted') return false;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  const client = getConvexClient();
  if (!subscription || !client) return false;
  return client.query(api.notifications.enabled, {
    secretHash: await sessionHash(),
    endpoint: subscription.endpoint
  });
}

export async function setNotifications(enabled: boolean) {
  const client = getConvexClient();
  if (!client) throw new Error('Connection unavailable.');
  // Permission must be requested directly from the user's gesture, including on iOS.
  if (enabled && (await Notification.requestPermission()) !== 'granted') return false;
  const secretHash = await sessionHash();
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration?.active) throw new Error('Service worker is not ready.');
  const manager = registration.pushManager;
  const existing = await manager.getSubscription();
  if (!enabled) {
    await client.mutation(api.notifications.setSubscription, { secretHash, subscription: null });
    await existing?.unsubscribe().catch(() => {});
    return false;
  }

  const key = await client.action(api.webPush.publicKey, {});
  const applicationServerKey = Uint8Array.from(
    atob(key.replace(/-/g, '+').replace(/_/g, '/')),
    (char) => char.charCodeAt(0)
  );
  // A previously installed deployment may have used a different VAPID key.
  const oldKey = existing?.options.applicationServerKey;
  if (oldKey && new Uint8Array(oldKey).toString() !== applicationServerKey.toString()) {
    await existing?.unsubscribe();
  }
  const subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const keys = subscription.toJSON().keys;
  if (!keys?.auth || !keys.p256dh) throw new Error('Subscription keys unavailable.');
  await client.mutation(api.notifications.setSubscription, {
    secretHash,
    subscription: {
      endpoint: subscription.endpoint,
      keys: { auth: keys.auth, p256dh: keys.p256dh }
    }
  });
  return true;
}
