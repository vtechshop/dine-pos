import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, Alert, RefreshControl,
} from 'react-native';
import Modal from '../components/KeyboardSafeModal';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { Colors, Spacing, FontSize, BorderRadius, Shadows } from '../utils/constants';
import * as api from '../services/api';
import { Table } from '../types';
import { PremiumGate } from '../components/PremiumGate';

const STATUS_COLORS: Record<Table['status'], string> = {
  available: Colors.success,
  occupied:  Colors.danger,
  reserved:  Colors.warning,
  inactive:  Colors.textMuted,
};
const STATUS_LABELS: Record<Table['status'], string> = {
  available: 'Available',
  occupied:  'Occupied',
  reserved:  'Reserved',
  inactive:  'Inactive',
};

const errMsg = (e: unknown, fallback: string) => {
  const err = e as { code?: string; message?: string };
  if (err?.code === 'FEATURE_DISABLED') return 'Tables are not enabled on your plan. Contact support to turn it on.';
  return err?.message || fallback;
};

const TableLayoutScreen: React.FC = () => {
  const navigation = useNavigation();
  const { bottom } = useSafeAreaInsets();
  const [tables,    setTables]    = useState<Table[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editTable, setEditTable] = useState<Table | null>(null);
  const [saving,    setSaving]    = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [actionFor, setActionFor] = useState<Table | null>(null);

  const [form, setForm] = useState({
    number: '', name: '', capacity: '4', shape: 'square' as 'square' | 'round',
  });

  const loadTables = useCallback(async (pull = false) => {
    try {
      if (pull) setRefreshing(true); else setLoading(true);
      const data = await api.getTables();
      setTables((Array.isArray(data) ? data : []).slice().sort((a, b) => a.number - b.number));
      setLoadError(null);
    } catch (e) {
      // Shown on the screen (with Try again) instead of a popup over an empty map.
      setLoadError(errMsg(e, 'Could not load tables. Check the internet and try again.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, []);

  useFocusEffect(useCallback(() => { loadTables(); }, [loadTables]));

  const openAdd = () => {
    setEditTable(null);
    setForm({ number: '', name: '', capacity: '4', shape: 'square' });
    setShowModal(true);
  };

  const openEdit = (t: Table) => {
    setEditTable(t);
    setForm({ number: String(t.number), name: t.name, capacity: String(t.capacity), shape: t.shape });
    setShowModal(true);
  };

  const saveTable = async () => {
    const fail = (m: string) => Alert.alert('Check the table', m);
    const num = Number(form.number.trim());
    if (!form.number.trim() || !Number.isInteger(num) || num < 1 || num > 9999) return fail('Table number must be a whole number like 1, 2, 3.');
    const dup = tables.find(t => t.number === num && t._id !== editTable?._id);
    if (dup) return fail(`Table ${num} already exists. Use a different number.`);
    const cap = form.capacity.trim() === '' ? 4 : Number(form.capacity.trim());
    if (!Number.isInteger(cap) || cap < 1 || cap > 50) return fail('Capacity must be a whole number from 1 to 50.');
    setSaving(true);
    try {
      const payload = {
        number:   num,
        name:     form.name.trim(),
        capacity: cap,
        shape:    form.shape,
      };
      if (editTable) {
        await api.updateTable(editTable._id, payload);
      } else {
        await api.createTable(payload);
      }
      setShowModal(false);
      loadTables();
    } catch (e: any) {
      Alert.alert('Could not save', errMsg(e, 'Failed to save'));
    } finally { setSaving(false); }
  };

  // Tap a table → choose the status (a single tap used to flip it blindly, easy to hit by mistake).
  const setStatus = async (table: Table, status: Table['status']) => {
    setActionFor(null);
    if (status === table.status) return;
    try {
      await api.updateTableStatus(table._id, status);
      loadTables(true);
    } catch (e) { Alert.alert('Could not change status', errMsg(e, 'Failed to update status')); }
  };

  const deleteTable = (table: Table) => {
    setActionFor(null);
    Alert.alert('Delete Table', `Delete Table ${table.number}${table.name ? ` (${table.name})` : ''}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          try { await api.deleteTable(table._id); loadTables(true); }
          catch (e) { Alert.alert('Could not delete', errMsg(e, 'Failed to delete')); }
        },
      },
    ]);
  };

  const summary = {
    available: tables.filter(t => t.status === 'available').length,
    occupied:  tables.filter(t => t.status === 'occupied').length,
    reserved:  tables.filter(t => t.status === 'reserved').length,
  };

  if (loading) return (
    <View style={styles.loader}>
      <ActivityIndicator size="large" color={Colors.primary} />
      <Text style={styles.loaderText}>Loading floor map...</Text>
    </View>
  );

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 4, marginRight: 8 }}>
          <MaterialIcons name="arrow-back" size={24} color={Colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { flex: 1 }]}>Floor Map</Text>
        <TouchableOpacity style={styles.addBtn} onPress={openAdd}>
          <MaterialIcons name="add" size={22} color={Colors.white} />
          <Text style={styles.addBtnText}>Add Table</Text>
        </TouchableOpacity>
      </View>

      {/* Summary chips */}
      <View style={styles.summaryRow}>
        {[
          { label: 'Available', value: summary.available, color: Colors.success, bg: Colors.successBg },
          { label: 'Occupied',  value: summary.occupied,  color: Colors.danger,  bg: Colors.dangerBg },
          { label: 'Reserved',  value: summary.reserved,  color: Colors.warning, bg: Colors.warningBg },
        ].map(s => (
          <View key={s.label} style={[styles.summaryChip, { backgroundColor: s.bg, borderColor: s.color + '40' }]}>
            <Text style={[styles.summaryValue, { color: s.color }]}>{s.value}</Text>
            <Text style={[styles.summaryLabel, { color: s.color }]}>{s.label}</Text>
          </View>
        ))}
      </View>

      <ScrollView contentContainerStyle={styles.grid} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => loadTables(true)} tintColor={Colors.primary} />}>
        {loadError ? (
          <View style={styles.empty}>
            <MaterialIcons name="cloud-off" size={56} color={Colors.danger} />
            <Text style={styles.emptyTitle}>Tables not loaded</Text>
            <Text style={styles.emptyText}>{loadError}</Text>
            <TouchableOpacity style={[styles.addBtn, { marginTop: Spacing.lg }]} onPress={() => loadTables()}>
              <MaterialIcons name="refresh" size={20} color={Colors.white} />
              <Text style={styles.addBtnText}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : tables.length === 0 ? (
          <View style={styles.empty}>
            <MaterialIcons name="table-restaurant" size={56} color={Colors.textMuted} />
            <Text style={styles.emptyTitle}>No Tables Yet</Text>
            <Text style={styles.emptyText}>Tap "Add Table" to set up your floor map</Text>
          </View>
        ) : (
          tables.map(table => {
            const color  = STATUS_COLORS[table.status];
            const isRound = table.shape === 'round';
            return (
              <TouchableOpacity
                key={table._id}
                style={[
                  styles.tableCard,
                  isRound && styles.tableCardRound,
                  { borderColor: color, backgroundColor: color + '12' },
                ]}
                onPress={() => setActionFor(table)}
                onLongPress={() => openEdit(table)}
                activeOpacity={0.8}
              >
                <View style={[styles.statusDot, { backgroundColor: color }]} />
                <Text style={[styles.tableNum, { color }]}>T{table.number}</Text>
                {table.name ? <Text style={styles.tableName} numberOfLines={1}>{table.name}</Text> : null}
                <View style={styles.tableCapRow}>
                  <MaterialIcons name="people" size={12} color={Colors.textMuted} />
                  <Text style={styles.tableCap}>{table.capacity}</Text>
                </View>
                <Text style={[styles.tableStatus, { color }]}>{STATUS_LABELS[table.status]}</Text>
                <TouchableOpacity style={styles.deleteBtn} onPress={() => deleteTable(table)}>
                  <MaterialIcons name="close" size={14} color={Colors.textMuted} />
                </TouchableOpacity>
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>

      <Text style={[styles.hint, { paddingBottom: (bottom || 0) + Spacing.md }]}>Tap a table to change status, edit or delete · Pull down to refresh</Text>

      {/* Table actions */}
      <Modal visible={!!actionFor} transparent animationType="fade" onRequestClose={() => setActionFor(null)}>
        <TouchableOpacity style={styles.actOverlay} activeOpacity={1} onPress={() => setActionFor(null)}>
          {actionFor ? (
            <View style={styles.actSheet}>
              <Text style={styles.actTitle}>T{actionFor.number}{actionFor.name ? ` · ${actionFor.name}` : ''}</Text>
              <Text style={styles.actSub}>{actionFor.capacity} seats · now {STATUS_LABELS[actionFor.status]}</Text>
              {(['available', 'occupied', 'reserved', 'inactive'] as Table['status'][]).map(st => (
                <TouchableOpacity key={st} style={styles.actRow} onPress={() => void setStatus(actionFor, st)}>
                  <View style={[styles.actDot, { backgroundColor: STATUS_COLORS[st] }]} />
                  <Text style={[styles.actRowTxt, st === actionFor.status && { color: STATUS_COLORS[st] }]}>{STATUS_LABELS[st]}</Text>
                  {st === actionFor.status ? <MaterialIcons name="check" size={18} color={STATUS_COLORS[st]} /> : null}
                </TouchableOpacity>
              ))}
              <TouchableOpacity style={styles.actRow} onPress={() => { const t = actionFor; setActionFor(null); openEdit(t); }}>
                <MaterialIcons name="edit" size={18} color={Colors.info} />
                <Text style={styles.actRowTxt}>Edit table</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.actRow} onPress={() => deleteTable(actionFor)}>
                <MaterialIcons name="delete-outline" size={18} color={Colors.danger} />
                <Text style={[styles.actRowTxt, { color: Colors.danger }]}>Delete table</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </TouchableOpacity>
      </Modal>

      {/* Add/Edit Modal */}
      <Modal visible={showModal} transparent animationType="slide" onRequestClose={() => setShowModal(false)}>
        <View style={styles.overlay}>
          <View style={[styles.modal, { paddingBottom: 36 + bottom }]}>
            <View style={styles.modalHandle} />
            <Text style={styles.modalTitle}>{editTable ? 'Edit Table' : 'Add Table'}</Text>

            <Text style={styles.label}>Table Number *</Text>
            <TextInput
              style={styles.input}
              value={form.number}
              onChangeText={v => setForm(p => ({ ...p, number: v }))}
              keyboardType="number-pad"
              placeholder="e.g. 1"
              placeholderTextColor={Colors.textMuted}
            />

            <Text style={styles.label}>Name (optional)</Text>
            <TextInput
              style={styles.input}
              value={form.name}
              onChangeText={v => setForm(p => ({ ...p, name: v }))}
              placeholder="e.g. Window, VIP"
              placeholderTextColor={Colors.textMuted}
            />

            <Text style={styles.label}>Capacity (seats)</Text>
            <TextInput
              style={styles.input}
              value={form.capacity}
              onChangeText={v => setForm(p => ({ ...p, capacity: v }))}
              keyboardType="number-pad"
              placeholder="4"
              placeholderTextColor={Colors.textMuted}
            />

            <Text style={styles.label}>Shape</Text>
            <View style={styles.shapeRow}>
              {(['square', 'round'] as const).map(s => (
                <TouchableOpacity
                  key={s}
                  style={[styles.shapeBtn, form.shape === s && styles.shapeBtnActive]}
                  onPress={() => setForm(p => ({ ...p, shape: s }))}
                >
                  <MaterialIcons
                    name={s === 'square' ? 'crop-square' : 'radio-button-unchecked'}
                    size={22}
                    color={form.shape === s ? Colors.white : Colors.textSecondary}
                  />
                  <Text style={[styles.shapeTxt, form.shape === s && { color: Colors.white }]}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowModal(false)}>
                <Text style={styles.cancelTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={saveTable} disabled={saving}>
                {saving ? <ActivityIndicator size="small" color={Colors.white} />
                  : <Text style={styles.saveTxt}>{editTable ? 'Update' : 'Add Table'}</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const CARD_SIZE = 100;

const styles = StyleSheet.create({
  container:  { flex: 1, backgroundColor: Colors.background },
  loader:     { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.background },
  loaderText: { color: Colors.textSecondary, marginTop: Spacing.md },

  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md,
    backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  headerTitle: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.text },
  addBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: Colors.primary, borderRadius: BorderRadius.lg,
    paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm,
    ...Shadows.primary,
  },
  addBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.sm },

  summaryRow: {
    flexDirection: 'row', gap: Spacing.md, padding: Spacing.lg,
    backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  summaryChip: {
    flex: 1, alignItems: 'center', paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.lg, borderWidth: 1,
  },
  summaryValue: { fontSize: FontSize.xxl, fontWeight: '800' },
  summaryLabel: { fontSize: FontSize.xs, fontWeight: '600', marginTop: 2 },

  grid: {
    flexDirection: 'row', flexWrap: 'wrap', padding: Spacing.md,
    gap: Spacing.md, paddingBottom: 80,
  },
  tableCard: {
    width: CARD_SIZE, height: CARD_SIZE,
    borderRadius: BorderRadius.lg, borderWidth: 2,
    alignItems: 'center', justifyContent: 'center',
    ...Shadows.sm,
  },
  tableCardRound: { borderRadius: CARD_SIZE / 2 },
  statusDot: {
    position: 'absolute', top: 6, left: 6,
    width: 8, height: 8, borderRadius: 4,
  },
  tableNum:    { fontSize: FontSize.lg, fontWeight: '900' },
  tableName:   { fontSize: FontSize.xs, color: Colors.textSecondary, maxWidth: 80, textAlign: 'center' },
  tableCapRow: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 2 },
  tableCap:    { fontSize: FontSize.xs, color: Colors.textMuted },
  tableStatus: { fontSize: 9, fontWeight: '700', marginTop: 2, textTransform: 'uppercase', letterSpacing: 0.5 },
  deleteBtn: { position: 'absolute', top: 4, right: 4, padding: 2 },

  empty:      { flex: 1, alignItems: 'center', paddingVertical: 80, width: '100%' },
  emptyTitle: { fontSize: FontSize.xl, fontWeight: '700', color: Colors.text, marginTop: Spacing.lg },
  emptyText:  { color: Colors.textSecondary, marginTop: Spacing.sm, textAlign: 'center' },

  actOverlay: { flex: 1, backgroundColor: Colors.overlay, justifyContent: 'center', padding: Spacing.xl },
  actSheet:   { backgroundColor: Colors.surface, borderRadius: BorderRadius.xl, paddingTop: Spacing.lg, overflow: 'hidden' },
  actTitle:   { fontSize: FontSize.lg, fontWeight: '800', color: Colors.text, paddingHorizontal: Spacing.lg },
  actSub:     { fontSize: FontSize.sm, color: Colors.textSecondary, paddingHorizontal: Spacing.lg, marginTop: 2, marginBottom: Spacing.sm },
  actRow:     { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14, paddingHorizontal: Spacing.lg, borderTopWidth: 1, borderTopColor: Colors.border },
  actDot:     { width: 10, height: 10, borderRadius: 5 },
  actRowTxt:  { flex: 1, fontSize: FontSize.md, fontWeight: '600', color: Colors.text },

  hint: { textAlign: 'center', color: Colors.textMuted, fontSize: FontSize.xs, padding: Spacing.md },

  overlay: { flex: 1, backgroundColor: Colors.overlay, justifyContent: 'flex-end' },
  modal: {
    backgroundColor: Colors.surface, borderTopLeftRadius: BorderRadius.xxxl, borderTopRightRadius: BorderRadius.xxxl,
    padding: Spacing.xxl, paddingBottom: 36,
  },
  modalHandle: { width: 44, height: 4, borderRadius: 2, backgroundColor: Colors.border, alignSelf: 'center', marginBottom: Spacing.lg },
  modalTitle:  { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.text, marginBottom: Spacing.xl, textAlign: 'center' },

  label: { fontSize: FontSize.sm, color: Colors.textSecondary, fontWeight: '600', marginBottom: 6, marginTop: Spacing.md },
  input: {
    backgroundColor: Colors.card, borderRadius: BorderRadius.lg, borderWidth: 1,
    borderColor: Colors.border, paddingHorizontal: Spacing.lg, paddingVertical: 12,
    fontSize: FontSize.md, color: Colors.text,
  },

  shapeRow: { flexDirection: 'row', gap: Spacing.md },
  shapeBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingVertical: 12, borderRadius: BorderRadius.lg, borderWidth: 1.5,
    borderColor: Colors.border, backgroundColor: Colors.card,
  },
  shapeBtnActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  shapeTxt: { fontSize: FontSize.md, fontWeight: '600', color: Colors.textSecondary },

  modalActions: { flexDirection: 'row', gap: Spacing.md, marginTop: Spacing.xl },
  cancelBtn: {
    flex: 1, paddingVertical: 14, borderRadius: BorderRadius.lg,
    borderWidth: 1.5, borderColor: Colors.border, alignItems: 'center',
  },
  cancelTxt: { color: Colors.textSecondary, fontWeight: '600', fontSize: FontSize.lg },
  saveBtn: {
    flex: 2, paddingVertical: 14, borderRadius: BorderRadius.lg,
    backgroundColor: Colors.primary, alignItems: 'center', ...Shadows.primary,
  },
  saveTxt: { color: Colors.white, fontWeight: '800', fontSize: FontSize.lg },
});

const TableLayoutScreenGated: React.FC = () => (
  <PremiumGate feature="Table Layout" description="Manage your floor plan, track table status and seat your customers efficiently.">
    <TableLayoutScreen />
  </PremiumGate>
);

export default TableLayoutScreenGated;
