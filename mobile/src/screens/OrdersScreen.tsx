import React, { useState, useCallback, useEffect, useRef } from 'react';
import { showAlert } from '../utils/alert';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, StatusBar, ScrollView, TextInput,
} from 'react-native';
import Modal from '../components/KeyboardSafeModal';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { io, Socket } from 'socket.io-client';
import { Order } from '../types';
import { Colors, Spacing, FontSize, BorderRadius } from '../utils/constants';
import { getOrders, updateOrderStatus, getSocketUrl, getStoredHotelId } from '../services/api';
import { useBadgeCount, BADGE_KEYS } from '../hooks/useBadgeCount';
import { printReceipt, printKOT } from '../utils/receipt';
import { useSettings } from '../context/SettingsContext';
import { setupNotifications, notifyNewOrder } from '../utils/notifications';
import { tableLabel } from '../utils/tableLabel';

type OrderStatus = Order['status'];
type OrderSource = NonNullable<Order['orderSource']>;

// Keyed by string: the server also sends 'waiter' and 'admin' (an unknown key must never crash a card)
type IconName = keyof typeof MaterialIcons.glyphMap;

const SOURCE_CONFIG: Record<string, { label: string; icon: IconName; color: string }> = {
  'dine-in':  { label: 'Dine-in',  icon: 'restaurant',      color: Colors.primary },
  takeaway:   { label: 'Takeaway', icon: 'takeout-dining',  color: Colors.warning },
  swiggy:     { label: 'Swiggy',   icon: 'delivery-dining', color: '#FC8019' },
  zomato:     { label: 'Zomato',   icon: 'local-pizza',     color: '#E23744' },
  qr:         { label: 'QR',       icon: 'qr-code-2',       color: Colors.upi },
  kiosk:      { label: 'Kiosk',    icon: 'desktop-windows', color: Colors.textSecondary },
  waiter:     { label: 'Waiter',   icon: 'room-service',    color: Colors.primary },
  admin:      { label: 'Counter',  icon: 'receipt-long',    color: Colors.textSecondary },
};

const SOURCE_FILTER_OPTIONS: { key: string; icon: IconName | null; label: string }[] = [
  { key: 'all',       icon: null,              label: 'All Sources' },
  { key: 'dine-in',   icon: 'restaurant',      label: 'Dine-in' },
  { key: 'takeaway',  icon: 'takeout-dining',  label: 'Takeaway' },
  { key: 'swiggy',    icon: 'delivery-dining', label: 'Swiggy' },
  { key: 'zomato',    icon: 'local-pizza',     label: 'Zomato' },
  { key: 'qr',        icon: 'qr-code-2',       label: 'QR' },
  { key: 'waiter',    icon: 'room-service',    label: 'Waiter' },
  { key: 'admin',     icon: 'receipt-long',    label: 'Counter' },
];

// Dine-in / Takeaway are order TYPES (isParcel), not an orderSource: waiter and counter orders are
// dine-in too, so these two chips filter on isParcel instead of the server's source field.
const TYPE_KEYS = new Set(['dine-in', 'takeaway']);
const matchesType = (o: Order, key: string) =>
  key === 'takeaway' ? !!o.isParcel : key === 'dine-in' ? !o.isParcel : true;

// "Active" = everything still in progress, not only "pending".
const ACTIVE_STATUSES = ['payment_pending', 'pending', 'preparing', 'ready', 'served'];

const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string; icon: string }> = {
  payment_pending: { label: 'Awaiting Payment', color: Colors.warning, bg: Colors.warningBg, icon: 'payment' },
  pending:   { label: 'Pending',   color: Colors.warning,       bg: Colors.warningBg,       icon: 'hourglass-empty' },
  preparing: { label: 'Preparing', color: Colors.statusPreparing, bg: Colors.statusPreparingBg, icon: 'restaurant' },
  ready:     { label: 'Ready',     color: Colors.success,       bg: Colors.successBg,       icon: 'check-circle' },
  served:    { label: 'Served',    color: Colors.served,        bg: Colors.servedBg,        icon: 'room-service' },
  completed: { label: 'Completed', color: Colors.textSecondary, bg: Colors.card,            icon: 'done-all' },
  cancelled: { label: 'Cancelled', color: Colors.danger,        bg: Colors.dangerBg,        icon: 'cancel' },
};

const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  pending:   'preparing',
  preparing: 'ready',
  ready:     'served',
  served:    'completed',
};

const NEXT_LABEL: Partial<Record<OrderStatus, string>> = {
  pending:   'Start Cooking',
  preparing: 'Food is Ready',
  ready:     'Mark Served',
  served:    'Mark Completed',
};

const TAB_FILTERS: { key: string; label: string }[] = [
  { key: 'active',    label: 'Active' },
  { key: 'all',       label: 'All' },
  { key: 'pending',   label: 'Pending' },
  { key: 'completed', label: 'Done' },
  { key: 'cancelled', label: 'Cancelled' },
];

const PAGE_SIZE = 20;

const fmt = (iso: string) => {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
    time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
  };
};

const OrdersScreen: React.FC = () => {
  const { settings } = useSettings();
  const { bottom } = useSafeAreaInsets();
  const { reset: resetAdminBadge } = useBadgeCount(BADGE_KEYS.adminOrders);
  const cur = settings.currencySymbol || '₹';

  const [orders,       setOrders]       = useState<Order[]>([]);
  const [loading,      setLoading]      = useState(true);
  const [loadingMore,  setLoadingMore]  = useState(false);
  const [page,         setPage]         = useState(1);
  const [totalPages,   setTotalPages]   = useState(1);
  const [activeTab,    setActiveTab]    = useState('active');
  const [activeSource, setActiveSource] = useState('all');
  const [search,       setSearch]       = useState('');
  const [query,        setQuery]        = useState('');   // debounced search sent to the server
  const [selected,     setSelected]     = useState<Order | null>(null);
  const [updating,     setUpdating]     = useState(false);
  const [reprinting,   setReprinting]   = useState(false);
  const [printingKot,  setPrintingKot]  = useState(false);
  const [newOrderCount, setNewOrderCount] = useState(0);
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(new Set());

  const socketRef    = useRef<Socket | null>(null);
  const newOrderIds  = useRef<Set<string>>(new Set());

  const fetchOrders = useCallback(async (pageNum: number, tab: string, append = false, source = 'all', q = '') => {
    try {
      append ? setLoadingMore(true) : setLoading(true);
      const params: Record<string, string | string[]> = {
        page: pageNum.toString(),
        limit: PAGE_SIZE.toString(),
        sort: '-createdAt',
      };
      // Status filtering is done on the server so pagination stays correct
      if (tab === 'active') params.status = ACTIVE_STATUSES;
      else if (tab !== 'all') params.status = tab;
      if (source !== 'all' && !TYPE_KEYS.has(source)) params.source = source;
      if (q.trim()) params.q = q.trim();
      const data = await getOrders(params);

      setOrders(prev => append ? [...prev, ...data.orders] : data.orders);
      setPage(data.page);
      setTotalPages(data.pages);
      return true;
    } catch (e: any) {
      showAlert('Error', e.message || 'Failed to load orders');
      return false;
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  // Refs let useFocusEffect always read the current filter without being a dep
  const activeTabRef    = useRef(activeTab);
  const activeSourceRef = useRef(activeSource);
  const queryRef        = useRef(query);
  activeTabRef.current    = activeTab;
  activeSourceRef.current = activeSource;
  queryRef.current        = query;

  // Debounce typing → server search
  useEffect(() => {
    const t = setTimeout(() => setQuery(search), 400);
    return () => clearTimeout(t);
  }, [search]);

  // Tracks whether initial focus-fetch has already run (skip first useEffect call)
  const filterMountedRef = useRef(false);

  // Runs on screen focus / return from other screen (never fires on filter change)
  useFocusEffect(useCallback(() => {
    let active = true;
    (async () => {
      const ok = await fetchOrders(1, activeTabRef.current, false, activeSourceRef.current, queryRef.current);
      if (ok && active) resetAdminBadge();
    })();
    return () => { active = false; };
  }, [fetchOrders, resetAdminBadge]));

  // Runs when tab or source filter changes, but NOT on the initial mount
  // (useFocusEffect already handles that, avoiding a double fetch)
  useEffect(() => {
    if (!filterMountedRef.current) { filterMountedRef.current = true; return; }
    fetchOrders(1, activeTab, false, activeSource, query);
  }, [activeTab, activeSource, query, fetchOrders]);

  // Socket — connect on mount, disconnect on unmount
  useEffect(() => {
    let mounted = true;
    (async () => {
      await setupNotifications();
      const [url, hotelId] = await Promise.all([getSocketUrl(), getStoredHotelId()]);
      if (!url || !mounted) return;

      const socket = io(url, { transports: ['websocket'] });
      socketRef.current = socket;

      socket.on('connect', () => {
        if (hotelId) socket.emit('join_hotel', hotelId);
      });

      socket.on('new_order', (data: unknown) => {
        const order = (data && typeof data === 'object' && 'order' in data)
          ? (data as { order: Order }).order
          : data as Order;
        if (!order?._id) return;

        // Notify
        void notifyNewOrder(order.tableNumber || '', order.grandTotal, order.items?.length ?? 0);

        // Show new order banner
        setNewOrderCount(c => c + 1);
        setTimeout(() => setNewOrderCount(c => Math.max(0, c - 1)), 6000);

        // Only prepend to list if it matches current tab/source filters
        const tab    = activeTabRef.current;
        const source = activeSourceRef.current;
        const st = (order as Order).status;
        const statusMatch  = tab === 'all' || (tab === 'active' ? ACTIVE_STATUSES.includes(st) : tab === st);
        const sourceMatch  = source === 'all'
          || (TYPE_KEYS.has(source) ? matchesType(order as Order, source) : source === (order as Order).orderSource);

        if (statusMatch && sourceMatch && !queryRef.current.trim()) {
          setOrders(prev => {
            if (prev.some(o => o._id === (order as Order)._id)) return prev;
            return [(order as Order), ...prev];
          });

          // Highlight for 6 seconds
          const id = (order as Order)._id;
          newOrderIds.current.add(id);
          setHighlightedIds(new Set(newOrderIds.current));
          setTimeout(() => {
            newOrderIds.current.delete(id);
            setHighlightedIds(new Set(newOrderIds.current));
          }, 6000);
        }
      });
    })();

    return () => {
      mounted = false;
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleTabChange    = (tab: string) => setActiveTab(tab);
  const handleSourceFilter = (src: string) => setActiveSource(src);

  const displayedOrders = TYPE_KEYS.has(activeSource) ? orders.filter(o => matchesType(o, activeSource)) : orders;

  const handleStatusUpdate = async (order: Order, newStatus: OrderStatus) => {
    setUpdating(true);
    try {
      const updated = await updateOrderStatus(order._id, newStatus);
      setOrders(prev => prev.map(o => o._id === updated._id ? updated : o));
      if (selected?._id === updated._id) setSelected(updated);
      const leavesTab = activeTab === 'active'
        ? !ACTIVE_STATUSES.includes(newStatus)
        : activeTab !== 'all' && activeTab !== newStatus;
      if (leavesTab) {
        setOrders(prev => prev.filter(o => o._id !== updated._id));
        setSelected(null);
      }
    } catch (e: any) {
      showAlert('Error', e.message || 'Failed to update status');
    } finally {
      setUpdating(false);
    }
  };

  const handleCancel = (order: Order) => {
    showAlert('Cancel Order', `Cancel order #${order.orderNumber}?`, [
      { text: 'No', style: 'cancel' },
      { text: 'Cancel Order', style: 'destructive', onPress: () => handleStatusUpdate(order, 'cancelled') },
    ]);
  };

  const handleReprint = async (order: Order) => {
    try {
      setReprinting(true);
      await printReceipt(order, settings);
    } catch (e: any) {
      showAlert('Print Error', e.message || 'Failed to print');
    } finally {
      setReprinting(false); }
  };

  const handlePrintKOT = async (order: Order) => {
    try {
      setPrintingKot(true);
      await printKOT(order, settings);
    } catch (e: any) {
      showAlert('Print Error', e.message || 'Failed to print KOT');
    } finally {
      setPrintingKot(false);
    }
  };

  // ── Order Card ──────────────────────────────────────────────────────────────
  const renderCard = useCallback(({ item }: { item: Order }) => {
    const { date, time } = fmt(item.createdAt);
    const cfg = STATUS_CONFIG[item.status] ?? STATUS_CONFIG.pending;
    const isNew = highlightedIds.has(item._id);
    return (
      <TouchableOpacity
        style={[styles.card, isNew && styles.cardHighlight]}
        onPress={() => setSelected(item)}
        activeOpacity={0.75}
      >
        <View style={styles.cardTop}>
          <View style={styles.cardLeft}>
            <Text style={styles.orderNum}>#{item.orderNumber}</Text>
            {(item.tableNumber || item.customerName) ? (
              <Text style={styles.cardMeta} numberOfLines={1}>
                {item.tableNumber ? tableLabel(item.tableNumber) : item.customerName}
              </Text>
            ) : null}
          </View>
          <View style={styles.cardRight}>
            <Text style={styles.cardTotal}>{cur}{item.grandTotal.toFixed(2)}</Text>
            <Text style={styles.cardTime}>{date} {time}</Text>
          </View>
        </View>
        <View style={styles.cardBadgeRow}>
          <View style={[styles.statusBadge, { backgroundColor: cfg.bg, borderColor: cfg.color + '40' }]}>
            <MaterialIcons name={cfg.icon as any} size={13} color={cfg.color} />
            <Text style={[styles.statusText, { color: cfg.color }]}>{cfg.label}</Text>
          </View>
          {item.orderSource && item.orderSource !== 'dine-in' && (() => {
            const src = SOURCE_CONFIG[item.orderSource];
            if (!src) return null;
            return (
              <View style={[styles.sourceBadge, { backgroundColor: src.color + '22', borderColor: src.color + '50' }]}>
                <MaterialIcons name={src.icon} size={13} color={src.color} />
                <Text style={[styles.sourceBadgeText, { color: src.color }]}>{src.label}</Text>
              </View>
            );
          })()}
          <View style={[styles.orderTypePill, item.isParcel ? styles.orderTypePillTakeaway : styles.orderTypePillDineIn]}>
            <MaterialIcons name={item.isParcel ? 'shopping-bag' : 'restaurant'} size={11} color={item.isParcel ? Colors.warning : Colors.primary} />
            <Text style={[styles.orderTypePillText, { color: item.isParcel ? Colors.warning : Colors.primary }]}>
              {item.isParcel ? 'Takeaway' : 'Dine In'}
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  }, [cur, setSelected, highlightedIds]);

  // ── Detail Modal ────────────────────────────────────────────────────────────
  const renderModal = () => {
    if (!selected) return null;
    const { date, time } = fmt(selected.createdAt);
    const cfg = STATUS_CONFIG[selected.status] ?? STATUS_CONFIG.pending;
    const nextStatus = NEXT_STATUS[selected.status];
    const nextLabel  = NEXT_LABEL[selected.status];

    return (
      <Modal visible animationType="slide" transparent onRequestClose={() => setSelected(null)}>
        <View style={styles.overlay}>
          <View style={[styles.modal, { paddingBottom: Spacing.xxl + bottom }]}>
            <ScrollView showsVerticalScrollIndicator={false}>

              {/* Header */}
              <View style={styles.modalHeader}>
                <View>
                  <Text style={styles.modalOrderNum}>#{selected.orderNumber}</Text>
                  <Text style={styles.modalTime}>{date} at {time}</Text>
                </View>
                <TouchableOpacity onPress={() => setSelected(null)} style={styles.closeBtn}>
                  <MaterialIcons name="close" size={22} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>

              {/* Status Row */}
              <View style={[styles.statusRow, { backgroundColor: cfg.bg, borderColor: cfg.color + '50' }]}>
                <MaterialIcons name={cfg.icon as any} size={20} color={cfg.color} />
                <Text style={[styles.statusRowText, { color: cfg.color }]}>{cfg.label}</Text>
                {selected.tableNumber ? (
                  <Text style={styles.tableTag}>{tableLabel(selected.tableNumber)}</Text>
                ) : null}
                {selected.isParcel ? (
                  <View style={styles.tableTagRow}>
                    <MaterialIcons name="inventory-2" size={13} color={Colors.textSecondary} />
                    <Text style={styles.tableTagText}>Parcel</Text>
                  </View>
                ) : null}
              </View>

              {/* Items */}
              <View style={styles.section}>
                {selected.items.map((item, i) => (
                  <View key={i} style={styles.itemRow}>
                    <Text style={styles.itemName} numberOfLines={1}>{item.productName}</Text>
                    <Text style={styles.itemQty}>×{item.quantity}</Text>
                    <Text style={styles.itemTotal}>{cur}{item.total.toFixed(2)}</Text>
                  </View>
                ))}
              </View>

              {/* Totals */}
              <View style={styles.totals}>
                <View style={styles.totalRow}><Text style={styles.totalLbl}>Subtotal</Text><Text style={styles.totalVal}>{cur}{selected.subtotal.toFixed(2)}</Text></View>
                <View style={styles.totalRow}><Text style={styles.totalLbl}>Tax</Text><Text style={styles.totalVal}>{cur}{selected.taxTotal.toFixed(2)}</Text></View>
                {selected.discountAmount > 0 && (
                  <View style={styles.totalRow}><Text style={[styles.totalLbl, { color: Colors.success }]}>Discount</Text><Text style={[styles.totalVal, { color: Colors.success }]}>-{cur}{selected.discountAmount.toFixed(2)}</Text></View>
                )}
                <View style={[styles.totalRow, styles.grandRow]}>
                  <Text style={styles.grandLbl}>Grand Total</Text>
                  <Text style={styles.grandVal}>{cur}{selected.grandTotal.toFixed(2)}</Text>
                </View>
                <View style={styles.totalRow}>
                  <Text style={styles.totalLbl}>Payment</Text>
                  <Text style={styles.totalVal}>{selected.paymentMethod.toUpperCase()}</Text>
                </View>
              </View>

              {/* Notes */}
              {selected.notes ? (
                <View style={styles.notesBox}>
                  <Text style={styles.notesLabel}>Notes</Text>
                  <Text style={styles.notesText}>{selected.notes}</Text>
                </View>
              ) : null}

              {/* Action Buttons */}
              <View style={styles.actions}>
                {nextStatus && nextLabel && selected.status !== 'cancelled' && (
                  <TouchableOpacity
                    style={[styles.actionBtn, { backgroundColor: cfg.color }]}
                    onPress={() => handleStatusUpdate(selected, nextStatus)}
                    disabled={updating}
                    activeOpacity={0.8}
                  >
                    {updating
                      ? <ActivityIndicator size="small" color={Colors.white} />
                      : <>
                          <MaterialIcons name={STATUS_CONFIG[nextStatus].icon as any} size={18} color={Colors.white} />
                          <Text style={styles.actionBtnText}>{nextLabel}</Text>
                        </>
                    }
                  </TouchableOpacity>
                )}

                <View style={styles.secondaryActions}>
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => handleReprint(selected)}
                    disabled={reprinting}
                    activeOpacity={0.75}
                  >
                    {reprinting
                      ? <ActivityIndicator size="small" color={Colors.primary} />
                      : <><MaterialIcons name="print" size={16} color={Colors.primary} /><Text style={styles.secondaryBtnText}>Reprint</Text></>
                    }
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.secondaryBtn, { borderColor: Colors.warning }]}
                    onPress={() => handlePrintKOT(selected)}
                    disabled={printingKot}
                    activeOpacity={0.75}
                  >
                    {printingKot
                      ? <ActivityIndicator size="small" color={Colors.warning} />
                      : <><MaterialIcons name="receipt-long" size={16} color={Colors.warning} /><Text style={[styles.secondaryBtnText, { color: Colors.warning }]}>KOT</Text></>
                    }
                  </TouchableOpacity>

                  {selected.status === 'pending' && (
                    <TouchableOpacity
                      style={[styles.secondaryBtn, { borderColor: Colors.danger }]}
                      onPress={() => handleCancel(selected)}
                      disabled={updating}
                      activeOpacity={0.75}
                    >
                      <MaterialIcons name="cancel" size={16} color={Colors.danger} />
                      <Text style={[styles.secondaryBtnText, { color: Colors.danger }]}>Cancel</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>

            </ScrollView>
          </View>
        </View>
      </Modal>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={Colors.surface} />

      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Orders</Text>
        <TouchableOpacity onPress={() => fetchOrders(1, activeTab, false, activeSource, query)} style={styles.refreshBtn}>
          <MaterialIcons name="refresh" size={22} color={Colors.primary} />
        </TouchableOpacity>
      </View>

      {/* New order banner */}
      {newOrderCount > 0 && (
        <TouchableOpacity
          style={styles.newOrderBanner}
          onPress={() => setNewOrderCount(0)}
          activeOpacity={0.85}
        >
          <MaterialIcons name="notifications-active" size={16} color={Colors.white} />
          <Text style={styles.newOrderBannerText}>
            {newOrderCount} new order{newOrderCount !== 1 ? 's' : ''} received
          </Text>
          <MaterialIcons name="close" size={14} color={Colors.white} />
        </TouchableOpacity>
      )}

      {/* Search */}
      <View style={styles.searchWrap}>
        <MaterialIcons name="search" size={20} color={Colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          value={search}
          onChangeText={setSearch}
          placeholder="Search order no, customer name or phone"
          placeholderTextColor={Colors.textMuted}
          returnKeyType="search"
          autoCorrect={false}
        />
        {search ? (
          <TouchableOpacity onPress={() => setSearch('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <MaterialIcons name="close" size={18} color={Colors.textMuted} />
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Status Tabs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs} contentContainerStyle={styles.tabsContent}>
        {TAB_FILTERS.map(t => (
          <TouchableOpacity
            key={t.key}
            style={[styles.tab, activeTab === t.key && styles.tabActive]}
            onPress={() => handleTabChange(t.key)}
            activeOpacity={0.75}
          >
            <Text style={[styles.tabText, activeTab === t.key && styles.tabTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Source Filter */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.sourceTabs} contentContainerStyle={styles.sourceTabsContent}>
        {SOURCE_FILTER_OPTIONS.map(s => {
          const isActive = activeSource === s.key;
          const textStyle = [styles.sourceFilterText, isActive && styles.sourceFilterTextActive];
          return (
            <TouchableOpacity
              key={s.key}
              style={[styles.sourceFilterBtn, isActive && styles.sourceFilterBtnActive]}
              onPress={() => handleSourceFilter(s.key)}
              activeOpacity={0.75}
            >
              {s.icon ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <MaterialIcons name={s.icon} size={14} color={isActive ? Colors.text : (SOURCE_CONFIG[s.key]?.color ?? Colors.textMuted)} />
                  <Text style={textStyle}>{s.label}</Text>
                </View>
              ) : (
                <Text style={textStyle}>{s.label}</Text>
              )}
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* List */}
      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={Colors.primary} />
          <Text style={styles.loadingText}>Loading orders...</Text>
        </View>
      ) : displayedOrders.length === 0 ? (
        <View style={styles.centered}>
          <MaterialIcons name="receipt-long" size={56} color={Colors.border} />
          <Text style={styles.emptyText}>No orders</Text>
          <Text style={styles.emptySubText}>
            {query.trim() ? `No orders match "${query.trim()}"` : activeTab === 'active' ? 'No active orders right now' : 'Orders will appear here'}
          </Text>
        </View>
      ) : (
        <FlatList
          data={displayedOrders}
          keyExtractor={o => o._id}
          renderItem={renderCard}
          style={{ flex: 1 }}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          ListFooterComponent={page < totalPages ? (
            <TouchableOpacity style={styles.loadMore} onPress={() => fetchOrders(page + 1, activeTab, true, activeSource, query)} disabled={loadingMore}>
              {loadingMore ? <ActivityIndicator color={Colors.primary} /> : <Text style={styles.loadMoreText}>Load More</Text>}
            </TouchableOpacity>
          ) : null}
        />
      )}

      {renderModal()}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: Colors.surface, paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xxl, paddingBottom: Spacing.lg,
    borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  headerTitle: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.text },
  refreshBtn: { padding: Spacing.sm },

  // Tabs
  tabs: { backgroundColor: Colors.surface, flexGrow: 0 },
  tabsContent: { paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm, gap: Spacing.sm, alignItems: 'center' },
  searchWrap: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    backgroundColor: Colors.surface, paddingHorizontal: Spacing.lg, paddingTop: Spacing.sm,
  },
  searchInput: {
    flex: 1, fontSize: FontSize.md, color: Colors.text, paddingVertical: 8, paddingHorizontal: Spacing.md,
    backgroundColor: Colors.background, borderRadius: BorderRadius.round, borderWidth: 1, borderColor: Colors.border,
  },
  tab: {
    paddingHorizontal: Spacing.lg, paddingVertical: 7, borderRadius: BorderRadius.round,
    backgroundColor: Colors.background, borderWidth: 1, borderColor: Colors.border,
  },
  tabActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  tabText: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.textSecondary },
  tabTextActive: { color: Colors.white, fontWeight: '700' },

  // Source filter row
  sourceTabs: { backgroundColor: Colors.card, flexGrow: 0, borderBottomWidth: 1, borderBottomColor: Colors.border },
  sourceTabsContent: { paddingHorizontal: Spacing.lg, paddingVertical: 8, gap: Spacing.sm, alignItems: 'center' },
  sourceFilterBtn: {
    paddingHorizontal: Spacing.md, paddingVertical: 6, minHeight: 32, justifyContent: 'center', borderRadius: BorderRadius.round,
    backgroundColor: Colors.background, borderWidth: 1, borderColor: Colors.border,
  },
  sourceFilterBtnActive: { backgroundColor: Colors.elevated, borderColor: Colors.textSecondary },
  sourceFilterText: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textMuted },
  sourceFilterTextActive: { color: Colors.text, fontWeight: '700' },

  // New order banner
  newOrderBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: Colors.primary, paddingHorizontal: Spacing.lg, paddingVertical: 10,
    justifyContent: 'center',
  },
  newOrderBannerText: { color: Colors.white, fontSize: FontSize.sm, fontWeight: '700', flex: 1, textAlign: 'center' },

  // Card
  list: { padding: Spacing.lg, paddingBottom: 120 },
  card: {
    backgroundColor: Colors.surface, borderRadius: BorderRadius.lg,
    padding: Spacing.lg, marginBottom: Spacing.md,
    borderWidth: 1, borderColor: Colors.border,
    shadowColor: '#8B3A1A', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07, shadowRadius: 4, elevation: 2,
  },
  cardHighlight: {
    borderColor: Colors.primary, borderWidth: 2,
    backgroundColor: Colors.primary + '08',
  },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: Spacing.sm },
  cardLeft: { flex: 1 },
  cardRight: { alignItems: 'flex-end' },
  orderNum: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.text },
  cardMeta: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: 2 },
  cardTotal: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.primary },
  cardTime: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
  cardBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flexWrap: 'wrap' },
  statusBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: Spacing.md, paddingVertical: 5,
    borderRadius: BorderRadius.round, borderWidth: 1, alignSelf: 'flex-start',
  },
  statusText: { fontSize: FontSize.sm, fontWeight: '700' },
  parcelTag: { fontSize: FontSize.xs, color: Colors.textSecondary, marginLeft: Spacing.sm },
  typeFilterRow: {
    flexDirection: 'row', gap: Spacing.sm, paddingHorizontal: Spacing.lg, paddingVertical: 8,
    backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  typeFilterBtn: {
    flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: BorderRadius.round,
    borderWidth: 1.5, borderColor: Colors.border, backgroundColor: Colors.background,
  },
  typeFilterBtnActive: { backgroundColor: Colors.primaryBg, borderColor: Colors.primary },
  typeFilterText: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textMuted },
  typeFilterTextActive: { color: Colors.primary },
  orderTypePill: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6, borderWidth: 1,
  },
  orderTypePillDineIn:   { backgroundColor: Colors.primaryBg, borderColor: Colors.primary + '40' },
  orderTypePillTakeaway: { backgroundColor: Colors.warningBg, borderColor: Colors.warning + '40' },
  orderTypePillText: { fontSize: 10, fontWeight: '700' },
  sourceBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: Spacing.sm, paddingVertical: 4,
    borderRadius: BorderRadius.round, borderWidth: 1,
  },
  sourceBadgeText: { fontSize: FontSize.xs, fontWeight: '700' },

  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: Spacing.sm },
  loadingText: { color: Colors.textSecondary, fontSize: FontSize.md },
  emptyText: { color: Colors.text, fontSize: FontSize.xl, fontWeight: '700', marginTop: Spacing.md },
  emptySubText: { color: Colors.textSecondary, fontSize: FontSize.md },
  loadMore: { backgroundColor: Colors.surface, borderRadius: BorderRadius.md, paddingVertical: Spacing.md, alignItems: 'center', borderWidth: 1, borderColor: Colors.border, marginTop: Spacing.sm },
  loadMoreText: { color: Colors.primary, fontWeight: '600', fontSize: FontSize.md },

  // Modal
  overlay: { flex: 1, backgroundColor: Colors.overlay, justifyContent: 'flex-end' },
  modal: {
    backgroundColor: Colors.surface, borderTopLeftRadius: BorderRadius.xxxl,
    borderTopRightRadius: BorderRadius.xxxl, padding: Spacing.xxl,
    maxHeight: '90%', borderWidth: 1, borderColor: Colors.border,
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: Spacing.md },
  modalOrderNum: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.text },
  modalTime: { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: 2 },
  closeBtn: { padding: Spacing.xs },
  statusRow: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    padding: Spacing.md, borderRadius: BorderRadius.lg,
    borderWidth: 1, marginBottom: Spacing.lg,
  },
  statusRowText: { fontSize: FontSize.md, fontWeight: '800', flex: 1 },
  tableTag: { fontSize: FontSize.sm, color: Colors.textSecondary, backgroundColor: Colors.card, paddingHorizontal: Spacing.sm, paddingVertical: 2, borderRadius: BorderRadius.sm },
  tableTagRow: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: Colors.card, paddingHorizontal: Spacing.sm, paddingVertical: 2, borderRadius: BorderRadius.sm },
  tableTagText: { fontSize: FontSize.sm, color: Colors.textSecondary },

  section: { backgroundColor: Colors.card, borderRadius: BorderRadius.lg, padding: Spacing.md, marginBottom: Spacing.md, borderWidth: 1, borderColor: Colors.border },
  itemRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  itemName: { flex: 1, fontSize: FontSize.md, color: Colors.text, fontWeight: '500' },
  itemQty: { fontSize: FontSize.md, color: Colors.textSecondary, marginHorizontal: Spacing.md },
  itemTotal: { fontSize: FontSize.md, fontWeight: '700', color: Colors.text },

  totals: { backgroundColor: Colors.card, borderRadius: BorderRadius.lg, padding: Spacing.md, marginBottom: Spacing.md, borderWidth: 1, borderColor: Colors.border },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5 },
  totalLbl: { fontSize: FontSize.md, color: Colors.textSecondary },
  totalVal: { fontSize: FontSize.md, color: Colors.text, fontWeight: '600' },
  grandRow: { borderTopWidth: 1, borderTopColor: Colors.border, marginTop: 4, paddingTop: Spacing.sm },
  grandLbl: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.text },
  grandVal: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.primary },

  notesBox: { backgroundColor: Colors.warningBg, borderRadius: BorderRadius.md, padding: Spacing.md, marginBottom: Spacing.md, borderWidth: 1, borderColor: Colors.warning + '40' },
  notesLabel: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.warning, marginBottom: 3 },
  notesText: { fontSize: FontSize.md, color: Colors.text },

  actions: { gap: Spacing.md, marginTop: Spacing.sm, paddingBottom: Spacing.xxl },
  actionBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: Spacing.sm, paddingVertical: 15, borderRadius: BorderRadius.lg,
  },
  actionBtnText: { color: Colors.white, fontSize: FontSize.lg, fontWeight: '800' },
  secondaryActions: { flexDirection: 'row', gap: Spacing.md },
  secondaryBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: Spacing.sm, paddingVertical: 12, borderRadius: BorderRadius.lg,
    borderWidth: 1.5, borderColor: Colors.primary, backgroundColor: Colors.primaryBg,
  },
  secondaryBtnText: { color: Colors.primary, fontSize: FontSize.md, fontWeight: '700' },
});

export default OrdersScreen;
