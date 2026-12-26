import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  RefreshControl, ActivityIndicator, StatusBar, Alert, Modal,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CompositeScreenProps, useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { io, Socket } from 'socket.io-client';
import { RootStackParamList, TabParamList, DailyReport, KOTOrderInput } from '../types';
import { Colors, FontSize, Spacing, BorderRadius, Shadows } from '../utils/constants';
import { getDailyReport, getProducts, getCategories, getStoredHotelId, getSocketUrl, getToken, getLowStockProducts, getLowStockIngredients, getOrder, getNotifications } from '../services/api';
import { useSettings } from '../context/SettingsContext';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import TrialBanner from '../components/TrialBanner';
import { SetupChecklist } from '../components/SetupGuide';
import { useSetup } from '../context/SetupContext';
import { printKOT } from '../utils/receipt';
import { setupNotifications, notifyChatMessage } from '../utils/notifications';
import { navigationRef } from '../utils/navigationRef';
import { useGlobalToast } from '../context/GlobalToastContext';
import { NotificationSvc, orderLabel } from '../services/NotificationService';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useBadgeCount, BADGE_KEYS } from '../hooks/useBadgeCount';


type Props = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Home'>,
  NativeStackScreenProps<RootStackParamList>
>;

interface Stats { todayOrders: number; todaySales: number; totalProducts: number; totalCategories: number; parcelOrders: number }
interface NewOrderAlert { _id?: string; orderNumber: string; tableNumber: string; customerName: string; grandTotal: number; itemCount: number }
interface DeliveryToday { swiggy: number; swiggyRev: number; zomato: number; zomatoRev: number }

const HomeScreen: React.FC<Props> = ({ navigation }) => {
  const { settings, refreshSettings } = useSettings();
  const { logout } = useAuth();
  const { clearCart } = useCart();
  const { top }   = useSafeAreaInsets();
  const { flags } = useFeatureFlags();
  const { increment: incAdminBadge } = useBadgeCount(BADGE_KEYS.adminOrders);
  const { showToast } = useGlobalToast();
  const [stats, setStats]           = useState<Stats>({ todayOrders: 0, todaySales: 0, totalProducts: 0, totalCategories: 0, parcelOrders: 0 });
  const [loading, setLoading]       = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError]           = useState<string | null>(null);
  const [newOrderAlert, setNewOrderAlert] = useState<NewOrderAlert | null>(null);
  const [orderBadge, setOrderBadge] = useState(0);
  const [lowStockCount, setLowStockCount] = useState(0);
  const [lowIngredientCount, setLowIngredientCount] = useState(0);
  const [trialDaysRemaining, setTrialDaysRemaining] = useState<number | null>(null);
  const [deliveryToday, setDeliveryToday] = useState<DeliveryToday>({ swiggy: 0, swiggyRev: 0, zomato: 0, zomatoRev: 0 });
  const [notifUnread, setNotifUnread] = useState(0);
  const [printError, setPrintError] = useState(false);

  // The alert covers the whole screen, so nothing below can be tapped while it is open: close it by
  // itself, and leave it out on the Kitchen screen, where the order appears in the list anyway.
  const showOrderAlert = (data: NewOrderAlert) => {
    if (navigationRef.isReady() && navigationRef.getCurrentRoute()?.name === 'KitchenDisplay') return;
    setNewOrderAlert(data);
  };
  const closeOrderAlert = useCallback(() => { setNewOrderAlert(null); setOrderBadge(0); setPrintError(false); }, []);
  useEffect(() => {
    if (!newOrderAlert) return;
    const t = setTimeout(closeOrderAlert, 8000);
    return () => clearTimeout(t);
  }, [newOrderAlert, closeOrderAlert]);
  const [notifBlocked, setNotifBlocked] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const authRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsRef = useRef(settings);
  useEffect(() => { settingsRef.current = settings; }, [settings]);

  const setup = useSetup();

  const cur = settings.currencySymbol || '₹';
  const fmt = (n: number) => `${cur}${n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

  const fetchStats = useCallback(async () => {
    try {
      setError(null);
      const [report, products, categories, lowStock, lowIngredients, notifs] = await Promise.all([
        getDailyReport().catch((): DailyReport => ({ date: '', totalSales: 0, totalTax: 0, totalOrders: 0, paymentBreakdown: { cash: 0, upi: 0, card: 0, split: 0 } })),
        getProducts().catch(() => []),
        getCategories().catch(() => []),
        getLowStockProducts(5).catch(() => ({ products: [], threshold: 5 })),
        getLowStockIngredients().catch(() => ({ ingredients: [] })),
        getNotifications().catch(() => ({ notifications: [], unreadCount: 0 })),
      ]);
      setStats({ todayOrders: report.totalOrders, todaySales: report.totalSales, totalProducts: products.length, totalCategories: categories.length, parcelOrders: report.parcelOrders ?? 0 });
      if (report.sourceBreakdown) {
        setDeliveryToday({
          swiggy:    report.sourceBreakdown.swiggy?.orders  ?? 0,
          swiggyRev: report.sourceBreakdown.swiggy?.revenue ?? 0,
          zomato:    report.sourceBreakdown.zomato?.orders  ?? 0,
          zomatoRev: report.sourceBreakdown.zomato?.revenue ?? 0,
        });
      }
      setLowStockCount(lowStock.products.length);
      setLowIngredientCount(lowIngredients.ingredients.length);
      setNotifUnread(notifs.unreadCount);

      // Read trial info from AsyncStorage (stored at login)
      const storedTrial = await AsyncStorage.getItem('@dine_trial_days').catch(() => null);
      if (storedTrial !== null) setTrialDaysRemaining(parseInt(storedTrial, 10));
    } catch (e: any) {
      setError(e.message || 'Failed to load data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { fetchStats(); }, [fetchStats]);

  // Refresh settings (including isPremium) every time Home tab is visited
  useFocusEffect(useCallback(() => { refreshSettings(); }, []));

  useEffect(() => {
    setupNotifications().then(granted => { if (!granted) setNotifBlocked(true); });
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const type = response.notification.request.content.data?.type;
      if (type === 'chat') {
        navigation.navigate('Chat' as any);
      } else {
        navigation.navigate('Orders');
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let mounted = true;
    const connect = async () => {
      const [hotelId, url, token] = await Promise.all([getStoredHotelId(), getSocketUrl(), getToken()]);
      if (!hotelId || !mounted) return;
      const socket = io(url, {
        transports: ['websocket'],
        auth: { token: token || '' },
        reconnectionAttempts: 10,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 10000,
        timeout: 20000,
      });
      socketRef.current = socket;
      socket.on('connect', () => {
        socket.emit('join_hotel', hotelId);
      });

      socket.on('connect_error', (err) => {
        if (!mounted) return;
        // Server rejected socket auth — stale admin token. The HTTP refresh
        // mechanism (tryRefreshTokens) doesn't restart the socket, so we
        // re-connect here with a fresh token after a short delay.
        // Clear any pending retry before scheduling a new one to avoid timer accumulation.
        if (err.message?.includes('authentication')) {
          if (authRetryRef.current) clearTimeout(authRetryRef.current);
          authRetryRef.current = setTimeout(async () => {
            authRetryRef.current = null;
            if (!mounted) return;
            const freshToken = await getToken();
            socket.auth = { token: freshToken || '' };
            socket.connect();
          }, 2000);
        }
      });
      socket.on('new_message', (msg: { sender: string; tableNumber: string; message: string }) => {
        if (!mounted || msg.sender !== 'customer') return;
        notifyChatMessage(msg.tableNumber, msg.message);
      });
      socket.on('order_completed', (data: { orderId: string; tableNumber?: string; orderNumber?: string; completedBy?: string; paymentMethod?: string; grandTotal?: number }) => {
        if (!mounted) return;
        const label = orderLabel(data.tableNumber, data.orderNumber);
        const ev = NotificationSvc.handle('order_completed', 'admin', data.orderId, 'Payment Collected', `${label}${data.paymentMethod ? ` · ${data.paymentMethod.toUpperCase()}` : ''}`);
        if (ev) showToast(ev);
        fetchStats();
      });
      socket.on('order_status_update', (data: { orderId: string; status: string; tableNumber?: string; orderNumber?: string; customerName?: string }) => {
        if (!mounted) return;
        const label = orderLabel(data.tableNumber, data.orderNumber);
        if (data.status === 'ready') {
          const ev = NotificationSvc.handle('order_ready', 'admin', data.orderId, 'Order ready', `${label} is ready to serve`);
          if (ev) showToast(ev);
        } else if (data.status === 'preparing') {
          const ev = NotificationSvc.handle('order_preparing', 'admin', data.orderId, 'Now Preparing', `${label} is being prepared`);
          if (ev) showToast(ev);
        } else if (data.status === 'cancelled') {
          const ev = NotificationSvc.handle('order_cancelled', 'admin', data.orderId, 'Order Cancelled', `${label} was cancelled`);
          if (ev) showToast(ev);
        }
        fetchStats();
      });
      socket.on('guest_billed', (data: { sessionId: string; guestId: string; paymentMethod: string; netPayable?: number; totalAmount?: number }) => {
        if (!mounted) return;
        const cur = settingsRef.current.currencySymbol || '₹';
        const amount = data.netPayable ?? data.totalAmount ?? 0;
        const ev = NotificationSvc.handle('order_completed', 'admin', String(data.guestId), 'Guest Billed', `${(data.paymentMethod || '').toUpperCase()} · ${cur}${amount.toFixed(0)}`);
        if (ev) showToast(ev);
        fetchStats();
      });
      socket.on('session_closed', () => {
        if (!mounted) return;
        fetchStats();
      });
      socket.on('order_served', (data: { orderId: string; tableNumber?: string; orderNumber?: string; customerName?: string; servedBy?: string }) => {
        if (!mounted) return;
        const label = orderLabel(data.tableNumber, data.orderNumber);
        const ev = NotificationSvc.handle('order_served', 'admin', data.orderId, 'Order Served', `${label} has been served`);
        if (ev) showToast(ev);
        fetchStats();
      });
      socket.on('new_delivery_order', (data: NewOrderAlert) => {
        if (!mounted) return;
        incAdminBadge();
        const label = orderLabel(data.tableNumber, data.orderNumber);
        NotificationSvc.handle('new_delivery_order', 'admin', data._id || Date.now().toString(), 'Delivery order', `${label}: ${data.itemCount} item${data.itemCount !== 1 ? 's' : ''}`);
        showOrderAlert(data);
        setOrderBadge(p => p + 1);
        fetchStats();
      });
      socket.on('new_order', (data: NewOrderAlert) => {
        if (!mounted) return;
        incAdminBadge();
        showOrderAlert(data);
        setPrintError(false);
        setOrderBadge(p => p + 1);
        fetchStats();
        const cur = settingsRef.current.currencySymbol || '₹';
        const label = orderLabel(data.tableNumber, data.orderNumber);
        const ev = NotificationSvc.handle('new_order', 'admin', data._id || Date.now().toString(), 'New order', `${label}: ${data.itemCount} item${data.itemCount !== 1 ? 's' : ''} · ${cur}${(data.grandTotal || 0).toFixed(0)}`);
        if (ev) showToast(ev);
      });
    };
    connect();
    return () => {
      mounted = false;
      if (authRetryRef.current) clearTimeout(authRetryRef.current);
      if (socketRef.current) {
        socketRef.current.off();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, [fetchStats]);

  const onRefresh = useCallback(() => { setRefreshing(true); fetchStats(); setup.refresh(); }, [fetchStats, setup.refresh]);

  const handlePrintKOT = useCallback(async (alert: NewOrderAlert) => {
    if (!alert._id) {
      Alert.alert('Print Error', 'Order ID missing. Cannot print.');
      return;
    }
    try {
      const order = await getOrder(alert._id);
      if (!order) { Alert.alert('Print Error', 'Order not found.'); return; }
      await printKOT(order as unknown as KOTOrderInput, settingsRef.current);
      setPrintError(false);
    } catch (e: any) {
      Alert.alert('Print Failed', e?.message || 'Could not print KOT. Make sure the Bluetooth printer is on and paired.');
    }
  }, []);

  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';

  if (loading) {
    return (
      <View style={styles.loader}>
        <StatusBar barStyle="dark-content" backgroundColor={Colors.background} />
    <ActivityIndicator size="large" color={Colors.primary} />
        <Text style={styles.loaderText}>Loading dashboard...</Text>
      </View>
    );
  }

  const statCards = [
    { title: "Today's Sales",  value: fmt(stats.todaySales), icon: 'trending-up' as const,       color: Colors.success,  bg: Colors.successBg, nav: 'Reports' },
    { title: "Today's Orders", value: String(stats.todayOrders), icon: 'receipt-long' as const,  color: Colors.primary,  bg: Colors.primaryBg, nav: 'BillHistory' },
    { title: 'Menu',           value: String(stats.totalProducts), icon: 'restaurant-menu' as const, color: Colors.warning, bg: Colors.warningBg, nav: 'Products' },
    { title: 'Categories',     value: String(stats.totalCategories), icon: 'category' as const,   color: Colors.info,     bg: Colors.infoBg, nav: 'Categories' },
  ];

  const avgOrder = stats.todayOrders > 0 ? stats.todaySales / stats.todayOrders : 0;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={Colors.background} />

      {/* ── Branded fixed header ── */}
      <View style={[styles.header, { paddingTop: Spacing.md }]}>
        <View style={styles.headerLeft}>
          <TouchableOpacity style={styles.avatarBtn} onPress={() => { clearCart(); logout(); }} activeOpacity={0.7}>
            <MaterialIcons name="logout" size={18} color="rgba(255,255,255,0.85)" />
          </TouchableOpacity>
          <View style={{ marginLeft: Spacing.md }}>
            <Text style={styles.greetText}>{greeting}</Text>
            <Text style={styles.hotelNameText} numberOfLines={1}>{settings.hotelName}</Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity style={[styles.headerBtn, { position: 'relative' }]} onPress={() => (navigation as any).navigate('Notifications')} activeOpacity={0.8}>
            <MaterialIcons name="notifications" size={22} color={Colors.white} />
            {notifUnread > 0 && (
              <View style={styles.notifBadge}>
                <Text style={styles.notifBadgeText}>{notifUnread > 9 ? '9+' : notifUnread}</Text>
              </View>
            )}
          </TouchableOpacity>
          <TouchableOpacity style={styles.headerBtn} onPress={() => navigation.navigate('Settings')} activeOpacity={0.8}>
            <MaterialIcons name="settings" size={22} color={Colors.white} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} colors={[Colors.primary]} />}
      >

        {/* ── Error banner ── */}
        {error && (
          <TouchableOpacity style={styles.errorBanner} onPress={fetchStats}>
            <MaterialIcons name="error-outline" size={18} color={Colors.white} />
            <Text style={styles.errorText}>{error}</Text>
            <MaterialIcons name="refresh" size={18} color={Colors.white} />
          </TouchableOpacity>
        )}

        <SetupChecklist />

        {/* ── Trial banner ── */}
        {trialDaysRemaining !== null && trialDaysRemaining <= 7 && (
          <TrialBanner
            daysRemaining={trialDaysRemaining}
            onContactSupport={() => navigation.navigate('Support')}
          />
        )}

        {/* ── Notification Permission Blocked Warning ── */}
        {notifBlocked && (
          <TouchableOpacity
            style={[styles.alertBanner, { backgroundColor: Colors.danger }]}
            onPress={() => { const { Linking } = require('react-native'); Linking.openSettings(); }}
            activeOpacity={0.88}
          >
            <MaterialIcons name="notifications-off" size={22} color={Colors.white} />
            <View style={{ flex: 1, marginLeft: Spacing.md }}>
              <Text style={styles.alertTitle}>Notifications blocked</Text>
              <Text style={styles.alertSub}>Tap to open Settings and allow notifications</Text>
            </View>
            <MaterialIcons name="arrow-forward-ios" size={16} color={Colors.white} />
          </TouchableOpacity>
        )}

        {/* ── Low Stock Alert ── */}
        {lowStockCount > 0 && (
          <TouchableOpacity
            style={[styles.alertBanner, { backgroundColor: Colors.warning }]}
            onPress={() => navigation.navigate('Products' as any)}
            activeOpacity={0.88}
          >
            <MaterialIcons name="warning" size={22} color={Colors.white} />
            <Text style={[styles.alertTitle, { marginLeft: Spacing.md }]}>
              {lowStockCount} item{lowStockCount > 1 ? 's' : ''} running low on stock
            </Text>
            <MaterialIcons name="arrow-forward-ios" size={16} color={Colors.white} />
          </TouchableOpacity>
        )}

        {/* ── Low Ingredient Stock Alert ── */}
        {flags.ingredients && lowIngredientCount > 0 && (
          <TouchableOpacity
            style={[styles.alertBanner, { backgroundColor: Colors.ingredient }]}
            onPress={() => navigation.navigate('Ingredients' as any)}
            activeOpacity={0.88}
          >
            <MaterialIcons name="kitchen" size={22} color={Colors.white} />
            <Text style={[styles.alertTitle, { marginLeft: Spacing.md }]}>
              {lowIngredientCount} raw material{lowIngredientCount > 1 ? 's' : ''} running low
            </Text>
            <MaterialIcons name="arrow-forward-ios" size={16} color={Colors.white} />
          </TouchableOpacity>
        )}

        {/* ── Hero Revenue Card ── */}
        <View style={styles.heroCard}>
          <View style={styles.heroCardInner}>
            <Text style={styles.heroLabel}>Today's Revenue</Text>
            <Text style={styles.heroValue}>{fmt(stats.todaySales)}</Text>
            <View style={styles.heroSubRow}>
              <View style={styles.heroChip}>
                <MaterialIcons name="receipt" size={14} color={Colors.success} />
                <Text style={styles.heroChipText}>{stats.todayOrders} orders</Text>
              </View>
              <View style={styles.heroChip}>
                <MaterialIcons name="speed" size={14} color={Colors.warning} />
                <Text style={styles.heroChipText}>Avg {fmt(avgOrder)}</Text>
              </View>
            </View>
          </View>
          <View style={styles.heroIcon}>
            <MaterialIcons name="bar-chart" size={40} color={Colors.primary + '60'} />
          </View>
        </View>

        {/* ── Stat Grid ── */}
        <Text style={styles.sectionTitle}>Quick stats</Text>
        <View style={styles.statsGrid}>
          {statCards.map((s, i) => (
            <TouchableOpacity
              key={i}
              style={styles.statCard}
              onPress={() => (navigation as any).navigate(s.nav)}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={`${s.title}: ${s.value}. Open`}
            >
              <View style={styles.statHead}>
                <MaterialIcons name={s.icon} size={16} color={s.color} />
                <Text style={styles.statTitle} numberOfLines={1}>{s.title}</Text>
                <MaterialIcons name={setup.isOpen(s.nav) ? 'chevron-right' : 'lock'} size={setup.isOpen(s.nav) ? 18 : 14} color={Colors.textMuted} />
              </View>
              <Text style={styles.statValue}>{s.value}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* ── Order Type Breakdown ── */}
        {stats.todayOrders > 0 && (
          <View style={styles.orderTypeRow}>
            <TouchableOpacity style={[styles.orderTypeCard, { borderColor: Colors.primary + '40' }]} onPress={() => (navigation as any).navigate('BillHistory')} activeOpacity={0.75}>
              <MaterialIcons name="restaurant" size={18} color={Colors.primary} />
              <Text style={[styles.orderTypeCount, { color: Colors.primary }]}>{stats.todayOrders - stats.parcelOrders}</Text>
              <Text style={styles.orderTypeLabel}>Dine In</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.orderTypeCard, { borderColor: Colors.warning + '40' }]} onPress={() => (navigation as any).navigate('BillHistory')} activeOpacity={0.75}>
              <MaterialIcons name="shopping-bag" size={18} color={Colors.warning} />
              <Text style={[styles.orderTypeCount, { color: Colors.warning }]}>{stats.parcelOrders}</Text>
              <Text style={styles.orderTypeLabel}>Takeaway</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* ── Delivery Stats Row (Swiggy + Zomato) ── */}
        {flags.aggregator && (deliveryToday.swiggy > 0 || deliveryToday.zomato > 0) && (
          <View style={styles.deliveryRow}>
            <TouchableOpacity
              style={[styles.deliveryCard, { borderColor: Colors.swiggy + '40' }]}
              onPress={() => navigation.navigate('OnlineOrders' as any)}
              activeOpacity={0.8}
            >
              <MaterialIcons name="delivery-dining" size={20} color={Colors.swiggy} />
              <Text style={[styles.deliveryCount, { color: Colors.swiggy }]}>{deliveryToday.swiggy}</Text>
              <Text style={styles.deliveryLabel}>Swiggy</Text>
              {deliveryToday.swiggyRev > 0 && <Text style={[styles.deliveryRev, { color: Colors.swiggy }]}>{fmt(deliveryToday.swiggyRev)}</Text>}
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.deliveryCard, { borderColor: Colors.zomato + '40' }]}
              onPress={() => navigation.navigate('OnlineOrders' as any)}
              activeOpacity={0.8}
            >
              <MaterialIcons name="local-pizza" size={20} color={Colors.zomato} />
              <Text style={[styles.deliveryCount, { color: Colors.zomato }]}>{deliveryToday.zomato}</Text>
              <Text style={styles.deliveryLabel}>Zomato</Text>
              {deliveryToday.zomatoRev > 0 && <Text style={[styles.deliveryRev, { color: Colors.zomato }]}>{fmt(deliveryToday.zomatoRev)}</Text>}
            </TouchableOpacity>
          </View>
        )}

        {/* ── Quick Actions ── */}
        <Text style={styles.sectionTitle}>Quick actions</Text>
        <View style={styles.actionsGrid}>
          {[
            { label: 'New Bill',       icon: 'receipt' as const,            color: Colors.primary,       bg: Colors.primaryBg,             nav: 'Billing' },
            { label: 'Orders',         icon: 'receipt-long' as const,       color: Colors.success,       bg: Colors.successBg,             nav: 'Orders' },
            { label: 'Kitchen',        icon: 'soup-kitchen' as const,       color: Colors.warning,       bg: Colors.warningBg,             nav: 'KitchenDisplay' },
            { label: 'Shift',          icon: 'schedule' as const,           color: Colors.info,          bg: Colors.infoBg,                nav: 'ShiftScreen',   show: flags.shift !== false },
            { label: 'Online Orders',  icon: 'delivery-dining' as const,    color: Colors.swiggy,        bg: Colors.swiggyBg,               nav: 'OnlineOrders',  show: flags.aggregator },
            { label: 'Menu',           icon: 'restaurant-menu' as const,    color: Colors.warning,       bg: Colors.warningBg,             nav: 'Products' },
            { label: 'Reports',        icon: 'bar-chart' as const,          color: Colors.info,          bg: Colors.infoBg,                nav: 'Reports',       show: flags.reports !== false },
            { label: 'Floor Map',      icon: 'table-restaurant' as const,   color: Colors.accent,        bg: Colors.accentBg,              nav: 'TableLayout',   show: flags.tables !== false },
            { label: 'Bookings',       icon: 'event-available' as const,    color: Colors.bookings,      bg: Colors.bookingsBg,             nav: 'Reservations',  show: flags.reservations !== false },
            { label: 'Customers',      icon: 'people' as const,             color: Colors.whatsApp,      bg: Colors.whatsAppBg,             nav: 'Customers' },
            { label: 'Ingredients',    icon: 'kitchen' as const,            color: Colors.ingredient,    bg: Colors.ingredientBg,           nav: 'Ingredients',   show: flags.ingredients },
            { label: 'Expenses',       icon: 'account-balance-wallet' as const, color: Colors.danger,   bg: Colors.dangerBg,              nav: 'Expenses',      show: flags.expenses !== false },
            { label: 'Settings',       icon: 'settings' as const,           color: Colors.textSecondary, bg: Colors.elevated,              nav: 'Settings' },
          ].filter(a => (a as any).show !== false).map((a, i) => (
            <TouchableOpacity
              key={i}
              style={styles.actionCard}
              onPress={() => navigation.navigate(a.nav as any)}
              activeOpacity={0.8}
            >
              <MaterialIcons name={a.icon} size={22} color={a.color} />
              <Text style={styles.actionLabel} numberOfLines={1}>{a.label}</Text>
              {!setup.isOpen(a.nav) && <MaterialIcons name="lock" size={14} color={Colors.textMuted} />}
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      {/* ── New Order Alert — rendered at root level so it floats over any active tab ── */}
      <Modal
        visible={!!newOrderAlert}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={closeOrderAlert}
      >
        <TouchableOpacity style={{ flex: 1, paddingTop: top + 8, paddingHorizontal: Spacing.lg }} onPress={closeOrderAlert} activeOpacity={1} accessibilityLabel="Close new order alert">
          <View style={styles.alertBanner}>
            <View style={styles.alertBannerPulse} />
            <TouchableOpacity
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}
              onPress={() => { closeOrderAlert(); navigation.navigate('Orders'); }}
              activeOpacity={0.88}
            >
              <MaterialIcons name="notifications-active" size={24} color={Colors.white} />
              <View style={{ flex: 1 }}>
                <Text style={styles.alertTitle}>New Order: {newOrderAlert?.orderNumber}</Text>
                <Text style={styles.alertSub}>
                  {newOrderAlert?.tableNumber ? `Table ${newOrderAlert.tableNumber}  ·  ` : ''}
                  {newOrderAlert?.itemCount} item{newOrderAlert?.itemCount !== 1 ? 's' : ''}  ·  {fmt(newOrderAlert?.grandTotal ?? 0)}
                </Text>
              </View>
              {orderBadge > 0 && (
                <View style={styles.alertBadge}><Text style={styles.alertBadgeText}>{orderBadge}</Text></View>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.alertPrintBtn}
              onPress={() => newOrderAlert && handlePrintKOT(newOrderAlert)}
              activeOpacity={0.7}
            >
              <MaterialIcons name="print" size={22} color={Colors.white} />
              {printError && <View style={styles.alertPrintErrorDot} />}
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  loader: { flex: 1, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  loaderText: { color: Colors.textSecondary, fontSize: FontSize.md, marginTop: Spacing.md },
  scrollContent: { padding: Spacing.lg, paddingBottom: 100 },

  // Header — branded primary banner (fixed, outside ScrollView)
  header: {
    backgroundColor: Colors.primary,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
    paddingBottom: Spacing.lg,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  headerActions: { flexDirection: 'row', gap: Spacing.sm },
  avatarBtn: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center', justifyContent: 'center',
  },
  greetText: { fontSize: FontSize.xs, color: 'rgba(255,255,255,0.75)', fontWeight: '500' },
  hotelNameText: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.white, maxWidth: 200, letterSpacing: -0.3 },
  headerBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center', justifyContent: 'center',
  },
  notifBadge: {
    position: 'absolute', top: 6, right: 6,
    minWidth: 14, height: 14, borderRadius: 7,
    backgroundColor: Colors.danger, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 2,
  },
  notifBadgeText: { fontSize: 8, fontWeight: '900', color: '#fff' },

  // Banners
  errorBanner: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.danger,
    borderRadius: BorderRadius.lg, padding: Spacing.md, marginBottom: Spacing.lg, gap: Spacing.sm,
  },
  errorText: { flex: 1, color: Colors.white, fontSize: FontSize.sm },
  alertBanner: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: Colors.success,
    borderRadius: BorderRadius.lg, padding: Spacing.md, marginBottom: Spacing.lg,
    overflow: 'hidden',
    ...Shadows.success,
  },
  alertBannerPulse: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  alertTitle: { color: Colors.white, fontWeight: '700', fontSize: FontSize.md },
  alertSub: { color: 'rgba(255,255,255,0.8)', fontSize: FontSize.sm, marginTop: 2 },
  alertBadge: {
    backgroundColor: 'rgba(0,0,0,0.25)', borderRadius: BorderRadius.round,
    minWidth: 28, height: 28, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 6,
  },
  alertBadgeText: { color: Colors.white, fontWeight: '800', fontSize: FontSize.sm },
  alertPrintBtn: {
    backgroundColor: 'rgba(0,0,0,0.22)', borderRadius: 8,
    padding: 8, alignItems: 'center', justifyContent: 'center', marginLeft: 6,
  },
  alertPrintErrorDot: {
    position: 'absolute', top: 2, right: 2,
    width: 8, height: 8, borderRadius: 4, backgroundColor: '#FF4444',
  },

  // Hero card
  heroCard: {
    backgroundColor: Colors.primary,
    borderRadius: BorderRadius.xxl,
    padding: Spacing.xl,
    marginTop: Spacing.md,
    marginBottom: Spacing.xl,
    flexDirection: 'row',
    alignItems: 'center',
    ...Shadows.primary,
  },
  heroCardInner: { flex: 1 },
  heroLabel: { fontSize: FontSize.sm, color: 'rgba(255,255,255,0.75)', marginBottom: 4 },
  heroValue: { fontSize: FontSize.hero, fontWeight: '900', color: Colors.white, marginBottom: Spacing.md },
  heroSubRow: { flexDirection: 'row', gap: Spacing.md },
  heroChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: BorderRadius.round,
    paddingHorizontal: Spacing.md, paddingVertical: 5,
  },
  heroChipText: { fontSize: FontSize.xs, color: 'rgba(255,255,255,0.9)', fontWeight: '700' },
  heroIcon: { marginLeft: Spacing.md },

  // Section title
  sectionTitle: { fontSize: FontSize.lg, fontWeight: '700', color: Colors.text, marginBottom: Spacing.md },

  // Stats
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md, marginBottom: Spacing.xl },
  statCard: {
    width: '47%',
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.lg,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  statHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: Spacing.sm },
  statValue: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.text },
  statTitle: { flex: 1, fontSize: FontSize.sm, color: Colors.textSecondary },

  // Order type breakdown
  orderTypeRow: { flexDirection: 'row', gap: Spacing.md, marginBottom: Spacing.xl, marginTop: -Spacing.sm },
  orderTypeCard: {
    flex: 1, flexDirection: 'column', alignItems: 'center', gap: 4,
    backgroundColor: Colors.card, borderRadius: BorderRadius.lg,
    padding: Spacing.md, borderWidth: 1.5, ...Shadows.sm,
  },
  orderTypeCount: { fontSize: FontSize.xl, fontWeight: '800' },
  orderTypeLabel: { fontSize: FontSize.xs, color: Colors.textSecondary },

  // Delivery stats row
  deliveryRow: { flexDirection: 'row', gap: Spacing.md, marginBottom: Spacing.xl, marginTop: -Spacing.sm },
  deliveryCard: {
    flex: 1, alignItems: 'center', gap: 3,
    backgroundColor: Colors.card, borderRadius: BorderRadius.lg,
    padding: Spacing.md, borderWidth: 1.5, ...Shadows.sm,
  },
  deliveryCount: { fontSize: FontSize.xl, fontWeight: '900' },
  deliveryLabel: { fontSize: FontSize.xs, color: Colors.textSecondary },
  deliveryRev: { fontSize: FontSize.xs, fontWeight: '700' },

  // Actions
  actionsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md, marginBottom: Spacing.xl },
  actionCard: {
    width: '47%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  actionLabel: { flex: 1, fontSize: FontSize.md, fontWeight: '600', color: Colors.text },
});

export default HomeScreen;
