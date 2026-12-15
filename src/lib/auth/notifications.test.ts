import { afterEach, expect, test, vi } from 'vitest';
import { hashSecret } from '../../../convex/sessionHash';
import { notificationsEnabled, setNotifications } from '../notifications';
import { signOut } from './google.svelte';

const client = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  action: vi.fn()
}));
vi.mock('../convex/client', () => ({ getConvexClient: () => client }));

function device(permission: NotificationPermission) {
  const requestPermission = vi.fn().mockResolvedValue(permission);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/browser';
  const keys = { p256dh: 'B'.padEnd(87, 'a'), auth: 'a'.repeat(22) };
  const unsubscribe = vi.fn().mockResolvedValue(true);
  const subscription = { endpoint, toJSON: () => ({ keys }), unsubscribe };
  const manager = {
    subscribe: vi.fn().mockResolvedValue(subscription),
    getSubscription: vi.fn().mockResolvedValue(null)
  };
  vi.stubGlobal('navigator', {
    serviceWorker: { getRegistration: async () => ({ active: true, pushManager: manager }) }
  });
  vi.stubGlobal('Notification', { permission, requestPermission });
  vi.stubGlobal('localStorage', { getItem: () => 'session-secret', removeItem: vi.fn() });
  client.action.mockResolvedValue(keys.p256dh);
  return { requestPermission, manager, subscription, keys, endpoint, unsubscribe };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

test('checking the switch never prompts, and denial never registers a device', async () => {
  const { requestPermission, manager } = device('denied');
  expect(await notificationsEnabled()).toBe(false);
  expect(requestPermission).not.toHaveBeenCalled();
  expect(await setNotifications(true)).toBe(false);
  expect(manager.subscribe).not.toHaveBeenCalled();
  expect(client.mutation).not.toHaveBeenCalled();
});

test('enabling and disabling push uses the session hash and only this device', async () => {
  const { manager, subscription, endpoint, keys, unsubscribe } = device('granted');
  const secretHash = await hashSecret('session-secret');
  expect(await setNotifications(true)).toBe(true);
  expect(manager.subscribe).toHaveBeenCalledWith({
    userVisibleOnly: true,
    applicationServerKey: expect.any(Uint8Array)
  });
  expect(client.mutation.mock.calls[0][1]).toEqual({
    secretHash,
    subscription: { endpoint, keys }
  });
  manager.getSubscription.mockResolvedValue(subscription);
  client.query.mockResolvedValue(true);
  expect(await notificationsEnabled()).toBe(true);
  expect(client.query.mock.calls[0][1]).toEqual({ secretHash, endpoint });
  expect(await setNotifications(false)).toBe(false);
  expect(client.mutation.mock.calls[1][1]).toEqual({ secretHash, subscription: null });
  expect(unsubscribe).toHaveBeenCalledOnce();
});

test('signing out revokes browser push even when the server is unreachable', async () => {
  const { manager, subscription, unsubscribe } = device('granted');
  manager.getSubscription.mockResolvedValue(subscription);
  vi.stubGlobal('window', { location: { href: '/dashboard' } });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Offline')));
  await signOut();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(window.location.href).toBe('/');
});
