import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, ActivityIndicator, Alert, ScrollView,
} from 'react-native';
import Modal from '../components/KeyboardSafeModal';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { Colors, Spacing, FontSize, BorderRadius, Shadows } from '../utils/constants';
import * as api from '../services/api';
import { Reservation, Table } from '../types';
import { PremiumGate } from '../components/PremiumGate';

const STATUS_COLORS: Record<Reservation['status'], { text: string; bg: string }> = {
  pending:   { text: Colors.warning ?? Colors.textMuted, bg: Colors.elevated },
  confirmed: { text: Colors.info,    bg: Colors.infoBg },
  arrived:   { text: Colors.info,    bg: Colors.infoBg },
  seated:    { text: Colors.success, bg: Colors.successBg },
  completed: { text: Colors.textMuted, bg: Colors.elevated },
  cancelled: { text: Colors.danger,  bg: Colors.dangerBg },
  no_show:   { text: Colors.textMuted, bg: Colors.elevated },
};

const STATUS_LABEL: Record<Reservation['status'], string> = {
  pending: 'Pending', confirmed: 'Confirmed', arrived: 'Arrived', seated: 'Seated',
  completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show',
};

// Same rules as the server (reservationRoutes VALID_TRANSITIONS) — only valid next steps are offered.
const NEXT_STATUS: Record<Reservation['status'], Reservation['status'][]> = {
  pending:   ['confirmed', 'cancelled'],
  confirmed: ['arrived', 'cancelled', 'no_show'],
  arrived:   ['seated', 'cancelled'],
  seated:    ['completed'],
  completed: [], cancelled: [], no_show: [],
};
const TERMINAL = new Set<Reservation['status']>(['completed', 'cancelled', 'no_show']);

// Local (hotel) dates — toISOString() is UTC and shifts the day before 5:30 am IST.
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayStr = () => ymd(new Date());
const parseYmd = (s: string) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const shiftDay = (s: string, days: number) => { const d = parseYmd(s); d.setDate(d.getDate() + days); return ymd(d); };

const fmtDate = (s: string) =>
  parseYmd(s).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });

/**
 * The server only accepts "h:mm AM/PM" (e.g. "7:30 PM"). Accepts what people type —
 * "19:00", "7pm", "7.30 pm", "730pm" — and returns the server format, or null if it is not a time.
 */
function normalizeTime(raw: string): string | null {
  const s = raw.trim().toUpperCase().replace(/\./g, ':').replace(/\s+/g, ' ');
  const m = s.match(/^(\d{1,2})(?::?(\d{2}))?\s*(AM|PM|A|P)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] !== undefined ? Number(m[2]) : 0;
  const ap = m[3] ? (m[3].startsWith('A') ? 'AM' : 'PM') : null;
  if (min > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
  } else {
    if (h > 23) return null;
    // 24-hour input
    const pm = h >= 12;
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${String(min).padStart(2, '0')} ${pm ? 'PM' : 'AM'}`;
  }
  return `${h}:${String(min).padStart(2, '0')} ${ap}`;
}

const errMsg = (e: unknown, fallback: string) => {
  const err = e as { code?: string; message?: string };
  if (err?.code === 'FEATURE_DISABLED') return 'Reservations are not enabled on your plan. Contact support.';
  return err?.message || fallback;
};

const ReservationScreen: React.FC = () => {
  const { bottom } = useSafeAreaInsets();
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading]           = useState(true);
  const [date, setDate]                 = useState(todayStr());
  const [showModal, setShowModal]       = useState(false);
  const [saving, setSaving]             = useState(false);
  const [editingId, setEditingId]       = useState<string | null>(null);
  const [statusFor, setStatusFor]       = useState<Reservation | null>(null);
  const [tables, setTables]             = useState<Table[]>([]);
  // Time selector (Hour · Minute · AM/PM) — no typing needed.
  const [timeOpen, setTimeOpen] = useState(false);
  const [tH, setTH] = useState(7);
  const [tM, setTM] = useState(30);
  const [tAP, setTAP] = useState<'AM' | 'PM'>('PM');
  const openTime = () => {
    const m = (normalizeTime(form.time) ?? '7:30 PM').match(/^(\d{1,2}):(\d{2}) (AM|PM)$/);
    if (m) { setTH(Number(m[1])); setTM(Number(m[2])); setTAP(m[3] as 'AM' | 'PM'); }
    setTimeOpen(true);
  };
  const applyTime = () => {
    setForm(p => ({ ...p, time: `${tH}:${String(tM).padStart(2, '0')} ${tAP}` }));
    setTimeOpen(false);
  };

  const emptyForm = { customerName: '', phone: '', partySize: '2', date: todayStr(), time: '7:30 PM', tableId: '', tableNumber: '', notes: '' };
  const [form, setForm] = useState(emptyForm);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const data = await api.getReservations(date);
      setReservations(data);
    } catch (e) { Alert.alert('Error', errMsg(e, 'Failed to load reservations')); }
    finally { setLoading(false); }
  }, [date]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  // Tables for the picker — linking the real table lets the server block double-booking.
  useFocusEffect(useCallback(() => {
    api.getTables()
      .then(ts => setTables((Array.isArray(ts) ? ts : []).filter(t => t.status !== 'inactive').sort((a, b) => a.number - b.number)))
      .catch(() => setTables([]));   // tables feature off → free-text table number only
  }, []));

  const openAdd = () => {
    setEditingId(null);
    setForm({ ...emptyForm, date: date < todayStr() ? todayStr() : date });
    setShowModal(true);
  };

  const openEdit = (r: Reservation) => {
    if (TERMINAL.has(r.status)) {
      Alert.alert(STATUS_LABEL[r.status], `This reservation is ${STATUS_LABEL[r.status].toLowerCase()} and cannot be edited.`);
      return;
    }
    setEditingId(r._id);
    setForm({
      customerName: r.customerName,
      phone:        r.phone,
      partySize:    String(r.partySize),
      // Server sends a full ISO timestamp; it only accepts YYYY-MM-DD back (edit used to fail with "Invalid date").
      date:         String(r.date).slice(0, 10),
      time:         normalizeTime(r.time) ?? r.time,
      tableId:      r.tableId ? String(r.tableId) : '',
      tableNumber:  r.tableNumber ? String(r.tableNumber) : '',
      notes:        r.notes || '',
    });
    setShowModal(true);
  };

  const save = async () => {
    const fail = (m: string) => Alert.alert('Check the booking', m);
    if (!form.customerName.trim()) return fail('Enter the customer name.');
    const digits = form.phone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) return fail('Enter a valid phone number (10 digits).');
    const party = Number(form.partySize.trim());
    if (!Number.isInteger(party) || party < 1 || party > 200) return fail('Party size must be a whole number from 1 to 200.');
    const time = normalizeTime(form.time);
    if (!time) return fail('Enter the time like 7:30 PM (or 19:30).');
    if (!editingId && form.date < todayStr()) return fail('Booking date cannot be in the past.');
    const tblNum = form.tableNumber.trim();
    if (tblNum && !/^\d+$/.test(tblNum)) return fail('Table number must be a number.');
    const chosen = tables.find(t => String(t._id) === form.tableId)
      ?? (tblNum ? tables.find(t => String(t.number) === tblNum) : undefined);
    if (tblNum && tables.length > 0 && !chosen) return fail(`Table ${tblNum} is not in your Table Layout.`);
    if (chosen && chosen.capacity && party > chosen.capacity) {
      const ok = await new Promise<boolean>(res => Alert.alert(
        'Party bigger than table',
        `${chosen.name || `Table ${chosen.number}`} seats ${chosen.capacity}, but the party is ${party}. Book anyway?`,
        [{ text: 'Change', style: 'cancel', onPress: () => res(false) }, { text: 'Book anyway', onPress: () => res(true) }],
        { cancelable: true, onDismiss: () => res(false) },
      ));
      if (!ok) return;
    }

    setSaving(true);
    const payload: Partial<Reservation> = {
      customerName: form.customerName.trim(),
      phone:        form.phone.trim(),
      partySize:    party,
      date:         form.date,
      time,
      tableId:      chosen ? String(chosen._id) : (editingId ? '' : undefined),
      tableNumber:  chosen ? chosen.number : (tblNum ? Number(tblNum) : undefined),
      notes:        form.notes.trim(),
    };
    try {
      if (editingId) {
        await api.updateReservation(editingId, payload);
      } else {
        await api.createReservation(payload);
      }
      setShowModal(false);
      setEditingId(null);
      if (form.date !== date) setDate(form.date); else load();   // show the day it was booked on
    } catch (e) {
      Alert.alert('Could not save', errMsg(e, 'Failed to save'));
    } finally { setSaving(false); }
  };

  const setStatus = async (r: Reservation, s: Reservation['status']) => {
    setStatusFor(null);
    try { await api.updateReservationStatus(r._id, s); load(); }
    catch (e) { Alert.alert('Error', errMsg(e, 'Failed to update')); }
  };

  const del = (r: Reservation) => {
    Alert.alert('Delete?', `Remove reservation for ${r.customerName}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          try { await api.deleteReservation(r._id); load(); }
          catch (e) { Alert.alert('Error', errMsg(e, 'Delete failed')); }
        },
      },
    ]);
  };

  const renderItem = ({ item }: { item: Reservation }) => {
    const sc = STATUS_COLORS[item.status] ?? STATUS_COLORS.pending;
    const done = TERMINAL.has(item.status);
    return (
      <TouchableOpacity style={[styles.card, done && { opacity: 0.7 }]} onPress={() => openEdit(item)} activeOpacity={0.85}>
        <View style={styles.cardLeft}>
          <TouchableOpacity onPress={() => (done ? null : setStatusFor(item))} disabled={done}
            style={[styles.statusPill, { backgroundColor: sc.bg }]}>
            <Text style={[styles.statusTxt, { color: sc.text }]}>{STATUS_LABEL[item.status] ?? item.status}</Text>
            {!done ? <MaterialIcons name="arrow-drop-down" size={16} color={sc.text} /> : null}
          </TouchableOpacity>
          <Text style={styles.name}>{item.customerName}</Text>
          <Text style={styles.meta}>
            {normalizeTime(item.time) ?? item.time}  ·  {item.partySize} pax
            {item.tableNumber ? `  ·  Table ${item.tableNumber}` : ''}
          </Text>
          <Text style={styles.phone}>{item.phone}</Text>
          {item.notes ? <Text style={styles.notes} numberOfLines={1}>{item.notes}</Text> : null}
        </View>
        <View style={styles.cardActions}>
          {!done ? (
            <TouchableOpacity style={styles.editBtn} onPress={() => openEdit(item)}>
              <MaterialIcons name="edit" size={18} color={Colors.info} />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={styles.delBtn} onPress={() => del(item)}>
            <MaterialIcons name="delete-outline" size={20} color={Colors.danger} />
          </TouchableOpacity>
        </View>
      </TouchableOpacity>
    );
  };

  const closeForm = () => { setShowModal(false); setEditingId(null); };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Reservations</Text>
        <TouchableOpacity style={styles.addBtn} onPress={openAdd}>
          <MaterialIcons name="add" size={22} color={Colors.white} />
        </TouchableOpacity>
      </View>

      {/* Date picker row */}
      <View style={styles.datePicker}>
        <TouchableOpacity style={styles.dateArrow} onPress={() => setDate(d => shiftDay(d, -1))}>
          <MaterialIcons name="chevron-left" size={26} color={Colors.text} />
        </TouchableOpacity>
        <Text style={styles.dateText}>{fmtDate(date)}</Text>
        <TouchableOpacity style={styles.dateArrow} onPress={() => setDate(d => shiftDay(d, 1))}>
          <MaterialIcons name="chevron-right" size={26} color={Colors.text} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.todayBtn} onPress={() => setDate(todayStr())}>
          <Text style={styles.todayTxt}>Today</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color={Colors.primary} />
        </View>
      ) : (
        <FlatList
          data={reservations}
          renderItem={renderItem}
          keyExtractor={r => r._id}
          contentContainerStyle={[styles.list, { paddingBottom: 100 + bottom }]}
          ListEmptyComponent={
            <View style={styles.empty}>
              <MaterialIcons name="event-available" size={56} color={Colors.textMuted} />
              <Text style={styles.emptyTitle}>No Reservations</Text>
              <Text style={styles.emptyText}>Tap + to add a booking for this date</Text>
            </View>
          }
        />
      )}

      {/* Status picker — Android alerts show only 3 buttons, so the old 8-option alert hid most statuses */}
      <Modal visible={!!statusFor} transparent animationType="fade" onRequestClose={() => setStatusFor(null)}>
        <TouchableOpacity style={styles.pickOverlay} activeOpacity={1} onPress={() => setStatusFor(null)}>
          {statusFor ? (
            <View style={styles.pickSheet}>
              <Text style={styles.pickTitle}>{statusFor.customerName} · {normalizeTime(statusFor.time) ?? statusFor.time}</Text>
              <Text style={styles.pickSub}>Now: {STATUS_LABEL[statusFor.status]} — change to</Text>
              {NEXT_STATUS[statusFor.status].map(s => (
                <TouchableOpacity key={s} style={styles.pickRow} onPress={() => void setStatus(statusFor, s)}>
                  <View style={[styles.pickDot, { backgroundColor: STATUS_COLORS[s].text }]} />
                  <Text style={[styles.pickRowTxt, (s === 'cancelled' || s === 'no_show') && { color: Colors.danger }]}>{STATUS_LABEL[s]}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity style={[styles.pickRow, { justifyContent: 'center' }]} onPress={() => setStatusFor(null)}>
                <Text style={[styles.pickRowTxt, { color: Colors.textSecondary }]}>Close</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </TouchableOpacity>
      </Modal>

      {/* Time selector */}
      <Modal visible={timeOpen} transparent animationType="fade" onRequestClose={() => setTimeOpen(false)}>
        <TouchableOpacity style={styles.pickOverlay} activeOpacity={1} onPress={() => setTimeOpen(false)}>
          <TouchableOpacity activeOpacity={1} style={[styles.pickSheet, { paddingHorizontal: Spacing.lg }]}>
            <Text style={[styles.pickTitle, { paddingHorizontal: 0 }]}>Select time</Text>
            <Text style={styles.timePreview}>{tH}:{String(tM).padStart(2, '0')} {tAP}</Text>

            <Text style={styles.timeGroupLbl}>Hour</Text>
            <View style={styles.timeGrid}>
              {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(h => (
                <TouchableOpacity key={h} style={[styles.timeCell, tH === h && styles.timeCellOn]} onPress={() => setTH(h)}>
                  <Text style={[styles.timeCellTxt, tH === h && styles.timeCellTxtOn]}>{h}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.timeGroupLbl}>Minute</Text>
            <View style={styles.timeGrid}>
              {[0, 15, 30, 45].map(m => (
                <TouchableOpacity key={m} style={[styles.timeCell, styles.timeCellWide, tM === m && styles.timeCellOn]} onPress={() => setTM(m)}>
                  <Text style={[styles.timeCellTxt, tM === m && styles.timeCellTxtOn]}>:{String(m).padStart(2, '0')}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={[styles.timeGrid, { marginTop: Spacing.md }]}>
              {(['AM', 'PM'] as const).map(a => (
                <TouchableOpacity key={a} style={[styles.timeCell, styles.timeCellHalf, tAP === a && styles.timeCellOn]} onPress={() => setTAP(a)}>
                  <Text style={[styles.timeCellTxt, tAP === a && styles.timeCellTxtOn]}>{a}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={[styles.mActions, { marginTop: Spacing.lg }]}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setTimeOpen(false)}>
                <Text style={styles.cancelTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={applyTime}>
                <Text style={styles.saveTxt}>Set time</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* Add / Edit Modal */}
      <Modal visible={showModal} transparent animationType="slide" onRequestClose={closeForm}>
        <View style={styles.overlay}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end' }} keyboardShouldPersistTaps="handled">
            <View style={[styles.modal, { paddingBottom: 40 + bottom }]}>
              <View style={styles.handle} />
              <Text style={styles.modalTitle}>{editingId ? 'Edit Reservation' : 'New Reservation'}</Text>

              {[
                { label: 'Customer Name *', key: 'customerName', placeholder: 'Ramesh Kumar' },
                { label: 'Phone *', key: 'phone', placeholder: '98765 43210', kb: 'phone-pad' },
                { label: 'Party Size', key: 'partySize', placeholder: '2', kb: 'number-pad' },
              ].map(f => (
                <View key={f.key}>
                  <Text style={styles.label}>{f.label}</Text>
                  <TextInput
                    style={styles.input}
                    value={(form as any)[f.key]}
                    onChangeText={v => setForm(p => ({ ...p, [f.key]: v }))}
                    placeholder={f.placeholder}
                    placeholderTextColor={Colors.textMuted}
                    keyboardType={(f.kb as any) || 'default'}
                  />
                </View>
              ))}

              <Text style={styles.label}>Time *</Text>
              <TouchableOpacity style={[styles.input, styles.timeField]} onPress={openTime} activeOpacity={0.7}>
                <MaterialIcons name="schedule" size={20} color={Colors.primary} />
                <Text style={styles.timeFieldTxt}>{normalizeTime(form.time) ?? 'Select time'}</Text>
                <MaterialIcons name="arrow-drop-down" size={22} color={Colors.textSecondary} />
              </TouchableOpacity>

              {/* Table — pick from Table Layout (lets the server stop double-booking) */}
              <Text style={styles.label}>Table (optional)</Text>
              {tables.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}
                  contentContainerStyle={{ gap: 8, alignItems: 'center' }} keyboardShouldPersistTaps="handled">
                  <TouchableOpacity
                    style={[styles.tblChip, !form.tableId && !form.tableNumber && styles.tblChipOn]}
                    onPress={() => setForm(p => ({ ...p, tableId: '', tableNumber: '' }))}>
                    <Text style={[styles.tblChipTxt, !form.tableId && !form.tableNumber && styles.tblChipTxtOn]}>No table</Text>
                  </TouchableOpacity>
                  {tables.map(t => {
                    const on = form.tableId === String(t._id) || (!form.tableId && form.tableNumber === String(t.number));
                    return (
                      <TouchableOpacity key={t._id} style={[styles.tblChip, on && styles.tblChipOn]}
                        onPress={() => setForm(p => ({ ...p, tableId: String(t._id), tableNumber: String(t.number) }))}>
                        <Text style={[styles.tblChipTxt, on && styles.tblChipTxtOn]}>
                          {t.name && t.name !== String(t.number) ? t.name : `T${t.number}`}{t.capacity ? ` · ${t.capacity}` : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              ) : (
                <TextInput
                  style={styles.input}
                  value={form.tableNumber}
                  onChangeText={v => setForm(p => ({ ...p, tableNumber: v, tableId: '' }))}
                  placeholder="e.g. 5"
                  placeholderTextColor={Colors.textMuted}
                  keyboardType="number-pad"
                />
              )}

              <Text style={styles.label}>Notes</Text>
              <TextInput
                style={styles.input}
                value={form.notes}
                onChangeText={v => setForm(p => ({ ...p, notes: v }))}
                placeholder="Anniversary, window seat..."
                placeholderTextColor={Colors.textMuted}
              />

              {/* Date picker — arrow navigation */}
              <Text style={styles.label}>Date</Text>
              <View style={styles.miniDateRow}>
                <TouchableOpacity
                  style={styles.miniArrow}
                  onPress={() => setForm(p => {
                    const prev = shiftDay(p.date, -1);
                    return (!editingId && prev < todayStr()) ? p : { ...p, date: prev };
                  })}
                >
                  <MaterialIcons name="chevron-left" size={22} color={Colors.text} />
                </TouchableOpacity>
                <Text style={styles.miniDateText}>{fmtDate(form.date)}</Text>
                <TouchableOpacity
                  style={styles.miniArrow}
                  onPress={() => setForm(p => ({ ...p, date: shiftDay(p.date, 1) }))}
                >
                  <MaterialIcons name="chevron-right" size={22} color={Colors.text} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.miniTodayBtn}
                  onPress={() => setForm(p => ({ ...p, date: todayStr() }))}
                >
                  <Text style={styles.miniTodayTxt}>Today</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.mActions}>
                <TouchableOpacity style={styles.cancelBtn} onPress={closeForm}>
                  <Text style={styles.cancelTxt}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.saveBtn} onPress={() => void save()} disabled={saving}>
                  {saving ? <ActivityIndicator size="small" color={Colors.white} />
                    : <Text style={styles.saveTxt}>{editingId ? 'Save' : 'Book'}</Text>}
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container:   { flex: 1, backgroundColor: Colors.background },
  loader:      { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md,
    backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  headerTitle: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.text },
  addBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center', ...Shadows.primary,
  },

  datePicker: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: Spacing.md, backgroundColor: Colors.surface,
    borderBottomWidth: 1, borderBottomColor: Colors.border, gap: Spacing.sm,
  },
  dateArrow: { padding: Spacing.sm },
  dateText:  { fontSize: FontSize.lg, fontWeight: '700', color: Colors.text, minWidth: 140, textAlign: 'center' },
  todayBtn: {
    paddingHorizontal: Spacing.md, paddingVertical: 6,
    backgroundColor: Colors.primaryBg, borderRadius: BorderRadius.round,
    borderWidth: 1, borderColor: Colors.primary + '40',
  },
  todayTxt: { color: Colors.primary, fontSize: FontSize.sm, fontWeight: '700' },

  list: { padding: Spacing.lg, paddingBottom: 100 },
  card: {
    flexDirection: 'row', alignItems: 'flex-start',
    backgroundColor: Colors.surface, borderRadius: BorderRadius.xl,
    padding: Spacing.lg, marginBottom: Spacing.md,
    borderWidth: 1, borderColor: Colors.border, ...Shadows.sm,
  },
  cardLeft:    { flex: 1 },
  statusPill:  { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', paddingLeft: Spacing.md, paddingRight: Spacing.sm, paddingVertical: 3, borderRadius: BorderRadius.round, marginBottom: 6 },
  statusTxt:   { fontSize: FontSize.xs, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  name:        { fontSize: FontSize.lg, fontWeight: '700', color: Colors.text },
  meta:        { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: 2 },
  phone:       { fontSize: FontSize.sm, color: Colors.info, marginTop: 2 },
  notes:       { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 4 },
  cardActions: { alignItems: 'center', gap: 4 },
  editBtn:     { padding: Spacing.sm },
  delBtn:      { padding: Spacing.sm },

  empty:      { alignItems: 'center', paddingVertical: 80 },
  emptyTitle: { fontSize: FontSize.xl, fontWeight: '700', color: Colors.text, marginTop: Spacing.lg },
  emptyText:  { color: Colors.textSecondary, marginTop: Spacing.sm },

  overlay: { flex: 1, backgroundColor: Colors.overlay },
  modal: {
    backgroundColor: Colors.surface, borderTopLeftRadius: BorderRadius.xxxl,
    borderTopRightRadius: BorderRadius.xxxl, padding: Spacing.xxl, paddingBottom: 40,
    marginTop: 60,
  },
  handle:      { width: 44, height: 4, borderRadius: 2, backgroundColor: Colors.border, alignSelf: 'center', marginBottom: Spacing.lg },
  modalTitle:  { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.text, textAlign: 'center', marginBottom: Spacing.lg },
  label: { fontSize: FontSize.sm, color: Colors.textSecondary, fontWeight: '600', marginBottom: 6, marginTop: Spacing.md },
  input: {
    backgroundColor: Colors.card, borderRadius: BorderRadius.lg, borderWidth: 1,
    borderColor: Colors.border, paddingHorizontal: Spacing.lg, paddingVertical: 12,
    fontSize: FontSize.md, color: Colors.text,
  },
  miniDateRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: Colors.card, borderRadius: BorderRadius.lg,
    borderWidth: 1, borderColor: Colors.border, paddingVertical: 4, paddingHorizontal: Spacing.sm,
  },
  miniArrow: { padding: 4 },
  miniDateText: { flex: 1, fontSize: FontSize.md, color: Colors.text, fontWeight: '600', textAlign: 'center' },
  miniTodayBtn: {
    backgroundColor: Colors.primaryBg, borderRadius: BorderRadius.round,
    paddingHorizontal: Spacing.sm, paddingVertical: 4,
    borderWidth: 1, borderColor: Colors.primary + '40',
  },
  miniTodayTxt: { color: Colors.primary, fontSize: FontSize.xs, fontWeight: '700' },

  tblChip:      { paddingHorizontal: 14, paddingVertical: 8, borderRadius: BorderRadius.round, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.card },
  tblChipOn:    { borderColor: Colors.primary, backgroundColor: Colors.primaryBg },
  tblChipTxt:   { fontSize: FontSize.sm, color: Colors.textSecondary, fontWeight: '600' },
  tblChipTxtOn: { color: Colors.primary },

  timeField:     { flexDirection: 'row', alignItems: 'center', gap: 10 },
  timeFieldTxt:  { flex: 1, fontSize: FontSize.md, color: Colors.text, fontWeight: '600' },
  timePreview:   { fontSize: 32, fontWeight: '800', color: Colors.primary, textAlign: 'center', marginVertical: Spacing.sm },
  timeGroupLbl:  { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: Spacing.sm, marginBottom: 6 },
  timeGrid:      { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  timeCell:      { width: '14%', minWidth: 42, paddingVertical: 10, borderRadius: BorderRadius.md, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.card, alignItems: 'center' },
  timeCellWide:  { width: '22%' },
  timeCellHalf:  { width: '47%' },
  timeCellOn:    { borderColor: Colors.primary, backgroundColor: Colors.primary },
  timeCellTxt:   { fontSize: FontSize.md, fontWeight: '700', color: Colors.text },
  timeCellTxtOn: { color: Colors.white },

  pickOverlay: { flex: 1, backgroundColor: Colors.overlay, justifyContent: 'center', padding: Spacing.xl },
  pickSheet:   { backgroundColor: Colors.surface, borderRadius: BorderRadius.xl, paddingVertical: Spacing.md },
  pickTitle:   { fontSize: FontSize.lg, fontWeight: '700', color: Colors.text, paddingHorizontal: Spacing.lg },
  pickSub:     { fontSize: FontSize.sm, color: Colors.textSecondary, paddingHorizontal: Spacing.lg, marginTop: 2, marginBottom: Spacing.sm },
  pickRow:     { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14, paddingHorizontal: Spacing.lg, borderTopWidth: 1, borderTopColor: Colors.border },
  pickDot:     { width: 10, height: 10, borderRadius: 5 },
  pickRowTxt:  { fontSize: FontSize.md, fontWeight: '600', color: Colors.text },

  mActions: { flexDirection: 'row', gap: Spacing.md, marginTop: Spacing.xl },
  cancelBtn: {
    flex: 1, paddingVertical: 14, borderRadius: BorderRadius.lg,
    borderWidth: 1.5, borderColor: Colors.border, alignItems: 'center',
  },
  cancelTxt: { color: Colors.textSecondary, fontWeight: '600', fontSize: FontSize.lg },
  saveBtn:   {
    flex: 2, paddingVertical: 14, borderRadius: BorderRadius.lg,
    backgroundColor: Colors.primary, alignItems: 'center', ...Shadows.primary,
  },
  saveTxt: { color: Colors.white, fontWeight: '800', fontSize: FontSize.lg },
});

const ReservationScreenGated: React.FC = () => (
  <PremiumGate feature="Reservations" description="Accept table bookings in advance and manage your reservation calendar.">
    <ReservationScreen />
  </PremiumGate>
);

export default ReservationScreenGated;
