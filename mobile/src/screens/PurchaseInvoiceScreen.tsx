import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, ActivityIndicator, Alert, ScrollView,
} from 'react-native';
import Modal from '../components/KeyboardSafeModal';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { Colors, Spacing, FontSize, BorderRadius, Shadows } from '../utils/constants';
import { useSettings } from '../context/SettingsContext';
import * as api from '../services/api';
import { Vendor } from '../types';

type InvoiceStatus = 'all' | 'draft' | 'verified' | 'paid' | 'cancelled';

const STATUS_COLORS: Record<string, string> = {
  draft:     '#F59E0B',
  verified:  Colors.primary,
  paid:      Colors.success,
  cancelled: Colors.danger,
};

const STATUS_LABELS: Record<string, string> = {
  draft:     'Draft',
  verified:  'Verified',
  paid:      'Paid',
  cancelled: 'Cancelled',
};

// Local (hotel) date, not UTC: toISOString() gives yesterday before 5:30 am IST.
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const isValidDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v).getTime());

interface Invoice extends Record<string, any> {
  _id: string;
  invoiceNumber: string;
  vendorInvoiceNo?: string;
  invoiceDate: string;
  vendorSnapshot?: { businessName?: string };
  grandTotal: number;
  status: string;
}

const PurchaseInvoiceScreen: React.FC = () => {
  const { settings } = useSettings();
  const { bottom, top } = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const cur = settings.currencySymbol || '₹';
  const fmt = (n: number) => `${cur}${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

  const [invoices, setInvoices]   = useState<Invoice[]>([]);
  const [total, setTotal]         = useState(0);
  const [loading, setLoading]     = useState(true);
  const [status, setStatus]       = useState<InvoiceStatus>('all');
  const [page, setPage]           = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving]       = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  // Vendor picker
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [vendorName, setVendorName] = useState('');
  const [showVendorPicker, setShowVendorPicker] = useState(false);
  const [vendorSearch, setVendorSearch] = useState('');
  const [vendorsLoading, setVendorsLoading] = useState(false);

  const [form, setForm] = useState({
    vendorId: '',
    vendorInvoiceNo: '',
    invoiceDate: todayStr(),
    subtotal: '',
    taxTotal: '',
    freight: '',
    discount: '',
    notes: '',
  });

  const load = useCallback(async (p = 1) => {
    setLoading(true);
    try {
      const params: Record<string, any> = { page: p };
      if (status !== 'all') params.status = status;
      const data = await api.getPurchaseInvoices(params);
      if (p === 1) setInvoices(data.invoices as Invoice[]);
      else setInvoices(prev => [...prev, ...(data.invoices as Invoice[])]);
      setTotal(data.total);
      setPage(p);
    } catch {
      Alert.alert('Error', 'Failed to load invoices');
    } finally {
      setLoading(false);
    }
  }, [status]);

  useFocusEffect(useCallback(() => { load(1); }, [load]));

  const loadVendors = useCallback(async () => {
    setVendorsLoading(true);
    try {
      const res = await api.getVendors({ active: 'true', limit: 200 });
      setVendors(res?.vendors ?? []);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to load vendors');
    } finally {
      setVendorsLoading(false);
    }
  }, []);

  const openCreate = () => {
    setShowCreate(true);
    loadVendors();
  };

  const closeCreate = () => {
    setShowCreate(false);
    setShowVendorPicker(false);
  };

  const filteredVendors = vendorSearch.trim()
    ? vendors.filter(v => `${v.businessName} ${v.vendorCode ?? ''} ${v.mobile ?? ''}`.toLowerCase().includes(vendorSearch.trim().toLowerCase()))
    : vendors;

  const create = async () => {
    if (!form.vendorId) { Alert.alert('Validation', 'Please select a vendor'); return; }
    if (!isValidDate(form.invoiceDate)) { Alert.alert('Validation', 'Enter the invoice date as YYYY-MM-DD'); return; }
    const nums = [form.subtotal, form.taxTotal, form.freight, form.discount].map(v => (v.trim() === '' ? 0 : Number(v)));
    if (nums.some(n => !Number.isFinite(n) || n < 0)) { Alert.alert('Validation', 'Amounts must be numbers of 0 or more'); return; }
    const [subtotal, taxTotal, freight, discount] = nums;
    if (subtotal <= 0) { Alert.alert('Validation', 'Enter the subtotal'); return; }
    const grandTotal = Math.round((subtotal + taxTotal + freight - discount) * 100) / 100;
    if (grandTotal <= 0) { Alert.alert('Validation', 'Discount cannot be more than the invoice amount'); return; }

    setSaving(true);
    try {
      await api.createPurchaseInvoice({
        vendorId:       form.vendorId,
        vendorInvoiceNo: form.vendorInvoiceNo.trim() || undefined,
        invoiceDate:    form.invoiceDate,
        subtotal,
        taxTotal,
        freight,
        discount,
        grandTotal,
        notes:          form.notes.trim() || undefined,
      });
      closeCreate();
      setForm({ vendorId: '', vendorInvoiceNo: '', invoiceDate: todayStr(), subtotal: '', taxTotal: '', freight: '', discount: '', notes: '' });
      setVendorName('');
      load(1);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to create invoice');
    } finally {
      setSaving(false);
    }
  };

  const verify = (id: string) => {
    Alert.alert('Verify Invoice', 'Mark this invoice as verified?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Verify', onPress: async () => {
          setActionLoading(id);
          try {
            await api.verifyPurchaseInvoice(id);
            load(1);
          } catch (err: any) {
            Alert.alert('Error', err?.message || 'Failed to verify');
          } finally { setActionLoading(null); }
        },
      },
    ]);
  };

  // Paying records a vendor payment for the full invoice amount. Android shows at most
  // three buttons, so the three methods are the buttons; tap outside to cancel.
  const markPaid = (item: Invoice) => {
    const pay = async (method: 'cash' | 'upi' | 'bank_transfer') => {
      setActionLoading(item._id);
      try {
        await api.markPurchaseInvoicePaid(item._id, '', method);
        load(1);
      } catch (err: any) {
        Alert.alert('Error', err?.message || 'Failed to mark paid');
      } finally { setActionLoading(null); }
    };
    Alert.alert(
      'Mark as Paid',
      `Record a payment of ${fmt(item.grandTotal)} to ${item.vendorSnapshot?.businessName ?? 'this vendor'}. How was it paid?\n\nTap outside to cancel.`,
      [
        { text: 'Cash', onPress: () => pay('cash') },
        { text: 'UPI', onPress: () => pay('upi') },
        { text: 'Bank', onPress: () => pay('bank_transfer') },
      ],
      { cancelable: true },
    );
  };

  const cancelInvoice = (id: string) => {
    Alert.alert('Cancel Invoice', 'Cancel this purchase invoice? This cannot be undone.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Cancel Invoice', style: 'destructive', onPress: async () => {
          setActionLoading(id);
          try {
            await api.cancelPurchaseInvoice(id);
            load(1);
          } catch (err: any) {
            Alert.alert('Error', err?.message || 'Failed to cancel');
          } finally { setActionLoading(null); }
        },
      },
    ]);
  };

  const renderInvoice = ({ item }: { item: Invoice }) => {
    const statusColor = STATUS_COLORS[item.status] ?? Colors.textMuted;
    const isActioning = actionLoading === item._id;

    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.invoiceNum}>{item.invoiceNumber}</Text>
            {item.vendorInvoiceNo && <Text style={styles.vendorInvoiceNum}>Vendor: {item.vendorInvoiceNo}</Text>}
          </View>
          <View style={[styles.statusBadge, { backgroundColor: statusColor + '20' }]}>
            <Text style={[styles.statusText, { color: statusColor }]}>{STATUS_LABELS[item.status] ?? item.status}</Text>
          </View>
        </View>

        <View style={styles.cardRow}>
          <Text style={styles.vendorName}>
            {item.vendorSnapshot?.businessName ?? 'Unknown Vendor'}
          </Text>
          <Text style={styles.amount}>{fmt(item.grandTotal)}</Text>
        </View>

        <Text style={styles.date}>{new Date(item.invoiceDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</Text>

        {isActioning ? (
          <ActivityIndicator color={Colors.primary} style={{ marginTop: 8 }} />
        ) : (
          <View style={styles.actionRow}>
            {item.status === 'draft' && (
              <TouchableOpacity style={styles.actionBtn} onPress={() => verify(item._id)}>
                <MaterialIcons name="verified" size={14} color={Colors.primary} />
                <Text style={[styles.actionBtnText, { color: Colors.primary }]}>Verify</Text>
              </TouchableOpacity>
            )}
            {item.status === 'verified' && (
              <TouchableOpacity style={styles.actionBtn} onPress={() => markPaid(item)}>
                <MaterialIcons name="payments" size={14} color={Colors.success} />
                <Text style={[styles.actionBtnText, { color: Colors.success }]}>Mark Paid</Text>
              </TouchableOpacity>
            )}
            {(item.status === 'draft' || item.status === 'verified') && (
              <TouchableOpacity style={styles.actionBtn} onPress={() => cancelInvoice(item._id)}>
                <MaterialIcons name="block" size={14} color={Colors.danger} />
                <Text style={[styles.actionBtnText, { color: Colors.danger }]}>Cancel</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={[styles.container, { paddingBottom: bottom }]}>
      {/* Filter tabs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs} contentContainerStyle={styles.tabsContent}>
        {(['all', 'draft', 'verified', 'paid', 'cancelled'] as InvoiceStatus[]).map(s => (
          <TouchableOpacity
            key={s}
            style={[styles.tab, status === s && styles.tabActive]}
            onPress={() => setStatus(s)}
          >
            <Text style={[styles.tabText, status === s && styles.tabTextActive]}>
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <View style={styles.toolbar}>
        <Text style={styles.countText}>{total} invoice{total !== 1 ? 's' : ''}</Text>
        <TouchableOpacity style={styles.createBtn} onPress={openCreate}>
          <MaterialIcons name="add" size={18} color={Colors.white} />
          <Text style={styles.createBtnText}>New Invoice</Text>
        </TouchableOpacity>
      </View>

      {loading && page === 1 ? (
        <ActivityIndicator color={Colors.primary} style={{ marginTop: 40 }} />
      ) : (
        <FlatList
          data={invoices}
          keyExtractor={item => item._id}
          renderItem={renderInvoice}
          contentContainerStyle={{ padding: Spacing.md }}
          ListEmptyComponent={
            <View style={styles.empty}>
              <MaterialIcons name="receipt-long" size={48} color={Colors.textMuted} />
              <Text style={styles.emptyText}>No invoices found</Text>
            </View>
          }
          onEndReached={() => { if (invoices.length < total) load(page + 1); }}
          onEndReachedThreshold={0.3}
          ListFooterComponent={loading && page > 1 ? <ActivityIndicator color={Colors.primary} style={{ margin: 16 }} /> : null}
        />
      )}

      {/* Create Modal */}
      <Modal visible={showCreate} animationType="slide" presentationStyle="pageSheet" statusBarTranslucent onRequestClose={() => (showVendorPicker ? setShowVendorPicker(false) : closeCreate())}>
        <View style={styles.modal}>
          <View style={[styles.modalHeader, { paddingTop: top + Spacing.md }]}>
            <Text style={styles.modalTitle}>{showVendorPicker ? 'Select Vendor' : 'New Purchase Invoice'}</Text>
            <TouchableOpacity onPress={() => (showVendorPicker ? setShowVendorPicker(false) : closeCreate())} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <MaterialIcons name="close" size={24} color={Colors.text} />
            </TouchableOpacity>
          </View>
          {showVendorPicker ? (
            <View style={{ flex: 1 }}>
              <View style={styles.searchBox}>
                <MaterialIcons name="search" size={20} color={Colors.textMuted} />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search vendors..."
                  placeholderTextColor={Colors.textMuted}
                  value={vendorSearch}
                  onChangeText={setVendorSearch}
                />
              </View>
              {vendorsLoading ? (
                <ActivityIndicator color={Colors.primary} style={{ marginTop: 40 }} />
              ) : (
                <FlatList
                  data={filteredVendors}
                  keyExtractor={v => v._id}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ padding: Spacing.md, paddingBottom: 40 + bottom }}
                  renderItem={({ item: v }) => (
                    <TouchableOpacity
                      style={[styles.vendorRow, form.vendorId === v._id && styles.vendorRowActive]}
                      onPress={() => {
                        setForm(f => ({ ...f, vendorId: v._id }));
                        setVendorName(v.businessName);
                        setShowVendorPicker(false);
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.vendorRowName}>{v.businessName}</Text>
                        <Text style={styles.vendorRowSub}>{[v.vendorCode, v.mobile, v.gstNumber].filter(Boolean).join(' · ')}</Text>
                      </View>
                      {form.vendorId === v._id && <MaterialIcons name="check" size={20} color={Colors.primary} />}
                    </TouchableOpacity>
                  )}
                  ListEmptyComponent={
                    <View style={styles.empty}>
                      <MaterialIcons name="storefront" size={44} color={Colors.textMuted} />
                      <Text style={styles.emptyText}>{vendors.length ? 'No matching vendors' : 'No vendors yet'}</Text>
                      <TouchableOpacity
                        style={[styles.createBtn, { marginTop: Spacing.md, paddingVertical: Spacing.sm }]}
                        onPress={() => { closeCreate(); navigation.navigate('Vendors'); }}
                      >
                        <MaterialIcons name="add" size={18} color={Colors.white} />
                        <Text style={styles.createBtnText}>Add a vendor</Text>
                      </TouchableOpacity>
                    </View>
                  }
                />
              )}
            </View>
          ) : (
          <ScrollView style={styles.modalBody} contentContainerStyle={{ paddingBottom: bottom }} keyboardShouldPersistTaps="handled">

            <Text style={styles.fieldLabel}>Vendor *</Text>
            <TouchableOpacity style={[styles.input, styles.pickerField]} onPress={() => { setVendorSearch(''); setShowVendorPicker(true); }}>
              <Text style={[styles.pickerText, !vendorName && { color: Colors.textMuted }]} numberOfLines={1}>
                {vendorName || 'Select vendor'}
              </Text>
              <MaterialIcons name="arrow-drop-down" size={24} color={Colors.textMuted} />
            </TouchableOpacity>

            <Text style={styles.fieldLabel}>Vendor Invoice No.</Text>
            <TextInput style={styles.input} placeholder="Supplier's own invoice number" placeholderTextColor={Colors.textMuted} value={form.vendorInvoiceNo} onChangeText={v => setForm(f => ({ ...f, vendorInvoiceNo: v }))} />

            <Text style={styles.fieldLabel}>Invoice Date * (YYYY-MM-DD)</Text>
            <TextInput style={styles.input} placeholder="YYYY-MM-DD" placeholderTextColor={Colors.textMuted} value={form.invoiceDate} onChangeText={v => setForm(f => ({ ...f, invoiceDate: v }))} />

            <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>Subtotal *</Text>
                <TextInput style={styles.input} placeholder="0" placeholderTextColor={Colors.textMuted} value={form.subtotal} onChangeText={v => setForm(f => ({ ...f, subtotal: v }))} keyboardType="decimal-pad" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>Tax</Text>
                <TextInput style={styles.input} placeholder="0" placeholderTextColor={Colors.textMuted} value={form.taxTotal} onChangeText={v => setForm(f => ({ ...f, taxTotal: v }))} keyboardType="decimal-pad" />
              </View>
            </View>

            <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>Freight</Text>
                <TextInput style={styles.input} placeholder="0" placeholderTextColor={Colors.textMuted} value={form.freight} onChangeText={v => setForm(f => ({ ...f, freight: v }))} keyboardType="decimal-pad" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>Discount</Text>
                <TextInput style={styles.input} placeholder="0" placeholderTextColor={Colors.textMuted} value={form.discount} onChangeText={v => setForm(f => ({ ...f, discount: v }))} keyboardType="decimal-pad" />
              </View>
            </View>

            {/* Grand total preview */}
            {(form.subtotal || form.taxTotal) ? (
              <View style={styles.totalPreview}>
                <Text style={styles.totalPreviewLabel}>Grand Total (preview)</Text>
                <Text style={styles.totalPreviewVal}>
                  {fmt((parseFloat(form.subtotal) || 0) + (parseFloat(form.taxTotal) || 0) + (parseFloat(form.freight) || 0) - (parseFloat(form.discount) || 0))}
                </Text>
              </View>
            ) : null}

            <Text style={styles.fieldLabel}>Notes</Text>
            <TextInput style={[styles.input, { minHeight: 60 }]} placeholder="Optional notes" placeholderTextColor={Colors.textMuted} value={form.notes} onChangeText={v => setForm(f => ({ ...f, notes: v }))} multiline />

            <TouchableOpacity style={[styles.saveBtn, saving && { opacity: 0.6 }]} onPress={create} disabled={saving}>
              {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.saveBtnText}>Create Invoice</Text>}
            </TouchableOpacity>
          </ScrollView>
          )}
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },

  // flexGrow 0 (not a fixed maxHeight): chips keep their natural height at any font size.
  tabs: { flexGrow: 0, backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border },
  tabsContent: { gap: 8, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm, alignItems: 'center' },
  tab: { paddingHorizontal: Spacing.md, paddingVertical: 6, borderRadius: BorderRadius.round, borderWidth: 1, borderColor: Colors.border },
  tabActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  tabText: { fontSize: FontSize.sm, color: Colors.textMuted, fontWeight: '600' },
  tabTextActive: { color: Colors.white },

  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm },
  countText: { fontSize: FontSize.sm, color: Colors.textMuted },
  createBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: Colors.primary, paddingHorizontal: Spacing.md, paddingVertical: Spacing.xs, borderRadius: BorderRadius.md },
  createBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.sm },

  card: { backgroundColor: Colors.surface, borderRadius: BorderRadius.lg, padding: Spacing.md, marginBottom: Spacing.sm, ...Shadows.sm },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 6 },
  invoiceNum: { fontSize: FontSize.md, fontWeight: '800', color: Colors.text },
  vendorInvoiceNum: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: BorderRadius.round },
  statusText: { fontSize: FontSize.xs, fontWeight: '700' },
  cardRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  vendorName: { fontSize: FontSize.sm, color: Colors.textSecondary },
  amount: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.text },
  date: { fontSize: FontSize.xs, color: Colors.textMuted },
  actionRow: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.sm },
  actionBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: Spacing.sm, paddingVertical: 4, borderRadius: BorderRadius.sm, borderWidth: 1, borderColor: Colors.border },
  actionBtnText: { fontSize: FontSize.xs, fontWeight: '600' },

  empty: { alignItems: 'center', paddingTop: 60 },
  emptyText: { fontSize: FontSize.lg, color: Colors.textMuted, marginTop: Spacing.md },

  modal: { flex: 1, backgroundColor: Colors.background },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: Spacing.md, backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border },
  modalTitle: { fontSize: FontSize.xl, fontWeight: '700', color: Colors.text },
  modalBody: { padding: Spacing.md },
  fieldLabel: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.text, marginBottom: 4, marginTop: Spacing.sm },
  input: { backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, borderRadius: BorderRadius.md, padding: Spacing.sm, fontSize: FontSize.md, color: Colors.text },
  totalPreview: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: Colors.primary + '10', padding: Spacing.sm, borderRadius: BorderRadius.md, marginTop: Spacing.sm },
  totalPreviewLabel: { fontSize: FontSize.sm, color: Colors.textSecondary },
  totalPreviewVal: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.primary },
  saveBtn: { backgroundColor: Colors.primary, padding: Spacing.md, borderRadius: BorderRadius.md, alignItems: 'center', marginTop: Spacing.lg, marginBottom: 40 },
  saveBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.md },

  pickerField: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pickerText: { flex: 1, fontSize: FontSize.md, color: Colors.text },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, margin: Spacing.md, marginBottom: 0, paddingHorizontal: Spacing.sm, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, borderRadius: BorderRadius.md },
  searchInput: { flex: 1, paddingVertical: Spacing.sm, fontSize: FontSize.md, color: Colors.text },
  vendorRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.surface, padding: Spacing.md, borderRadius: BorderRadius.md, borderWidth: 1, borderColor: Colors.border, marginBottom: Spacing.sm },
  vendorRowActive: { borderColor: Colors.primary, backgroundColor: Colors.primaryBg },
  vendorRowName: { fontSize: FontSize.md, fontWeight: '700', color: Colors.text },
  vendorRowSub: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
});

export default PurchaseInvoiceScreen;
