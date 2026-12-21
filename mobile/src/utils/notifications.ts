import * as Notifications from 'expo-notifications';
import { Platform, Vibration } from 'react-native';
import { tableLabel } from './tableLabel';

const ORDER_EVENT_TYPES = new Set([
  'new_order', 'new_delivery_order', 'order_preparing', 'order_ready',
  'order_served', 'order_completed', 'order_cancelled', 'printer_error',
]);

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data as Record<string, string> | undefined;
    // Order/printer events: banner suppressed — in-app NotificationToast replaces it.
    // Sound still plays via shouldPlaySound=true.
    // Chat and lead notifications: banner shown normally so admin sees them in foreground.
    const isOrderEvent = ORDER_EVENT_TYPES.has(data?.eventType ?? '');
    return {
      shouldShowBanner: !isOrderEvent,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    };
  },
});

// ChannelAwareTriggerInput — immediate delivery, no AlarmManager required
const orderTrigger = (): Notifications.ChannelAwareTriggerInput => ({
  channelId: 'order_alerts_v3',
});

const chatTrigger = (): Notifications.ChannelAwareTriggerInput => ({
  channelId: 'chat_alerts_v2',
});

// Returns true if notifications are permitted, false if denied
export const setupNotifications = async (): Promise<boolean> => {
  if (Platform.OS !== 'android') return true;

  // Create channels first — Android permits this even without POST_NOTIFICATIONS
  // v3: force channel recreation to ensure order_alert.wav is applied.
  // Android caches channel settings and ignores updates to an existing channel,
  // so the version suffix must be bumped whenever the sound configuration changes.
  try {
    await Notifications.setNotificationChannelAsync('order_alerts_v3', {
      name: 'New Order Alerts',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 200, 100, 300],
      lightColor: '#E8380D',
      enableVibrate: true,
      sound: 'order_alert.wav',
    });
  } catch {}

  try {
    await Notifications.setNotificationChannelAsync('chat_alerts_v2', {
      name: 'Customer Chat',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 150, 80, 150],
      lightColor: '#E8380D',
      enableVibrate: true,
    });
  } catch {}

  try {
    await Notifications.setNotificationChannelAsync('status_alerts_v3', {
      name: 'Order Status Alerts',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 150, 80, 150],
      lightColor: '#E8380D',
      enableVibrate: true,
      sound: 'order_alert.wav',
    });
  } catch {}

  try {
    await Notifications.setNotificationChannelAsync('printer_alerts_v2', {
      name: 'Printer Alerts',
      importance: Notifications.AndroidImportance.DEFAULT,
      vibrationPattern: [0, 200, 100, 200],
      enableVibrate: true,
    });
  } catch {}

  try {
    await Notifications.setNotificationChannelAsync('lead_alerts', {
      name: 'Lead & Demo Alerts',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 100, 250],
      lightColor: '#3B82F6',
      enableVibrate: true,
      sound: 'order_alert.wav',
    });
  } catch {}

  try {
    const { status } = await Notifications.requestPermissionsAsync();
    return status === 'granted';
  } catch {
    return false;
  }
};

export const notifyChatMessage = async (
  tableNumber: string,
  message: string,
): Promise<void> => {
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `Table ${tableNumber}`,
        body: message.startsWith('[Waiter Request]')
          ? message.replace('[Waiter Request] ', 'Waiter request: ')
          : message,
        data: { type: 'chat', tableNumber },
      },
      trigger: chatTrigger(),
    });
  } catch {}
};

export const notifyNewOrder = async (
  tableNumber: string,
  grandTotal: number,
  itemCount: number,
  currency = '₹',
): Promise<void> => {
  Vibration.vibrate([0, 200, 100, 300]);
  try {
    const table = tableNumber ? tableLabel(tableNumber) : 'Walk-in';
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'New Order!',
        body: `${table} · ${itemCount} item${itemCount !== 1 ? 's' : ''} · ${currency}${grandTotal.toFixed(0)}`,
        sound: 'order_alert.wav',
      },
      trigger: orderTrigger(),
    });
  } catch {}
};

// ── Kitchen Display alerts ────────────────────────────────────────────────────

export const notifyNewKitchenOrder = async (): Promise<void> => {
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'New Order!',
        body: 'New order received in kitchen',
        sound: 'order_alert.wav',
        data: { type: 'kitchen_new_order' },
      },
      trigger: orderTrigger(),
    });
  } catch {}
};

export const notifyOrderPreparing = async (tableNumber: string, orderNumber: string): Promise<void> => {
  try {
    const label = tableNumber ? tableLabel(tableNumber) : `Order ${orderNumber}`;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Preparing',
        body: `${label} is being prepared`,
        data: { type: 'order_preparing' },
      },
      trigger: orderTrigger(),
    });
  } catch {}
};

export const notifyOrderReady = async (tableNumber: string, orderNumber: string): Promise<void> => {
  try {
    const label = tableNumber ? tableLabel(tableNumber) : `Order ${orderNumber}`;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Order Ready!',
        body: `${label} is ready to serve`,
        sound: 'order_alert.wav',
        data: { type: 'order_ready' },
      },
      trigger: orderTrigger(),
    });
  } catch {}
};

// ── Super Admin Lead Alerts ───────────────────────────────────────────────────

const leadTrigger = (): Notifications.ChannelAwareTriggerInput => ({
  channelId: 'lead_alerts',
});

export const notifyNewLead = async (
  companyName: string,
  phone: string,
  isDemo = true,
): Promise<void> => {
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: isDemo ? 'New Demo Request' : 'New Lead',
        body: `${companyName} — ${phone}`,
        sound: 'order_alert.wav',
        data: { type: 'new_lead' },
      },
      trigger: leadTrigger(),
    });
  } catch {}
};
