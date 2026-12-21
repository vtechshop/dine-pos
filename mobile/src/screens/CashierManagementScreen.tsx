import React, { useState, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, FlatList,
  ActivityIndicator, StatusBar, TextInput, Alert,
  KeyboardAvoidingView, Platform, ScrollView,
} from 'react-native';
import Modal from '../components/KeyboardSafeModal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types';
import {
  getCashiers, addCashier, updateCashier, deleteCashier,
  toggleCashier, resetCashierPin, CashierProfile,
} from '../services/api';
import { Colors, FontSize, Spacing, BorderRadius, Shadows } from '../utils/constants';

type Props = NativeStackScreenProps<RootStackParamList, 'CashierManagement'>;
type ModalMode = 'add' | 'edit' | 'pin' | null;

// Same rules as the server's PIN policy — checked here so the cashier sees the reason before saving.
function pinProblem(pin: string): string | null {
  if (!/^\d{4,6}$/.test(pin)) return 'PIN must be 4–6 digits.';
  if (/^(\d)\1+$/.test(pin)) return 'PIN is too simple — avoid repeated digits like 1111.';
  const asc  = [...pin].every((c, i) => i === 0 || +c === +pin[i - 1] + 1);
  const desc = [...pin].every((c, i) => i === 0 || +c === +pin[i - 1] - 1);
  if (asc || desc) return 'PIN is too simple — avoid sequences like 1234 or 4321.';
  return null;
}

/** Optional mobile → 10 digits, '' when empty, null when invalid. */
function cleanMobile(raw: string): string | null {
  const d = raw.replace(/\D/g, '');
  if (!d) return '';
  if (/^[6-9]\d{9}$/.test(d)) return d;
  if (/^0[6-9]\d{9}$/.test(d)) return d.slice(1);
  if (/^91[6-9]\d{9}$/.test(d)) return d.slice(2);
  return null;
}

const CashierManagementScreen: React.FC<Props> = ({ navigation }) => {
  const { bottom } = useSafeAreaInsets();
  const [cashiers, setCashiers] = useState<CashierProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [selected, setSelected] = useState<CashierProfile | null>(null);

  const [name, setName] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [mobile, setMobile] = useState('');
  const [pin, setPin] = useState('');
  const [formError, setFormError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const data = await getCashiers();
      setCashiers(data);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const openAdd = () => {
    setSelected(null);
    setName(''); setEmployeeCode(''); setMobile(''); setPin(''); setFormError('');
    setModalMode('add');
  };

  const openEdit = (c: CashierProfile) => {
    setSelected(c);
    setName(c.name); setEmployeeCode(c.employeeCode); setMobile(c.mobile); setPin(''); setFormError('');
    setModalMode('edit');
  };

  const openPin = (c: CashierProfile) => {
    setSelected(c);
    setPin(''); setFormError('');
    setModalMode('pin');
  };

  const closeModal = () => { setModalMode(null); setSelected(null); };

  const handleSave = async () => {
    const code = employeeCode.trim().toUpperCase();
    if (!name.trim())         { setFormError('Name is required'); return; }
    if (!code)                { setFormError('Employee code is required'); return; }
    if (!/^[A-Z0-9_-]{1,20}$/.test(code)) { setFormError('Employee code: letters and numbers only (e.g. C001).'); return; }
    // The server answers "Server error" for a duplicate code on edit — catch it here with a clear message.
    if (cashiers.some(c => c.employeeCode.toUpperCase() === code && c._id !== selected?._id)) {
      setFormError(`Employee code ${code} is already used by another cashier.`); return;
    }
    const mob = cleanMobile(mobile);
    if (mob === null) { setFormError('Mobile must be a valid 10-digit number, or leave it empty.'); return; }
    if (modalMode === 'add') {
      const p = pinProblem(pin);
      if (p) { setFormError(p); return; }
    }
    setFormError('');
    setSaving(true);
    try {
      if (modalMode === 'add') {
        const c = await addCashier({ name: name.trim(), employeeCode: code, pin, mobile: mob });
        setCashiers(prev => [c, ...prev]);
      } else if (modalMode === 'edit' && selected) {
        const c = await updateCashier(selected._id, { name: name.trim(), employeeCode: code, mobile: mob });
        setCashiers(prev => prev.map(x => x._id === c._id ? c : x));
      }
      closeModal();
    } catch (e: any) {
      setFormError(e.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPin = async () => {
    const p = pinProblem(pin);
    if (p) { setFormError(p); return; }
    setFormError('');
    setSaving(true);
    try {
      if (selected) await resetCashierPin(selected._id, pin);
      closeModal();
      Alert.alert('PIN updated', `${selected?.name ?? 'Cashier'} must use the new PIN from the next login.`);
    } catch (e: any) {
      setFormError(e.message || 'Failed to update PIN');
    } finally {
      setSaving(false);
    }
  };

  const doToggle = async (c: CashierProfile) => {
    try {
      const { isActive } = await toggleCashier(c._id);
      setCashiers(prev => prev.map(x => x._id === c._id ? { ...x, isActive } : x));
    } catch (e: any) {
      Alert.alert('Could not change', e?.message || 'Failed to update the cashier. Try again.');
    }
  };

  // Turning a cashier off blocks their login — confirm first (one tap on the switch used to do it).
  const handleToggle = (c: CashierProfile) => {
    if (!c.isActive) { void doToggle(c); return; }
    Alert.alert('Turn off cashier?', `${c.name} (${c.employeeCode}) will not be able to log in until you turn them on again.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Turn off', style: 'destructive', onPress: () => void doToggle(c) },
    ]);
  };

  const handleDelete = (c: CashierProfile) => {
    Alert.alert('Delete Cashier', `Remove ${c.name} (${c.employeeCode})? This cannot be undone.\n\nTip: turn the cashier off instead to keep the account.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          try {
            await deleteCashier(c._id);
            setCashiers(prev => prev.filter(x => x._id !== c._id));
          } catch (e: any) {
            Alert.alert('Could not delete', e?.message || 'Failed to delete the cashier. Try again.');
          }
        },
      },
    ]);
  };

  const renderCashier = ({ item }: { item: CashierProfile }) => (
    <View style={[styles.card, !item.isActive && styles.cardInactive]}>
      <View style={styles.cardLeft}>
        <View style={[styles.avatar, !item.isActive && styles.avatarInactive]}>
          <MaterialIcons name="point-of-sale" size={24} color={item.isActive ? Colors.info : Colors.textMuted} />
        </View>
        <View style={{ flex: 1 }}>
          <View style={styles.nameRow}>
            <Text style={styles.cashierName}>{item.name}</Text>
            {!item.isActive && (
              <View style={styles.inactiveBadge}>
                <Text style={styles.inactiveBadgeText}>INACTIVE</Text>
              </View>
            )}
          </View>
          <Text style={styles.empCode}>{item.employeeCode}</Text>
          {item.mobile ? <Text style={styles.mobile}>{item.mobile}</Text> : null}
        </View>
      </View>
      <View style={styles.cardActions}>
        <TouchableOpacity style={styles.actionBtn} onPress={() => openEdit(item)}>
          <MaterialIcons name="edit" size={18} color={Colors.info} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionBtn} onPress={() => openPin(item)}>
          <MaterialIcons name="lock-reset" size={18} color={Colors.warning} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionBtn} onPress={() => handleToggle(item)}>
          <MaterialIcons
            name={item.isActive ? 'toggle-on' : 'toggle-off'}
            size={24}
            color={item.isActive ? Colors.success : Colors.textMuted}
          />
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionBtn} onPress={() => handleDelete(item)}>
          <MaterialIcons name="delete-outline" size={18} color={Colors.danger} />
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={Colors.background} />

      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <MaterialIcons name="arrow-back" size={24} color={Colors.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Manage Cashiers</Text>
        <TouchableOpacity style={styles.addBtn} onPress={openAdd}>
          <MaterialIcons name="add" size={22} color={Colors.white} />
          <Text style={styles.addBtnText}>Add</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={Colors.info} />
        </View>
      ) : loadError ? (
        <View style={styles.center}>
          <MaterialIcons name="cloud-off" size={48} color={Colors.textMuted} />
          <Text style={[styles.emptyTitle, { marginTop: 12 }]}>Could not load cashiers</Text>
          <Text style={styles.emptySub}>Check your connection and try again</Text>
          <TouchableOpacity style={[styles.addBtn, { marginTop: 16 }]} onPress={load}>
            <MaterialIcons name="refresh" size={18} color={Colors.white} />
            <Text style={styles.addBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : cashiers.length === 0 ? (
        <View style={styles.center}>
          <View style={{ width: 80, height: 80, borderRadius: 22, backgroundColor: Colors.primaryBg, alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}>
            <MaterialIcons name="point-of-sale" size={44} color={Colors.primary} />
          </View>
          <Text style={styles.emptyTitle}>No cashiers yet</Text>
          <Text style={styles.emptySub}>Tap Add to create the first cashier account</Text>
          <TouchableOpacity style={[styles.addBtn, { marginTop: Spacing.xl }]} onPress={openAdd}>
            <MaterialIcons name="add" size={20} color={Colors.white} />
            <Text style={styles.addBtnText}>Add Cashier</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={cashiers}
          keyExtractor={c => c._id}
          renderItem={renderCashier}
          contentContainerStyle={{ padding: Spacing.md, paddingBottom: Spacing.md + bottom }}
          showsVerticalScrollIndicator={false}
        />
      )}

      <Modal visible={modalMode === 'add' || modalMode === 'edit'} transparent animationType="slide" onRequestClose={closeModal}>
        <KeyboardAvoidingView style={styles.modalRoot} behavior="padding">
          <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={saving ? undefined : closeModal} />
          <View style={[styles.sheet, { paddingBottom: 40 + bottom }]}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>{modalMode === 'add' ? 'Add Cashier' : 'Edit Cashier'}</Text>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.inputWrap}>
                <MaterialIcons name="person-outline" size={18} color={Colors.textMuted} />
                <TextInput style={styles.input} placeholder="Full Name *" placeholderTextColor={Colors.textMuted}
                  value={name} onChangeText={setName} />
              </View>
              <View style={styles.inputWrap}>
                <MaterialIcons name="badge" size={18} color={Colors.textMuted} />
                <TextInput style={styles.input} placeholder="Employee Code (e.g. C001) *"
                  placeholderTextColor={Colors.textMuted} value={employeeCode}
                  onChangeText={v => setEmployeeCode(v.toUpperCase())} autoCapitalize="characters" />
              </View>
              <View style={styles.inputWrap}>
                <MaterialIcons name="phone" size={18} color={Colors.textMuted} />
                <TextInput style={styles.input} placeholder="Mobile (optional)" placeholderTextColor={Colors.textMuted}
                  value={mobile} onChangeText={setMobile} keyboardType="phone-pad" />
              </View>
              {modalMode === 'add' ? (
                <View style={styles.inputWrap}>
                  <MaterialIcons name="lock-outline" size={18} color={Colors.textMuted} />
                  <TextInput style={[styles.input, pin ? { letterSpacing: 4 } : null]} placeholder="PIN (4–6 digits) *"
                    placeholderTextColor={Colors.textMuted} value={pin}
                    onChangeText={v => setPin(v.replace(/\D/g, '').slice(0, 6))}
                    keyboardType="number-pad" secureTextEntry />
                </View>
              ) : null}
              {formError ? <Text style={styles.formError}>{formError}</Text> : null}
              <View style={styles.btnRow}>
                <TouchableOpacity style={styles.cancelBtn} onPress={closeModal} disabled={saving}>
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.saveBtn, saving && { opacity: 0.6 }]} onPress={handleSave} disabled={saving}>
                  {saving ? <ActivityIndicator size="small" color={Colors.white} /> : <Text style={styles.saveBtnText}>Save</Text>}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={modalMode === 'pin'} transparent animationType="slide" onRequestClose={closeModal}>
        <KeyboardAvoidingView style={styles.modalRoot} behavior="padding">
          <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={saving ? undefined : closeModal} />
          <View style={[styles.sheet, { paddingBottom: 40 + bottom }]}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Reset PIN — {selected?.name}</Text>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.inputWrap}>
                <MaterialIcons name="lock-outline" size={18} color={Colors.textMuted} />
                <TextInput style={[styles.input, pin ? { letterSpacing: 4 } : null]} placeholder="New PIN (4–6 digits)"
                  placeholderTextColor={Colors.textMuted} value={pin}
                  onChangeText={v => setPin(v.replace(/\D/g, '').slice(0, 6))}
                  keyboardType="number-pad" secureTextEntry autoFocus />
              </View>
              {formError ? <Text style={styles.formError}>{formError}</Text> : null}
              <View style={styles.btnRow}>
                <TouchableOpacity style={styles.cancelBtn} onPress={closeModal} disabled={saving}>
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.saveBtn, saving && { opacity: 0.6 }]} onPress={handleResetPin} disabled={saving}>
                  {saving ? <ActivityIndicator size="small" color={Colors.white} /> : <Text style={styles.saveBtnText}>Update PIN</Text>}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container:  { flex: 1, backgroundColor: Colors.background },
  center:     { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.xxl },
  emptyTitle: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.text, marginBottom: 8 },
  emptySub:   { fontSize: FontSize.md, color: Colors.textMuted, textAlign: 'center' },
  header: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: Colors.surface, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md,
    borderBottomWidth: 1.5, borderBottomColor: Colors.border, ...Shadows.sm,
  },
  backBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: Colors.border, marginRight: Spacing.md,
  },
  headerTitle: { flex: 1, fontSize: FontSize.xl, fontWeight: '900', color: Colors.text },
  addBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: Colors.info, borderRadius: BorderRadius.lg,
    paddingHorizontal: Spacing.md, paddingVertical: 8,
  },
  addBtnText: { color: Colors.white, fontWeight: '800', fontSize: FontSize.md },
  card: {
    backgroundColor: Colors.surface, borderRadius: BorderRadius.xl,
    padding: Spacing.lg, marginBottom: Spacing.md,
    borderWidth: 1, borderColor: Colors.border,
    flexDirection: 'row', alignItems: 'center', ...Shadows.sm,
  },
  cardInactive: { opacity: 0.6 },
  cardLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  avatar: {
    width: 48, height: 48, borderRadius: 14,
    backgroundColor: Colors.infoBg, alignItems: 'center', justifyContent: 'center',
  },
  avatarInactive: { backgroundColor: Colors.elevated },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  cashierName:   { fontSize: FontSize.md, fontWeight: '800', color: Colors.text },
  inactiveBadge: { backgroundColor: Colors.danger + '20', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  inactiveBadgeText: { fontSize: 9, fontWeight: '800', color: Colors.danger, letterSpacing: 0.5 },
  empCode: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.textSecondary },
  mobile:  { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: 1 },
  cardActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  actionBtn: { padding: 8, borderRadius: 10 },
  // Dim colour on the root so no part of the screen behind shows undimmed below the sheet.
  modalRoot: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  backdrop: { flex: 1 },
  sheet: {
    backgroundColor: Colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24,
    padding: Spacing.xl, paddingBottom: 40,
  },
  sheetHandle: { width: 36, height: 4, backgroundColor: Colors.border, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.lg },
  sheetTitle: { fontSize: FontSize.xl, fontWeight: '900', color: Colors.text, marginBottom: Spacing.lg },
  inputWrap: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    backgroundColor: Colors.background, borderRadius: BorderRadius.lg,
    paddingHorizontal: Spacing.md, marginBottom: Spacing.sm,
    borderWidth: 1, borderColor: Colors.border,
  },
  input: { flex: 1, paddingVertical: 13, fontSize: FontSize.md, color: Colors.text },
  formError: { color: Colors.danger, fontSize: FontSize.sm, marginBottom: Spacing.sm, paddingLeft: 4 },
  btnRow: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.md },
  cancelBtn: {
    flex: 1, borderRadius: BorderRadius.xl,
    paddingVertical: 14, alignItems: 'center',
    borderWidth: 1.5, borderColor: Colors.border,
  },
  cancelBtnText: { color: Colors.textSecondary, fontSize: FontSize.lg, fontWeight: '700' },
  saveBtn: {
    flex: 1, backgroundColor: Colors.info, borderRadius: BorderRadius.xl,
    paddingVertical: 14, alignItems: 'center',
  },
  saveBtnText: { color: Colors.white, fontSize: FontSize.lg, fontWeight: '800' },
});

export default CashierManagementScreen;
