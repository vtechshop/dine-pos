import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, TextInput,
  StyleSheet, ActivityIndicator, Alert, BackHandler, StatusBar,
} from 'react-native';
import * as IntentLauncher from 'expo-intent-launcher';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import QRCode from 'react-native-qrcode-svg';

import { RootStackParamList, Order } from '../types';
import { useSettings } from '../context/SettingsContext';
import { useCart } from '../context/CartContext';
import {
  createOrder,
  cancelOrderAdmin,
  completeOrderPayment,
  completeOrderWithDetails,
  deductWallet,
  getActiveShift,
  PaymentDetails,
} from '../services/api';
import {
  getPendingOrder, clearPendingOrder,
  savePendingUpiPayment, loadPendingUpiPayment, clearPendingUpiPayment,
} from '../utils/paymentBridge';
import { printReceipt } from '../utils/receipt';
import { Colors, FontSize, Spacing, BorderRadius, Shadows } from '../utils/constants';

// ─── Types ────────────────────────────────────────────────────────────────────

type PayMethod = 'cash' | 'upi_intent' | 'upi_qr' | 'upi_collect' | 'card' | 'split';

interface SplitEntry {
  mode: 'cash' | 'upi_intent' | 'upi_qr' | 'upi_collect' | 'card';
  amount: string;
  transactionId: string;
}

const METHODS: Array<{ key: PayMethod; label: string; icon: keyof typeof MaterialIcons.glyphMap; color: string }> = [
  { key: 'cash',        label: 'Cash',       icon: 'payments',     color: '#2E7D32' },
  { key: 'upi_intent',  label: 'UPI Intent', icon: 'smartphone',   color: '#1565C0' },
  { key: 'upi_qr',      label: 'UPI QR',     icon: 'qr-code-2',    color: '#6A1B9A' },
  { key: 'upi_collect', label: 'UPI Collect', icon: 'send',         color: '#E65100' },
  { key: 'card',        label: 'Card',        icon: 'credit-card',  color: '#00695C' },
  { key: 'split',       label: 'Split',       icon: 'call-split',   color: '#C62828' },
];


type Props = NativeStackScreenProps<RootStackParamList, 'PaymentScreen'>;

// ─── Component ────────────────────────────────────────────────────────────────

const PaymentScreen: React.FC<Props> = ({ navigation, route }) => {
  const { mode, orderId, orderNumber, grandTotal, promos } = route.params;
  const { settings, refreshSettings } = useSettings();
  const { clearCart } = useCart();
  const sym = settings.currencySymbol || '₹';

  const [method, setMethod]       = useState<PayMethod>('cash');
  const [placing, setPlacing]     = useState(false);

  // The server refuses counter money (cash, UPI, card) while no shift is open. Check on every visit,
  // so it is said before the customer pays. Unknown (offline, shifts not in the plan) blocks nothing.
  const [noShift, setNoShift] = useState(false);
  const checkShift = useCallback(async (): Promise<boolean> => {
    let missing = false;
    try { missing = !(await getActiveShift()); } catch { /* unknown */ }
    setNoShift(missing);
    return missing;
  }, []);
  useFocusEffect(useCallback(() => { checkShift(); }, [checkShift]));

  const askForShift = () => Alert.alert(
    'Open a shift first',
    'Payments need an open shift. Open one, then come back here to finish this payment.',
    [
      { text: 'Not now', style: 'cancel' },
      { text: 'Open shift', onPress: () => navigation.navigate('ShiftScreen') },
    ],
  );

  // UPI Intent state — result comes from startActivityForResult via expo-intent-launcher
  type UpiStatus = 'idle' | 'launching' | 'success' | 'failed' | 'cancelled';
  const [upiStatus, setUpiStatus] = useState<UpiStatus>('idle');
  const [upiTxnId,  setUpiTxnId]  = useState('');

  // UPI Collect state
  const [collectUpiId, setCollectUpiId]     = useState('');
  const [collectSent, setCollectSent]       = useState(false);

  // UPI QR state
  const [txnId, setTxnId] = useState('');

  // Card state
  const [cardTxnId, setCardTxnId] = useState('');

  // Split state
  const [splits, setSplits] = useState<SplitEntry[]>([
    { mode: 'cash',       amount: '',  transactionId: '' },
    { mode: 'upi_intent', amount: '',  transactionId: '' },
    { mode: 'card',       amount: '',  transactionId: '' },
  ]);

  // Billing mode: order data from bridge
  const pendingOrderRef = useRef<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (mode === 'billing') {
      pendingOrderRef.current = getPendingOrder();
    }
    return () => { clearPendingOrder(); };
  }, [mode]);

  // Stable unique reference for billing-mode UPI recovery — generated once at
  // mount so every PaymentScreen instance gets a unique key even when orderId
  // and orderNumber are absent (billing mode passes neither as a route param).
  const localRef = useRef<string>(
    `upi_billing_${Date.now()}_${Math.random().toString(36).slice(2)}`
  );

  // UPI crash-gap recovery: if we find a persisted UPI success from a previous
  // launch, restore the success state so the cashier can complete the order.
  // Use a per-order key so stale records from a prior order never match the next one.
  const UPI_RECOVERY_KEY = `upi_pending_${orderId || orderNumber || localRef.current}`;

  useEffect(() => {
    if (mode !== 'billing') return;
    loadPendingUpiPayment().then(saved => {
      if (!saved) return;
      const ageMs = Date.now() - saved.ts;
      // Discard stale records older than 30 minutes — payment window expired
      if (ageMs > 30 * 60 * 1000) {
        clearPendingUpiPayment();
        return;
      }
      if (saved.orderRef === UPI_RECOVERY_KEY && saved.amount === grandTotal) {
        setMethod('upi_intent');
        setUpiTxnId(saved.txnId);
        setUpiStatus('success');
        Alert.alert(
          'UPI Payment Recovered',
          `UPI transaction ${saved.txnId || '(no ID)'} was confirmed before the app closed. Tap Confirm to complete the order.`,
        );
      } else {
        // Different order — stale record from a prior session; discard it
        clearPendingUpiPayment();
      }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Helpers ────────────────────────────────────────────────────────────────

  const upiString = useCallback((amount: number, ref: string) => {
    const pa  = encodeURIComponent(settings.upiId || '');
    const pn  = encodeURIComponent(settings.hotelName || 'DinePOS');
    const am  = amount.toFixed(2);
    const tn  = encodeURIComponent(`DinePOS-${ref}`);
    return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
  }, [settings.upiId, settings.hotelName]);

  const orderRef = orderNumber || orderId || 'ORD';

  const splitTotal = splits.reduce((s, e) => s + (parseFloat(e.amount) || 0), 0);
  const splitRemaining = grandTotal - splitTotal;

  // ── UPI Intent launch — real Android startActivityForResult ───────────────

  const launchUpiPayment = async () => {
    if (!settings.upiId) {
      Alert.alert('UPI Not Configured', 'Add your UPI ID in Settings → Payment.');
      return;
    }
    if (await checkShift()) { askForShift(); return; }
    const uri = upiString(grandTotal, orderRef);
    console.log('[UPI] Launching intent', { uri, amount: grandTotal, ref: orderRef });
    setUpiStatus('launching');
    try {
      console.log('[UPI] Intent launched — waiting for Android activity result');
      const result = await IntentLauncher.startActivityAsync('android.intent.action.VIEW', { data: uri });
      const extra        = (result.extra ?? {}) as Record<string, string>;
      const status       = String(extra.Status      ?? '').toUpperCase();
      const responseCode = String(extra.responseCode ?? '');
      const txnId        = String(extra.txnId ?? extra.txnRef ?? '');
      console.log('[UPI] Activity result', { resultCode: result.resultCode, status, responseCode, txnId });

      if (status === 'SUCCESS' || responseCode === '00') {
        console.log('[UPI] Status: SUCCESS', { txnId });
        setUpiTxnId(txnId);
        setUpiStatus('success');
        // Persist so the order can still be confirmed if the app is killed here
        savePendingUpiPayment({
          txnId,
          amount: grandTotal,
          orderRef: UPI_RECOVERY_KEY,
          ts: Date.now(),
          payload: pendingOrderRef.current,
        });
        console.log('[UPI] Payment confirmed — Confirm button now enabled');
      } else if (status === 'FAILURE') {
        console.log('[UPI] Status: FAILURE');
        setUpiStatus('failed');
      } else if (status === 'CANCELLED' || result.resultCode === 0) {
        console.log('[UPI] Status: CANCELLED');
        setUpiStatus('cancelled');
      } else {
        console.log('[UPI] Status: unknown — treating as failed', { status, responseCode });
        setUpiStatus('failed');
      }
    } catch (err) {
      console.log('[UPI] Intent error — no UPI app installed', { err: String(err) });
      Alert.alert('No UPI app installed', 'Install Google Pay, PhonePe, or BHIM to pay via UPI.\n\nOrder has NOT been marked paid.');
      setUpiStatus('idle');
    }
  };

  useEffect(() => {
    setUpiStatus('idle');
    setUpiTxnId('');
  }, [method]);

  // H-03: Block Android hardware back button while payment is in flight
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (placing) return true; // block back during payment
      return false;
    });
    return () => sub.remove();
  }, [placing]);

  // ── Split row helpers ──────────────────────────────────────────────────────

  const updateSplit = (idx: number, field: keyof SplitEntry, val: string) => {
    setSplits(prev => prev.map((e, i) => i === idx ? { ...e, [field]: val } : e));
  };

  const splitLabel = (m: SplitEntry['mode']): string => {
    const map: Record<SplitEntry['mode'], string> = {
      cash: 'Cash', upi_intent: 'UPI', upi_qr: 'UPI QR', upi_collect: 'UPI Collect', card: 'Card',
    };
    return map[m];
  };

  // ── Confirm handler ────────────────────────────────────────────────────────

  const handleConfirm = async () => {
    if (placing) return;
    if (method === 'upi_intent' && upiStatus !== 'success') return;

    // Validate
    if (method === 'split') {
      if (Math.abs(splitRemaining) > 1) {
        Alert.alert('Split Mismatch', `Remaining ${sym}${splitRemaining.toFixed(2)} must be ${sym}0.`);
        return;
      }
    }
    if (method === 'upi_collect' && !collectUpiId.trim()) {
      Alert.alert('UPI ID Required', 'Enter the customer UPI ID.');
      return;
    }
    if (!settings.upiId && (method === 'upi_intent' || method === 'upi_qr' || method === 'upi_collect')) {
      Alert.alert('UPI Not Configured', 'Add your hotel UPI ID in Settings → Payment before accepting UPI.');
      return;
    }

    const details: PaymentDetails = {};
    if (method === 'upi_intent') {
      details.upiApp = 'UPI Intent';
      if (upiTxnId) details.transactionId = upiTxnId;
    }
    if (method === 'upi_qr') {
      if (txnId.trim()) details.transactionId = txnId.trim();
    }
    if (method === 'card') {
      if (cardTxnId.trim()) details.transactionId = cardTxnId.trim();
    }
    if (method === 'upi_collect') {
      details.upiApp = collectUpiId.trim();
      if (txnId.trim()) details.transactionId = txnId.trim();
    }
    if (method === 'split') {
      const activeSplits = splits.filter(e => parseFloat(e.amount) > 0);
      details.payments = activeSplits.map(e => ({
        mode:          e.mode,
        amount:        parseFloat(e.amount),
        transactionId: e.transactionId.trim() || undefined,
      }));
      details.splitDetails = {
        cash: parseFloat(splits.find(s => s.mode === 'cash')?.amount || '0') || 0,
        upi:  parseFloat(splits.find(s => s.mode === 'upi_intent')?.amount || '0') || 0,
        card: parseFloat(splits.find(s => s.mode === 'card')?.amount || '0') || 0,
      };
    }

    setPlacing(true);
    if (await checkShift()) { setPlacing(false); askForShift(); return; }
    try {
      let completedOrder: Order | null = null;

      // Fetch authoritative settings before any print decision — prevents stale SQLite
      // cache (default printerMode='single') from routing receipts to the wrong printer.
      let freshSettings = settings;
      try {
        const fetched = await refreshSettings();
        if (fetched) freshSettings = fetched;
      } catch {}

      if (mode === 'billing') {
        // Create order, then confirm payment. KOT only fires on payment success.
        const payload = pendingOrderRef.current;
        if (!payload) throw new Error('Order data missing. Go back and retry.');
        // Only takeaway / counter parcel orders can be closed straight from 'pending' (server rule).
        // Dine-in, Swiggy, Zomato and QR orders still go through the kitchen, so the payment is
        // recorded with the order (payNow) and the order is closed later when served.
        const p = payload as { orderSource?: string; isParcel?: boolean };
        const quickService = p.orderSource === 'takeaway' || (p.orderSource === 'admin' && p.isParcel === true);
        if (quickService) {
          const created = await createOrder({ ...payload, paymentMethod: method } as Parameters<typeof createOrder>[0]);
          try {
            completedOrder = await completeOrderWithDetails(created._id, method, details);
          } catch (payErr) {
            // Payment confirmation failed — cancel the just-created order so it does not orphan
            cancelOrderAdmin(created._id).catch(() => {});
            throw payErr;
          }
          if (promos?.walletCustomerId && promos.walletAmount) {
            deductWallet(promos.walletCustomerId, promos.walletAmount, created._id).catch(() => {});
          }
        } else {
          const created = await createOrder({
            ...payload,
            paymentMethod: method,
            payNow: true,
            ...(details.splitDetails ? { splitDetails: details.splitDetails } : {}),
          } as Parameters<typeof createOrder>[0]);
          completedOrder = created;
          if (promos?.walletCustomerId && promos.walletAmount) {
            deductWallet(promos.walletCustomerId, promos.walletAmount, created._id).catch(() => {});
          }
        }
        // Order successfully created — UPI pending record is no longer needed
        clearPendingUpiPayment();
        // Wallet deduction runs above, fire-and-forget, once the order exists.
        // NOTE: coupon usageCount is now incremented atomically inside order creation; no call needed here.
        // NOTE: gift voucher is now deducted atomically inside order creation via giftVoucherCode; no call needed here.
      } else {
        // Cashier completing an existing order — capture return value so receipt prints
        completedOrder = await completeOrderPayment(orderId!, method, details);
      }

      // Dual mode: server socket handles receipt (scheduleOrderReceiptPrint → cashier device).
      // Single mode: server dispatches to cashier socket, but if not registered client prints directly.
      // Dedup in printReceiptBluetooth (module-level Set, 60 s) catches any duplicate from the socket.
      if (completedOrder && freshSettings.printerMode !== 'dual') {
        printReceipt(completedOrder, freshSettings).catch(() => {});
      }

      // Clear cart in billing mode
      if (mode === 'billing') clearCart();

      // Navigate
      if (mode === 'billing') {
        navigation.replace('MainTabs');
      } else {
        navigation.goBack(); // cashier returns to dashboard, useFocusEffect refreshes orders
      }
    } catch (err: any) {
      Alert.alert('Payment Failed', err.message || 'Could not process payment. Try again.');
    } finally {
      setPlacing(false);
    }
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  const active = METHODS.find(m => m.key === method)!;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="dark-content" backgroundColor={Colors.background} />
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => { if (!placing) navigation.goBack(); }} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={22} color={Colors.text} />
        </TouchableOpacity>
        <View style={styles.headerInfo}>
          <Text style={styles.headerAmount}>{sym}{grandTotal.toFixed(2)}</Text>
          {orderNumber ? <Text style={styles.headerOrder}>{orderNumber}</Text> : null}
        </View>
      </View>

      {noShift && (
        <TouchableOpacity style={styles.shiftBar} onPress={() => navigation.navigate('ShiftScreen')} activeOpacity={0.85}>
          <MaterialIcons name="schedule" size={20} color={Colors.warning} />
          <Text style={styles.shiftBarText}>Open a shift before taking payment</Text>
          <Text style={styles.shiftBarAction}>Open shift</Text>
        </TouchableOpacity>
      )}

      {/* Method tabs */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabsRow}
        style={styles.tabsScroll}
      >
        {METHODS.map(m => (
          <TouchableOpacity
            key={m.key}
            style={[styles.tab, method === m.key && { backgroundColor: m.color, borderColor: m.color }]}
            onPress={() => {
              setMethod(m.key);
              setCollectSent(false);
              setTxnId('');
            }}
            activeOpacity={0.8}
          >
            <MaterialIcons name={m.icon} size={18} color={method === m.key ? '#FFF' : Colors.textSecondary} />
            <Text style={[styles.tabText, method === m.key && styles.tabTextActive]}>{m.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">

        {/* ── CASH ─────────────────────────────────────────────────── */}
        {method === 'cash' && (
          <View style={styles.card}>
            <MaterialIcons name="payments" size={48} color="#2E7D32" style={styles.bigIcon} />
            <Text style={styles.cardTitle}>Cash Payment</Text>
            <Text style={styles.cardAmt}>{sym}{grandTotal.toFixed(2)}</Text>
            <Text style={styles.cardHint}>Collect cash from customer and mark as paid.</Text>
          </View>
        )}

        {/* ── UPI INTENT ───────────────────────────────────────────── */}
        {method === 'upi_intent' && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>UPI Intent</Text>
            <Text style={styles.cardAmt}>{sym}{grandTotal.toFixed(2)}</Text>

            {upiStatus === 'idle' && (
              <>
                <Text style={styles.cardHint}>
                  Hand the phone to the customer or tap below to open their UPI app.
                </Text>
                <TouchableOpacity style={styles.upiLaunchBtn} onPress={launchUpiPayment} activeOpacity={0.85}>
                  <MaterialIcons name="smartphone" size={22} color="#FFF" />
                  <Text style={styles.upiLaunchBtnText}>Pay {sym}{grandTotal.toFixed(2)} via UPI</Text>
                </TouchableOpacity>
              </>
            )}

            {upiStatus === 'launching' && (
              <ActivityIndicator size="large" color={Colors.primary} style={{ marginVertical: 28 }} />
            )}

            {upiStatus === 'success' && (
              <View style={styles.upiResult}>
                <MaterialIcons name="check-circle" size={56} color="#2E7D32" />
                <Text style={[styles.upiResultTitle, { color: '#2E7D32' }]}>Payment Successful</Text>
                {!!upiTxnId && <Text style={styles.upiTxnIdText}>Txn ID: {upiTxnId}</Text>}
                <Text style={styles.cardHint}>Tap "Confirm" below to record payment and print receipt.</Text>
              </View>
            )}

            {(upiStatus === 'failed' || upiStatus === 'cancelled') && (
              <View style={styles.upiResult}>
                <MaterialIcons
                  name={upiStatus === 'cancelled' ? 'cancel' : 'error-outline'}
                  size={56}
                  color={upiStatus === 'cancelled' ? Colors.textMuted : '#C62828'}
                />
                <Text style={[styles.upiResultTitle, { color: upiStatus === 'cancelled' ? Colors.textSecondary : '#C62828' }]}>
                  {upiStatus === 'cancelled' ? 'Payment Cancelled' : 'Payment Failed'}
                </Text>
                <TouchableOpacity style={styles.retryBtn} onPress={() => setUpiStatus('idle')}>
                  <Text style={styles.retryBtnText}>Try Again</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {/* ── UPI QR ───────────────────────────────────────────────── */}
        {method === 'upi_qr' && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>UPI QR Code</Text>
            <Text style={styles.cardAmt}>{sym}{grandTotal.toFixed(2)}</Text>
            {settings.upiId ? (
              <>
                <View style={styles.qrBox}>
                  <QRCode
                    value={upiString(grandTotal, orderRef)}
                    size={200}
                    backgroundColor="#FFFFFF"
                  />
                </View>
                <Text style={styles.upiIdText}>{settings.upiId}</Text>
                <Text style={styles.cardHint}>Customer scans and pays. Verify in your UPI app before marking paid.</Text>
                <TextInput
                  style={styles.txnInput}
                  placeholder="UPI Transaction ID (optional)"
                  placeholderTextColor={Colors.textMuted}
                  value={txnId}
                  onChangeText={setTxnId}
                  autoCapitalize="characters"
                />
              </>
            ) : (
              <View style={styles.configWarn}>
                <MaterialIcons name="warning" size={28} color="#E65100" />
                <Text style={styles.configWarnText}>
                  UPI ID not set. Go to Settings → Payment and add your UPI ID.
                </Text>
              </View>
            )}
          </View>
        )}

        {/* ── UPI COLLECT ──────────────────────────────────────────── */}
        {method === 'upi_collect' && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>UPI Collect Request</Text>
            <Text style={styles.cardAmt}>{sym}{grandTotal.toFixed(2)}</Text>
            <Text style={styles.cardHint}>Enter the customer's UPI ID to send a collect request:</Text>
            <TextInput
              style={styles.txnInput}
              placeholder="customer@upi"
              placeholderTextColor={Colors.textMuted}
              value={collectUpiId}
              onChangeText={v => { setCollectUpiId(v); setCollectSent(false); }}
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <View style={styles.collectStatus}>
              <MaterialIcons name="info-outline" size={18} color="#E65100" />
              <Text style={[styles.collectStatusText, { color: '#E65100' }]}>
                UPI Collect is not supported.{'\n'}Ask customer to pay via UPI ID manually and confirm receipt.
              </Text>
            </View>
            <TextInput
              style={[styles.txnInput, { marginTop: 12 }]}
              placeholder="UPI Transaction ID (optional)"
              placeholderTextColor={Colors.textMuted}
              value={txnId}
              onChangeText={setTxnId}
              autoCapitalize="characters"
            />
          </View>
        )}

        {/* ── CARD ─────────────────────────────────────────────────── */}
        {method === 'card' && (
          <View style={styles.card}>
            <MaterialIcons name="credit-card" size={48} color="#00695C" style={styles.bigIcon} />
            <Text style={styles.cardTitle}>Card Payment</Text>
            <Text style={styles.cardAmt}>{sym}{grandTotal.toFixed(2)}</Text>
            <Text style={styles.cardHint}>Swipe / tap card on your POS terminal.</Text>
            <TextInput
              style={styles.txnInput}
              placeholder="Card Approval / Transaction ID (optional)"
              placeholderTextColor={Colors.textMuted}
              value={cardTxnId}
              onChangeText={setCardTxnId}
              autoCapitalize="characters"
            />
          </View>
        )}

        {/* ── SPLIT ────────────────────────────────────────────────── */}
        {method === 'split' && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Split Payment</Text>
            <Text style={styles.cardAmt}>Total: {sym}{grandTotal.toFixed(2)}</Text>
            <Text style={styles.cardHint}>Enter amount for each payment method used:</Text>

            {splits.map((entry, idx) => (
              <View key={entry.mode} style={styles.splitRow}>
                <View style={styles.splitLabelBox}>
                  <Text style={styles.splitLabel}>{splitLabel(entry.mode)}</Text>
                </View>
                <View style={styles.splitInputWrap}>
                  <Text style={styles.splitRupee}>{sym}</Text>
                  <TextInput
                    style={styles.splitInput}
                    placeholder="0.00"
                    placeholderTextColor={Colors.textMuted}
                    keyboardType="decimal-pad"
                    value={entry.amount}
                    onChangeText={v => updateSplit(idx, 'amount', v)}
                  />
                </View>
              </View>
            ))}

            <View style={[styles.remainingRow, Math.abs(splitRemaining) < 0.01 ? styles.remainingOk : styles.remainingErr]}>
              <Text style={styles.remainingLabel}>Remaining</Text>
              <Text style={styles.remainingAmt}>
                {Math.abs(splitRemaining) < 0.01 ? `${sym}0.00 (done)` : `${sym}${Math.abs(splitRemaining).toFixed(2)}`}
              </Text>
            </View>
          </View>
        )}

        {/* ── Confirm button ────────────────────────────────────────── */}
        <TouchableOpacity
          style={[
            styles.confirmBtn,
            { backgroundColor: active.color },
            (placing ||
              (method === 'split' && Math.abs(splitRemaining) > 1) ||
              (method === 'upi_intent' && upiStatus !== 'success')
            ) && styles.confirmBtnDisabled,
          ]}
          onPress={handleConfirm}
          disabled={placing || (method === 'split' && Math.abs(splitRemaining) > 1) || (method === 'upi_intent' && upiStatus !== 'success')}
          activeOpacity={0.85}
        >
          {placing ? (
            <ActivityIndicator color="#FFF" />
          ) : (
            <>
              <MaterialIcons name="check-circle" size={20} color="#FFF" />
              <Text style={styles.confirmBtnText}>
                {method === 'cash'        ? 'Mark as paid (Cash)' :
                 method === 'upi_intent'  ? (upiStatus === 'success' ? 'Confirm UPI payment' : 'Launch UPI to Continue') :
                 method === 'upi_qr'      ? 'Customer Paid via QR' :
                 method === 'upi_collect' ? 'Mark as Received' :
                 method === 'card'        ? 'Mark as paid (Card)' :
                                           'Confirm Split Payment'}
              </Text>
            </>
          )}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  shiftBar: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Colors.warningBg, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md },
  shiftBarText: { flex: 1, color: Colors.text, fontSize: FontSize.sm, fontWeight: '600' },
  shiftBarAction: { color: Colors.primary, fontSize: FontSize.sm, fontWeight: '800' },
  root:        { flex: 1, backgroundColor: Colors.background ?? '#F5F5F5' },
  header:      { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md, backgroundColor: Colors.surface, ...Shadows.sm },
  backBtn:     { padding: 4, marginRight: Spacing.md },
  headerInfo:  { flex: 1 },
  headerAmount:{ fontSize: FontSize.xxl, fontWeight: '800', color: Colors.text },
  headerOrder: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: 2 },

  tabsScroll:  { flexGrow: 0 },
  tabsRow:     { paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm, gap: 8 },
  tab:         {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: Spacing.md, paddingVertical: 8,
    borderRadius: BorderRadius.lg, borderWidth: 1.5, borderColor: Colors.border,
    backgroundColor: Colors.surface,
  },
  tabText:       { fontSize: FontSize.sm, fontWeight: '600', color: Colors.textSecondary },
  tabTextActive: { color: '#FFF' },

  body:        { padding: Spacing.lg, paddingBottom: Spacing.xxxl },
  card:        {
    backgroundColor: Colors.surface, borderRadius: BorderRadius.xl,
    padding: Spacing.xl, marginBottom: Spacing.lg, ...Shadows.md,
    alignItems: 'center',
  },
  bigIcon:     { marginBottom: Spacing.md },
  cardTitle:   { fontSize: FontSize.xl, fontWeight: '700', color: Colors.text, marginBottom: 4 },
  cardAmt:     { fontSize: FontSize.xxxl, fontWeight: '800', color: Colors.primary, marginBottom: Spacing.sm },
  cardHint:    { fontSize: FontSize.sm, color: Colors.textSecondary, textAlign: 'center', marginBottom: Spacing.lg, lineHeight: 20 },

  // UPI Intent
  upiLaunchBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 10, backgroundColor: '#1565C0', paddingVertical: 14, paddingHorizontal: 28,
    borderRadius: BorderRadius.md, marginTop: Spacing.md, width: '100%',
  },
  upiLaunchBtnText: { color: '#FFF', fontSize: FontSize.md, fontWeight: '700' },
  upiResult:     { alignItems: 'center', paddingVertical: Spacing.md, gap: Spacing.sm, width: '100%' },
  upiResultTitle:{ fontSize: FontSize.lg, fontWeight: '700', color: Colors.text },
  upiTxnIdText:  { fontSize: FontSize.sm, color: Colors.textSecondary },

  retryBtn:      { paddingVertical: 8, paddingHorizontal: 20, borderRadius: BorderRadius.md, borderWidth: 1.5, borderColor: Colors.border, marginTop: Spacing.sm },
  retryBtnText:  { fontSize: FontSize.sm, color: Colors.textSecondary, fontWeight: '600' },

  // UPI QR
  qrBox:         { padding: 16, backgroundColor: '#FFF', borderRadius: BorderRadius.lg, marginBottom: Spacing.md, ...Shadows.sm },
  upiIdText:     { fontSize: FontSize.sm, fontWeight: '700', color: Colors.textSecondary, marginBottom: 4 },

  // UPI Collect
  sendBtn:         { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#1565C0', paddingVertical: 12, paddingHorizontal: 24, borderRadius: BorderRadius.md, marginTop: Spacing.sm },
  sendBtnDisabled: { opacity: 0.4 },
  sendBtnText:     { color: '#FFF', fontWeight: '700', fontSize: FontSize.md },
  collectStatus:   { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: Spacing.md, backgroundColor: '#E3F2FD', padding: 12, borderRadius: BorderRadius.md },
  collectStatusText: { flex: 1, fontSize: FontSize.sm, color: '#1565C0', lineHeight: 20 },

  // Card
  txnInput:    {
    width: '100%', borderWidth: 1.5, borderColor: Colors.border,
    borderRadius: BorderRadius.md, padding: Spacing.md,
    fontSize: FontSize.md, color: Colors.text, backgroundColor: Colors.background ?? '#F5F5F5',
    marginTop: Spacing.sm,
  },
  configWarn:     { alignItems: 'center', gap: 8 },
  configWarnText: { textAlign: 'center', color: '#E65100', fontSize: FontSize.sm, lineHeight: 20 },

  // Split
  splitRow:       { flexDirection: 'row', alignItems: 'center', marginBottom: 10, width: '100%' },
  splitLabelBox:  { width: 90 },
  splitLabel:     { fontSize: FontSize.md, fontWeight: '600', color: Colors.text },
  splitInputWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: Colors.border, borderRadius: BorderRadius.md, paddingHorizontal: 10 },
  splitRupee:     { fontSize: FontSize.md, color: Colors.textSecondary, marginRight: 4 },
  splitInput:     { flex: 1, fontSize: FontSize.md, color: Colors.text, paddingVertical: 10 },
  remainingRow:   { flexDirection: 'row', justifyContent: 'space-between', width: '100%', padding: 12, borderRadius: BorderRadius.md, marginTop: 8 },
  remainingOk:    { backgroundColor: '#E8F5E9' },
  remainingErr:   { backgroundColor: '#FFEBEE' },
  remainingLabel: { fontSize: FontSize.md, fontWeight: '600', color: Colors.text },
  remainingAmt:   { fontSize: FontSize.md, fontWeight: '700', color: Colors.text },

  // Confirm
  confirmBtn:         {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    paddingVertical: 16, borderRadius: BorderRadius.lg, ...Shadows.md,
  },
  confirmBtnDisabled: { opacity: 0.5 },
  confirmBtnText:     { color: '#FFF', fontSize: FontSize.lg, fontWeight: '800' },
});

export default PaymentScreen;
