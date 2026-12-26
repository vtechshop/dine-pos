import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, FlatList,
  ActivityIndicator, StatusBar, ScrollView, Modal, Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { io, Socket } from 'socket.io-client';
import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types';
import {
  getKitchenOrders, updateKitchenOrderStatus, clearKitchenToken,
  getKitchenToken, getToken, getStoredHotelId, getSocketUrl, getBaseUrl,
  KitchenOrder,
} from '../services/api';
import { setupNotifications } from '../utils/notifications';
import { usePrinterSocket } from '../hooks/usePrinterSocket';
import { useGlobalToast } from '../context/GlobalToastContext';
import { useAuth } from '../context/AuthContext';
import { NotificationSvc, orderLabel } from '../services/NotificationService';
import { useBadgeCount, BADGE_KEYS } from '../hooks/useBadgeCount';
import UnreadBadge from '../components/UnreadBadge';
import KitchenStockModal from '../components/KitchenStockModal';
import { Colors, FontSize, Spacing, BorderRadius, Shadows } from '../utils/constants';
import { tableLabel } from '../utils/tableLabel';

type Props = NativeStackScreenProps<RootStackParamList, 'KitchenDisplay'>;

// Makes this device the kitchen (KOT) printer. Kitchen staff's device only: an admin just looking
// at the kitchen must not take over the print jobs.
const KitchenPrinter: React.FC = () => {
  const { showToast } = useGlobalToast();
  usePrinterSocket('kitchen', undefined, (msg) => showToast(NotificationSvc.printerError(msg), 8000));
  return null;
};

// Used by kitchen staff (PIN login) and, with the same layout, by the admin (Home → Kitchen).
const KitchenDisplayScreen: React.FC<Props> = ({ navigation }) => {
  const { isLoggedIn: isAdmin } = useAuth();
  const { top, bottom } = useSafeAreaInsets();
  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [socketLost, setSocketLost] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const mountedRef = useRef(true);
  const { count: kitchenBadge, increment: incKitchenBadge, reset: resetKitchenBadge } = useBadgeCount(BADGE_KEYS.kitchenOrders);
  const seenOrderIds = useRef<Set<string>>(new Set());

  const { showToast } = useGlobalToast();

  // Counter instead of boolean — ensures every new order triggers a re-render
  // even if the popup is already visible (boolean setTrue on true = no re-render)
  const [newOrderCount, setNewOrderCount] = useState(0);

  const pending   = orders.filter(o => o.status === 'pending');
  const preparing = orders.filter(o => o.status === 'preparing');

  // ── Load active orders ──────────────────────────────────────────────────────
  const loadOrders = useCallback(async () => {
    try {
      const data = await getKitchenOrders();
      if (mountedRef.current) { setOrders(data); setLoadFailed(false); }
      return true;
    } catch {
      if (mountedRef.current) setLoadFailed(true);
      return false;
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    let active = true;
    (async () => {
      const ok = await loadOrders();
      if (ok && active) resetKitchenBadge();
    })();
    return () => { active = false; };
  }, [loadOrders, resetKitchenBadge]));

  // Safety net for the admin when the live connection is blocked or its login has expired.
  useEffect(() => {
    if (!isAdmin) return;
    const t = setInterval(loadOrders, 30_000);
    return () => clearInterval(t);
  }, [isAdmin, loadOrders]);

  // Auto-dismiss popup after 5 seconds
  useEffect(() => {
    if (!newOrderCount) return;
    const t = setTimeout(() => setNewOrderCount(0), 5000);
    return () => clearTimeout(t);
  }, [newOrderCount]);

  // ── Socket: real-time new orders + status changes ───────────────────────────
  useEffect(() => {
    mountedRef.current = true;
    // Per-effect cancellation flag — guards against fast unmount/remount races
    // where mountedRef.current is reset to true by the new effect before the
    // old async IIFE checks it, which would create a duplicate socket.
    let cancelled = false;
    loadOrders();

    let socket: Socket;
    (async () => {
      // Await channel creation before connecting so the first notification
      // always has a valid Android channel and plays the correct sound.
      await setupNotifications();
      const [hotelId, url, token, baseUrl] = await Promise.all([
        getStoredHotelId(), getSocketUrl(), isAdmin ? getToken() : getKitchenToken(), getBaseUrl(),
      ]);
      const _ts = new Date().toISOString();
      console.log(
        '\n======== SOCKET START ========' +
        '\nRole=kitchen' +
        '\nScreen=KitchenDisplayScreen' +
        '\nThread=JS_THREAD' +
        `\nTimestamp=${_ts}` +
        `\nBASE_URL=${baseUrl ?? 'NULL'}` +
        `\nSOCKET_URL=${url ?? 'NULL'}` +
        `\nhotelId=${hotelId ?? 'NULL'}` +
        `\ntokenPresent=${!!token} tokenLength=${token?.length ?? 0}` +
        '\nsocketExists=N/A (per-render local var)' +
        '\nautoConnect=true' +
        "\ntransports=['websocket']" +
        `\ncancelled=${cancelled}` +
        '\n=============================='
      );
      if (cancelled || !hotelId) {
        const _r: string[] = [];
        if (cancelled) _r.push('cancelled=true');
        if (!hotelId) _r.push('hotelId=NULL');
        console.log(
          '\n======== EARLY RETURN ========' +
          '\nRETURN_BEFORE_SOCKET' +
          `\nreason: ${_r.join(' | ')}` +
          `\nstack: ${new Error('EARLY_RETURN').stack ?? 'unavailable'}` +
          '\n=============================='
        );
        return;
      }

      console.log('[KitchenNotifSocket] Calling io()');
      socket = io(url, {
        transports: ['websocket'],
        // Admin logins are renewed now and then: read the current one on every connect.
        auth: isAdmin
          ? (cb: (data: object) => void) => { getToken().then(t => cb({ token: t || '' })); }
          : { token: token || '' },
        reconnectionAttempts: 20,
        reconnectionDelay: 2000,
      });
      socketRef.current = socket;
      console.log(`[KitchenNotifSocket] io() returned — id=${socket.id ?? 'pending'} connected=${socket.connected}`);
      const _keng = (socket.io as any).engine;
      console.log(
        '\n======== ENGINE SNAPSHOT [KitchenNotifSocket] ========\n' +
        `uri=${(socket.io as any).uri}\n` +
        `transport=${_keng?.transport?.name ?? 'n/a'}\n` +
        `readyState=${_keng?.readyState ?? 'n/a'}\n` +
        `hostname=${_keng?.hostname ?? 'n/a'}\n` +
        `port=${_keng?.port ?? 'n/a'}\n` +
        `secure=${_keng?.secure ?? 'n/a'}\n` +
        `path=${_keng?.path ?? 'n/a'}\n` +
        '======================================================='
      );
      console.log('[KitchenNotifSocket] autoConnect=true — socket.connect() NOT called explicitly');
      console.log('\n======== EVENTS ========');

      socket.on('connect', () => {
        console.log(`[KitchenNotifSocket] EVENT connect — id=${socket.id} uri=${(socket.io as any).uri}`);
        socket.emit('join_hotel', hotelId);
        console.log(`[KitchenNotifSocket] join_hotel EMITTED — hotelId=${hotelId} socketId=${socket.id} room=hotel_${hotelId} (no ack)`);
        loadOrders();
      });

      socket.on('connect_error', (err: any) => {
        console.log(
          `\n[KitchenNotifSocket] EVENT connect_error` +
          `\nmessage=${err?.message}` +
          `\ndescription=${JSON.stringify(err?.description)}` +
          `\ntype=${err?.type}` +
          `\ntransport=${err?.context?.transport?.name ?? 'n/a'}` +
          `\nuri=${(socket.io as any).uri}` +
          `\nsocketId=${socket.id ?? 'none'}` +
          `\nconnected=${socket.connected}`
        );
        if (!mountedRef.current) return;
        if (err.message?.toLowerCase().includes('authentication') && isAdmin) {
          // Loading the orders renews the admin login; then connect again.
          setTimeout(async () => {
            if (cancelled) return;
            if (await loadOrders() && !cancelled) socket.connect();
          }, 5000);
          return;
        }
        if (err.message?.includes('authentication')) {
          clearKitchenToken().then(() => {
            if (mountedRef.current) navigation.replace('RoleSelect');
          });
        }
      });

      socket.on('disconnect', (reason: string) => {
        console.log(`[KitchenNotifSocket] EVENT disconnect — reason=${reason}`);
      });

      socket.io.on('reconnect_attempt', (n: number) => {
        console.log(`[KitchenNotifSocket] EVENT reconnect_attempt ${n}/20`);
      });

      socket.io.on('reconnect', (n: number) => {
        console.log(`[KitchenNotifSocket] EVENT reconnect — after ${n} attempt(s)`);
      });

      socket.io.on('reconnect_failed', () => {
        console.log('[KitchenNotifSocket] EVENT reconnect_failed — gave up after 20 attempts');
        if (mountedRef.current) setSocketLost(true);
      });
      console.log('\n======== END ========');

      const handleNewOrder = (data: { orderId?: string; _id?: string; tableNumber?: string; orderNumber?: string }) => {
        console.log(`[KitchenNotifSocket] new_order received — id=${data.orderId ?? data._id ?? 'n/a'} table=${data.tableNumber ?? 'n/a'} order=${data.orderNumber ?? 'n/a'}`);
        if (!mountedRef.current) return;
        const id = data.orderId || data._id || '';
        if (id && seenOrderIds.current.has(id)) return;
        if (id) {
          if (seenOrderIds.current.size >= 500) {
            seenOrderIds.current.delete(seenOrderIds.current.values().next().value!);
          }
          seenOrderIds.current.add(id);
        }
        // Home (still open below) already alerts the admin about a new order.
        if (isAdmin) { loadOrders(); return; }
        incKitchenBadge();
        // Vibration + push notification (background) handled by service; also show in-app toast
        const ev = NotificationSvc.handle('new_order', 'kitchen', id || Date.now().toString(), 'New order in kitchen', `${orderLabel(data.tableNumber, data.orderNumber)} needs to be prepared`);
        if (ev) showToast(ev);
        setNewOrderCount(c => c + 1);
        loadOrders();
      };

      // New order arrives — dedup, vibrate, play sound, reload
      socket.on('new_order', handleNewOrder);
      socket.on('new_delivery_order', handleNewOrder);

      // Status updated by admin or another KDS instance
      socket.on('order_status_update', (data: { orderId: string; status: string; tableNumber?: string; orderNumber?: string }) => {
        if (!mountedRef.current) return;
        if (isAdmin) { loadOrders(); return; }
        if (data.status === 'ready' || data.status === 'served' ||
            data.status === 'completed' || data.status === 'cancelled') {
          setOrders(prev => prev.filter(o => o._id !== data.orderId));
          if (data.status === 'cancelled') {
            const label = orderLabel(data.tableNumber, data.orderNumber);
            const ev = NotificationSvc.handle('order_cancelled', 'kitchen', data.orderId, 'Order Cancelled', `${label} was cancelled`);
            if (ev) showToast(ev);
          }
        } else {
          setOrders(prev => prev.map(o =>
            o._id === data.orderId ? { ...o, status: data.status as KitchenOrder['status'] } : o
          ));
        }
      });

      socket.on('print_job_queued', (data: { jobId: string; jobType: string; printerTarget: string }) => {
        if (!mountedRef.current) return;
        if (data.jobType === 'kot' && !isAdmin) {
          showToast({ icon: 'print-disabled', severity: 'warning', title: 'Printer Offline', body: 'KOT queued. It prints when the printer reconnects.' }, 6000);
        }
      });
    })();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (socketRef.current) {
        socketRef.current.off();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, [loadOrders, isAdmin]);

  // ── Update order status ─────────────────────────────────────────────────────
  const handleStatus = async (order: KitchenOrder, newStatus: string) => {
    setUpdatingId(order._id);
    try {
      await updateKitchenOrderStatus(order._id, newStatus);
      if (newStatus === 'ready') {
        setOrders(prev => prev.filter(o => o._id !== order._id));
      } else {
        setOrders(prev => prev.map(o =>
          o._id === order._id ? { ...o, status: newStatus as KitchenOrder['status'] } : o
        ));
      }
    } catch (e: any) {
      Alert.alert('Update Failed', e?.message || 'Could not update order status. Please try again.');
      loadOrders();
    } finally {
      setUpdatingId(null);
    }
  };

  const handleLogout = async () => {
    await clearKitchenToken();
    navigation.replace('RoleSelect');
  };

  // ── Elapsed time label ──────────────────────────────────────────────────────
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setTick(t => t + 1), 1000); // every second for live timer
    return () => clearInterval(interval);
  }, []);

  const elapsed = (createdAt: string): { label: string; mins: number } => {
    const totalSecs = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 1000)); // device clock may be behind the server
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    // Over an hour, mm:ss stops being readable ("1829:26"): show hours and minutes.
    const label = mins >= 60
      ? (mins >= 1440 ? `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h` : `${Math.floor(mins / 60)}h ${mins % 60}m`)
      : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    return { label, mins };
  };

  const timerColor = (mins: number) => {
    if (mins < 5)  return Colors.success;
    if (mins < 10) return Colors.warning;
    return Colors.danger;
  };

  // ── Order card ──────────────────────────────────────────────────────────────
  const renderCard = (order: KitchenOrder) => {
    void tick; // trigger re-render every second
    const isPending = order.status === 'pending';
    const isUpdating = updatingId === order._id;
    const token = order.orderNumber.split('-').pop() || '?';
    const { label: elapsedLabel, mins: elapsedMins } = elapsed(order.createdAt);
    const color = timerColor(elapsedMins);
    const urgent = elapsedMins >= 10;

    return (
      <View key={order._id} style={[styles.card, isPending ? styles.cardPending : styles.cardPreparing, urgent && styles.cardUrgent]}>
        {/* Card header */}
        <View style={styles.cardHeader}>
          <View style={[styles.tokenBadge, isPending ? styles.tokenBadgePending : styles.tokenBadgePreparing]}>
            <Text style={styles.tokenText}>#{token}</Text>
          </View>
          <View style={{ flex: 1 }} />
          <View style={[styles.timeBadge, urgent && styles.timeBadgeUrgent]}>
            <MaterialIcons name="schedule" size={12} color={color} />
            <Text style={[styles.timeText, { color }]}>{elapsedLabel}</Text>
          </View>
        </View>

        {/* Table on its own line so it is never squeezed by the timer */}
        {order.tableNumber ? <Text style={styles.tableLabel} numberOfLines={2}>{tableLabel(order.tableNumber)}</Text> : null}
        {order.customerName && order.customerName !== tableLabel(order.tableNumber) ? (
          <Text style={styles.customerLabel} numberOfLines={1}>{order.customerName}</Text>
        ) : null}

        {/* Order type pill */}
        <View style={[styles.orderTypePill, order.isParcel ? styles.orderTypePillTakeaway : styles.orderTypePillDineIn]}>
          <MaterialIcons name={order.isParcel ? 'shopping-bag' : 'restaurant'} size={12} color={order.isParcel ? Colors.warning : Colors.primary} />
          <Text style={[styles.orderTypePillText, { color: order.isParcel ? Colors.warning : Colors.primary }]}>
            {order.isParcel ? 'TAKEAWAY' : 'DINE IN'}
          </Text>
        </View>

        {/* Platform badge for delivery orders */}
        {(order.orderSource === 'swiggy' || order.orderSource === 'zomato') && (
          <View style={[styles.platformBadge, order.orderSource === 'swiggy' ? styles.platformBadgeSwiggy : styles.platformBadgeZomato]}>
            <MaterialIcons
              name={order.orderSource === 'swiggy' ? 'delivery-dining' : 'local-pizza'}
              size={12}
              color={order.orderSource === 'swiggy' ? '#FC8019' : '#E23744'}
              style={{ marginRight: 4 }}
            />
            <Text style={[styles.platformBadgeText, { color: order.orderSource === 'swiggy' ? '#FC8019' : '#E23744' }]}>
              {order.orderSource === 'swiggy' ? 'SWIGGY' : 'ZOMATO'}
            </Text>
          </View>
        )}
        {!!order.deliveryAddress && (
          <Text style={styles.deliveryAddressText} numberOfLines={2}>{order.deliveryAddress}</Text>
        )}

        {/* Items */}
        <View style={styles.itemsWrap}>
          {order.items.map((item, i) => (
            <View key={i} style={styles.itemRow}>
              <Text style={styles.itemQty}>{item.quantity}×</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemName}>
                  {item.productName}{item.variantName ? ` (${item.variantName})` : ''}
                </Text>
                {(item.selectedModifiers ?? []).map((m, mi) => (
                  <Text key={mi} style={styles.itemExtra}>+ {m.modifierOptionName}</Text>
                ))}
                {!!item.notes && <Text style={styles.itemNote}>Note: {item.notes}</Text>}
              </View>
            </View>
          ))}
        </View>

        {/* Notes */}
        {!!order.notes && (
          <View style={styles.notesRow}>
            <MaterialIcons name="notes" size={14} color={Colors.warning} />
            <Text style={styles.notesText} numberOfLines={2}>{order.notes}</Text>
          </View>
        )}

        {/* Action button */}
        <TouchableOpacity
          style={[styles.actionBtn, isPending ? styles.actionBtnStart : styles.actionBtnReady, isUpdating && styles.actionBtnDisabled]}
          onPress={() => handleStatus(order, isPending ? 'preparing' : 'ready')}
          disabled={isUpdating}
          activeOpacity={0.8}
        >
          {isUpdating
            ? <ActivityIndicator size="small" color={Colors.white} />
            : <>
                <MaterialIcons
                  name={isPending ? 'local-fire-department' : 'check-circle'}
                  size={18}
                  color={Colors.white}
                />
                <Text style={styles.actionBtnText}>
                  {isPending ? 'Start Cooking' : 'Mark Ready'}
                </Text>
              </>
          }
        </TouchableOpacity>
      </View>
    );
  };

  const columns = [
    { key: 'pending',   title: 'Pending',    empty: 'No pending orders',          color: Colors.warning, bg: Colors.warningBg, list: pending },
    { key: 'preparing', title: 'In kitchen', empty: 'Nothing cooking yet',        color: Colors.info,    bg: Colors.infoBg,    list: preparing },
  ];

  if (loading) {
    return (
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color={Colors.primary} />
        <Text style={{ marginTop: 16, color: Colors.textSecondary, fontSize: FontSize.md }}>Loading orders…</Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingBottom: bottom }]}>
      <StatusBar barStyle="dark-content" backgroundColor={Colors.background} />

      {!isAdmin && <KitchenPrinter />}

      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          {isAdmin && (
            <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={10} accessibilityLabel="Back">
              <MaterialIcons name="arrow-back" size={24} color={Colors.text} />
            </TouchableOpacity>
          )}
          {!isAdmin && (
          <View style={{ position: 'relative' }}>
            <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: Colors.primaryBg, alignItems: 'center', justifyContent: 'center' }}>
              <MaterialIcons name="soup-kitchen" size={22} color={Colors.primary} />
            </View>
            {kitchenBadge > 0 && (
              <View style={{ position: 'absolute', top: -6, right: -8 }}>
                <UnreadBadge count={kitchenBadge} />
              </View>
            )}
          </View>
          )}
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.headerTitle} numberOfLines={1}>{isAdmin ? 'Kitchen' : 'Kitchen Display'}</Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              {pending.length} pending · {preparing.length} in kitchen
            </Text>
          </View>
        </View>
        <View style={styles.headerRight}>
          {/* Mark dishes in / out of stock */}
          <TouchableOpacity style={styles.stockBtn} onPress={() => setStockOpen(true)} accessibilityLabel="Stock">
            <MaterialIcons name="inventory-2" size={16} color={Colors.primary} />
            <Text style={styles.stockBtnText}>Stock</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.refreshBtn} onPress={loadOrders}>
            <MaterialIcons name="refresh" size={20} color={Colors.textSecondary} />
          </TouchableOpacity>
          {!isAdmin && (
            <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
              <MaterialIcons name="logout" size={18} color={Colors.textMuted} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {loadFailed && orders.length === 0 ? (
        <View style={styles.emptyState}>
          <MaterialIcons name="wifi-off" size={64} color={Colors.textMuted} style={{ marginBottom: Spacing.lg }} />
          <Text style={styles.emptyTitle}>Could not load orders</Text>
          <Text style={styles.emptySubtitle}>Check your internet, then tap the refresh button above.</Text>
        </View>
      ) : pending.length + preparing.length === 0 ? (
        <View style={styles.emptyState}>
          <MaterialIcons name="check-circle" size={64} color={Colors.success} style={{ marginBottom: Spacing.lg }} />
          <Text style={styles.emptyTitle}>All caught up</Text>
          <Text style={styles.emptySubtitle}>No pending or in-progress orders</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[styles.columns, { paddingBottom: 20 }]}
          showsVerticalScrollIndicator={false}
        >
          {columns.map(col => (
            <View key={col.key} style={styles.column}>
              <View style={styles.colHeader}>
                <View style={[styles.colDot, { backgroundColor: col.color }]} />
                <Text style={styles.colTitle}>{col.title}</Text>
                <View style={[styles.colBadge, { backgroundColor: col.bg }]}>
                  <Text style={[styles.colBadgeText, { color: col.color }]}>{col.list.length}</Text>
                </View>
              </View>
              {col.list.length === 0
                ? <Text style={styles.colEmpty}>{col.empty}</Text>
                : col.list.map(renderCard)
              }
            </View>
          ))}
        </ScrollView>
      )}

      <KitchenStockModal visible={stockOpen} onClose={() => setStockOpen(false)} />

      {/* ── New Order Popup (floats over screen) ── */}
      <Modal
        visible={newOrderCount > 0}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setNewOrderCount(0)}
      >
        <TouchableOpacity
          style={{ marginTop: top + 8, marginHorizontal: 16 }}
          onPress={() => setNewOrderCount(0)}
          activeOpacity={1}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.warning, borderRadius: 14, padding: 16, gap: 12, overflow: 'hidden' }}>
            <MaterialIcons name="restaurant" size={24} color={Colors.white} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: Colors.white, fontWeight: '700', fontSize: 16 }}>
                {newOrderCount > 1 ? `${newOrderCount} new orders` : 'New order in kitchen'}
              </Text>
              <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 14, marginTop: 2 }}>Tap to dismiss</Text>
            </View>
            {newOrderCount > 1 && (
              <View style={{ backgroundColor: 'rgba(0,0,0,0.25)', borderRadius: 12, minWidth: 26, height: 26, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 6 }}>
                <Text style={{ color: Colors.white, fontWeight: '800', fontSize: 13 }}>{newOrderCount}</Text>
              </View>
            )}
            <MaterialIcons name="close" size={20} color="rgba(255,255,255,0.8)" />
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Connection lost overlay — shown after socket.io exhausts reconnection attempts */}
      {socketLost && (
        <View style={styles.connectionLostOverlay}>
          <MaterialIcons name="wifi-off" size={52} color={Colors.danger} />
          <Text style={styles.connectionLostTitle}>Connection Lost</Text>
          <Text style={styles.connectionLostText}>Could not reconnect to server. Check your internet connection.</Text>
          <TouchableOpacity
            style={styles.connectionLostBtn}
            onPress={() => { setSocketLost(false); loadOrders(); socketRef.current?.connect(); }}
          >
            <MaterialIcons name="refresh" size={18} color={Colors.white} />
            <Text style={styles.connectionLostBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },

  // Header
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: Colors.surface, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md,
    borderBottomWidth: 1.5, borderBottomColor: Colors.border, ...Shadows.sm,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  headerTitle: { fontSize: FontSize.xl, fontWeight: '900', color: Colors.text },
  headerSub: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  stockBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, height: 36, paddingHorizontal: 12, borderRadius: 18,
    backgroundColor: Colors.primaryBg, borderWidth: 1, borderColor: Colors.primary,
  },
  stockBtnText: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.primary },
  refreshBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: Colors.border,
  },
  logoutBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: Colors.border,
  },

  // Columns
  columns: { flexDirection: 'row', padding: Spacing.md, gap: Spacing.md, alignItems: 'flex-start' },
  column: { flex: 1 },
  colHeader: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    marginBottom: Spacing.md, paddingHorizontal: Spacing.sm,
  },
  colDot: { width: 8, height: 8, borderRadius: 4 },
  colTitle: { flex: 1, fontSize: FontSize.sm, fontWeight: '700', color: Colors.textSecondary },
  colBadge: {
    backgroundColor: Colors.warningBg, borderRadius: 10,
    paddingHorizontal: 8, paddingVertical: 2,
  },
  colBadgeText: { fontSize: FontSize.xs, fontWeight: '800', color: Colors.warning },
  colEmpty: { fontSize: FontSize.sm, color: Colors.textMuted, textAlign: 'center', paddingVertical: Spacing.xl, fontStyle: 'italic' },

  // Order card
  card: {
    borderRadius: BorderRadius.xl, padding: Spacing.lg, marginBottom: Spacing.md,
    borderWidth: 1.5, ...Shadows.sm,
  },
  cardPending: {
    backgroundColor: Colors.surface,
    borderColor: Colors.warning + '50',
    borderLeftWidth: 4, borderLeftColor: Colors.warning,
  },
  cardPreparing: {
    backgroundColor: Colors.surface,
    borderColor: Colors.info + '50',
    borderLeftWidth: 4, borderLeftColor: Colors.info,
  },
  cardUrgent: { borderTopWidth: 2, borderTopColor: Colors.danger },

  cardHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.sm },
  tokenBadge: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, minWidth: 48, alignItems: 'center' },
  tokenBadgePending:  { backgroundColor: Colors.warningBg },
  tokenBadgePreparing: { backgroundColor: Colors.infoBg },
  tokenText: { fontSize: FontSize.lg, fontWeight: '900', color: Colors.text },
  tableLabel: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.text, marginBottom: 2 },
  customerLabel: { fontSize: FontSize.sm, color: Colors.textSecondary, marginBottom: 2 },
  timeBadge: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 8, backgroundColor: Colors.background },
  timeBadgeUrgent: { backgroundColor: Colors.dangerBg },
  timeText: { fontSize: 11, color: Colors.textMuted, fontWeight: '600' },
  timeTextUrgent: { color: Colors.danger },

  orderTypePill: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3,
    borderRadius: 6, marginBottom: Spacing.sm, borderWidth: 1,
  },
  orderTypePillDineIn:    { backgroundColor: Colors.primaryBg, borderColor: Colors.primary + '40' },
  orderTypePillTakeaway:  { backgroundColor: Colors.warningBg, borderColor: Colors.warning + '40' },
  orderTypePillText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },

  platformBadge: {
    flexDirection: 'row' as const, alignItems: 'center' as const,
    alignSelf: 'flex-start' as const, paddingHorizontal: 8, paddingVertical: 3,
    borderRadius: 6, marginBottom: Spacing.sm, borderWidth: 1,
  },
  platformBadgeSwiggy: { backgroundColor: 'rgba(252,128,25,0.12)', borderColor: 'rgba(252,128,25,0.40)' },
  platformBadgeZomato: { backgroundColor: 'rgba(226,55,68,0.12)', borderColor: 'rgba(226,55,68,0.40)' },
  platformBadgeText: { fontSize: 10, fontWeight: '800' as const, letterSpacing: 0.5 },
  deliveryAddressText: {
    fontSize: FontSize.xs, color: Colors.textSecondary,
    marginBottom: Spacing.sm, fontStyle: 'italic' as const,
  },

  itemsWrap: { marginBottom: Spacing.sm },
  itemRow: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.sm, paddingVertical: 3 },
  itemQty: { fontSize: FontSize.lg, fontWeight: '900', color: Colors.primary, minWidth: 28, textAlign: 'right' },
  itemExtra: { fontSize: FontSize.sm, color: Colors.textSecondary },
  itemNote: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.warning },
  itemName: { fontSize: FontSize.md, fontWeight: '700', color: Colors.text },

  notesRow: {
    flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm,
    backgroundColor: Colors.warningBg, borderRadius: BorderRadius.md,
    padding: Spacing.sm, marginBottom: Spacing.sm,
  },
  notesText: { flex: 1, fontSize: FontSize.sm, color: Colors.text, fontStyle: 'italic' },

  actionBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.sm,
    borderRadius: BorderRadius.lg, paddingVertical: 11, marginTop: Spacing.sm,
  },
  actionBtnStart: { backgroundColor: Colors.warning },
  actionBtnReady: { backgroundColor: Colors.success },
  actionBtnDisabled: { opacity: 0.6 },
  actionBtnText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '800' },

  // Empty state
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.xxl },
  emptyTitle: { fontSize: FontSize.xxl, fontWeight: '900', color: Colors.text, marginBottom: Spacing.sm },
  emptySubtitle: { fontSize: FontSize.md, color: Colors.textMuted, textAlign: 'center' },

  // Connection lost overlay
  connectionLostOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.82)',
    alignItems: 'center', justifyContent: 'center', padding: Spacing.xxl,
  },
  connectionLostTitle: { fontSize: FontSize.xxl, fontWeight: '900', color: Colors.white, marginTop: Spacing.lg, marginBottom: Spacing.sm },
  connectionLostText: { fontSize: FontSize.md, color: 'rgba(255,255,255,0.75)', textAlign: 'center', marginBottom: Spacing.xl },
  connectionLostBtn: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    backgroundColor: Colors.primary, borderRadius: BorderRadius.lg,
    paddingVertical: 12, paddingHorizontal: 28,
  },
  connectionLostBtnText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '800' },
});

export default KitchenDisplayScreen;
