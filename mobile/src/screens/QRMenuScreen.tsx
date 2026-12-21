import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Share,
  Alert,
  ActivityIndicator,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { MaterialIcons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSettings } from '../context/SettingsContext';
import { Colors } from '../utils/constants';
import { API_BASE_URL } from '../utils/constants';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PremiumGate } from '../components/PremiumGate';
import { getStoredHotelId } from '../services/api';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import * as api from '../services/api';
import type { Table } from '../types';

const DEFAULT_MENU_BASE = 'https://dine-pos-qr-rho.vercel.app';

const CUSTOM_URL_KEY  = 'qr_custom_menu_base';

function QRMenuScreenInner() {
  const { bottom } = useSafeAreaInsets();
  const { settings } = useSettings();
  const navigation = useNavigation<any>();
  // QR codes are made for the real tables in Table Layout: the order server looks the table up by
  // its number, so a QR for a table that does not exist fails with "Table X was not found".
  const [tables,         setTables]         = useState<Table[]>([]);
  const [tablesLoading,  setTablesLoading]  = useState(true);
  const [tablesError,    setTablesError]    = useState<string | null>(null);
  const [selectedTable,  setSelectedTable]  = useState<number | null>(null);
  const [customBase,     setCustomBase]     = useState('');
  const [editingURL,     setEditingURL]     = useState(false);
  const [tempURL,        setTempURL]        = useState('');
  const [hotelId,        setHotelId]        = useState('');

  const menuBase = customBase || (settings as any)?.qrAppUrl || DEFAULT_MENU_BASE;
  const tableURL = (t: number) => `${menuBase}?table=${t}${hotelId ? `&hotel=${hotelId}` : ''}`;

  useEffect(() => {
    Promise.all([
      AsyncStorage.getItem(CUSTOM_URL_KEY),
      getStoredHotelId(),
    ]).then(([cu, hid]) => {
      if (cu) setCustomBase(cu);
      if (hid) setHotelId(hid);
    }).catch(err => console.warn('[QRMenuScreen] setup error:', err));
  }, []);

  // Reload on focus so tables added in Table Layout show up straight away.
  useFocusEffect(useCallback(() => {
    let alive = true;
    setTablesLoading(true);
    api.getTables()
      .then(ts => {
        if (!alive) return;
        const list = (Array.isArray(ts) ? ts : []).filter(t => t.status !== 'inactive');
        setTables(list.sort((a, b) => a.number - b.number));
        setTablesError(null);
      })
      .catch((e: { code?: string; message?: string }) => {
        if (!alive) return;
        setTablesError(e?.code === 'FEATURE_DISABLED'
          ? 'Tables are not enabled on your plan, so table QR codes cannot be made. Contact support.'
          : (e?.message || 'Could not load your tables. Check the internet and try again.'));
      })
      .finally(() => { if (alive) setTablesLoading(false); });
    return () => { alive = false; };
  }, []));

  const saveURL = async () => {
    const url = tempURL.trim().replace(/\/+$/, '');
    if (url && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(url)) {
      Alert.alert('Check the link', 'Menu URL must start with https:// — or leave it empty to use the default.');
      return;
    }
    setCustomBase(url);
    setEditingURL(false);
    if (url) {
      await AsyncStorage.setItem(CUSTOM_URL_KEY, url);
    } else {
      await AsyncStorage.removeItem(CUSTOM_URL_KEY);
    }
  };

  const resetURL = async () => {
    setCustomBase('');
    setTempURL('');
    setEditingURL(false);
    await AsyncStorage.removeItem(CUSTOM_URL_KEY);
  };

  const shareTable = async (tableNum: number) => {
    try {
      await Share.share({
        message: `Table ${tableNum} Menu: ${tableURL(tableNum)}`,
        url: tableURL(tableNum),
      });
    } catch (err) { console.warn('[QRMenuScreen] share error:', err); }
  };


  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, { paddingBottom: 48 + bottom }]}>
      {/* Back button */}
      <TouchableOpacity onPress={() => navigation.goBack()} style={{ alignSelf: 'flex-start', padding: 4, marginBottom: 4 }}>
        <MaterialIcons name="arrow-back" size={24} color={Colors.text} />
      </TouchableOpacity>
      {/* Header */}
      <View style={styles.header}>
        <MaterialIcons name="qr-code-2" size={32} color={Colors.primary} />
        <Text style={styles.title}>Table QR Codes</Text>
        <Text style={styles.subtitle}>
          Customers scan → view menu → place order instantly
        </Text>
      </View>

      {/* How it works */}
      <View style={styles.infoBox}>
        <View style={styles.infoTitleRow}>
          <MaterialIcons name="bolt" size={16} color={Colors.primary} />
          <Text style={[styles.infoTitle, { marginBottom: 0 }]}>How It Works</Text>
        </View>
        {[
          'Print QR code and place on each table',
          'Customer scans with camera (works over internet)',
          'Menu opens in browser — add items & place order',
          'Order appears instantly in Admin → Orders tab',
        ].map((step, i) => (
          <View key={i} style={styles.infoStepRow}>
            <View style={styles.infoStepNum}>
              <Text style={styles.infoStepNumText}>{i + 1}</Text>
            </View>
            <Text style={[styles.infoStep, { flex: 1, marginBottom: 0 }]}>{step}</Text>
          </View>
        ))}
      </View>

      {/* Menu URL */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Menu URL</Text>
        {editingURL ? (
          <View>
            <TextInput
              style={styles.input}
              value={tempURL}
              onChangeText={setTempURL}
              placeholder={DEFAULT_MENU_BASE}
              placeholderTextColor={Colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
            />
            <Text style={styles.hint}>Leave blank to use the default cloud URL</Text>
            <View style={styles.btnRow}>
              <TouchableOpacity style={styles.saveBtn} onPress={saveURL}>
                <Text style={styles.saveBtnText}>Save</Text>
              </TouchableOpacity>
              {customBase ? (
                <TouchableOpacity style={styles.resetBtn} onPress={resetURL}>
                  <Text style={styles.resetBtnText}>Reset to default</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        ) : (
          <TouchableOpacity
            style={styles.urlDisplay}
            onPress={() => { setTempURL(customBase); setEditingURL(true); }}>
            <MaterialIcons name="link" size={16} color={Colors.primary} style={{ marginRight: 8 }} />
            <Text style={styles.urlText} numberOfLines={2}>{menuBase}</Text>
            <MaterialIcons name="edit" size={14} color={Colors.textMuted} style={{ marginLeft: 8 }} />
          </TouchableOpacity>
        )}
        {!customBase && (
          <View style={styles.autoTag}>
            <MaterialIcons name="cloud-done" size={14} color={Colors.success} />
            <Text style={styles.autoTagText}>Auto-detected from your server — no setup needed</Text>
          </View>
        )}
      </View>

      {/* Missing hotel id → every QR would open "We could not tell which restaurant" */}
      {!hotelId ? (
        <View style={styles.warnBox}>
          <MaterialIcons name="warning-amber" size={18} color={Colors.danger} />
          <Text style={styles.warnText}>Restaurant ID not found on this phone. Log out and log in again as Admin before printing QR codes.</Text>
        </View>
      ) : null}

      {/* Table QR grid */}
      <View>
        <Text style={styles.sectionTitle}>Table QR Codes</Text>
        <Text style={[styles.hint, { marginBottom: 12 }]}>
          One QR for each table in Table Layout • Tap to show the QR • Long press to share link
        </Text>

        {tablesLoading ? (
          <ActivityIndicator color={Colors.primary} style={{ marginVertical: 24 }} />
        ) : tablesError ? (
          <View style={styles.warnBox}>
            <MaterialIcons name="error-outline" size={18} color={Colors.danger} />
            <Text style={styles.warnText}>{tablesError}</Text>
          </View>
        ) : tables.length === 0 ? (
          <View style={styles.emptyBox}>
            <MaterialIcons name="table-restaurant" size={36} color={Colors.textMuted} />
            <Text style={styles.emptyText}>No tables yet. Add your tables in Table Layout — a QR code is made for each one.</Text>
            <TouchableOpacity style={[styles.saveBtn, { marginLeft: 0 }]} onPress={() => navigation.navigate('TableLayout')}>
              <Text style={styles.saveBtnText}>Open Table Layout</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {!tablesLoading && !tablesError && tables.map((tbl) => { const t = tbl.number; const label = tbl.name && tbl.name !== String(t) ? `${tbl.name}` : `Table ${t}`; return (
          <TouchableOpacity
            key={t}
            style={[styles.tableCard, selectedTable === t && styles.tableCardActive]}
            onPress={() => setSelectedTable(selectedTable === t ? null : t)}
            onLongPress={() => shareTable(t)}>

            <View style={styles.tableRow}>
              <View style={styles.tableNumBadge}>
                <MaterialIcons name="table-restaurant" size={16} color={Colors.primary} />
                <Text style={styles.tableNumText} numberOfLines={1}>{label}</Text>
              </View>
              <Text style={styles.tableURL} numberOfLines={1}>{tableURL(t)}</Text>
              <MaterialIcons
                name={selectedTable === t ? 'expand-less' : 'expand-more'}
                size={22}
                color={Colors.textMuted}
              />
            </View>

            {selectedTable === t && (
              <View style={styles.qrExpanded}>
                <View style={styles.qrWrapper}>
                  <QRCode
                    value={tableURL(t)}
                    size={200}
                    backgroundColor="#ffffff"
                    color="#000000"
                  />
                </View>
                <Text style={styles.qrLabel}>
                  {settings.hotelName || 'Our Menu'} — {label}
                </Text>
                <Text style={styles.qrSub}>Scan to view menu & order</Text>
                <TouchableOpacity style={styles.shareBtn} onPress={() => shareTable(t)}>
                  <MaterialIcons name="share" size={16} color="#fff" />
                  <Text style={styles.shareBtnText}>Share {label} Link</Text>
                </TouchableOpacity>
              </View>
            )}
          </TouchableOpacity>
        ); })}
      </View>

      <View style={styles.printTip}>
        <MaterialIcons name="print" size={16} color={Colors.textMuted} />
        <Text style={styles.printText}>
          Take a screenshot of each QR, print & laminate. Place on tables.
        </Text>
      </View>
    </ScrollView>
  );
}

export default function QRMenuScreen() {
  return (
    <PremiumGate feature="QR Ordering Menu" description="Let customers scan a QR code at their table to browse the menu and place orders instantly.">
      <QRMenuScreenInner />
    </PremiumGate>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 48 },

  header: { alignItems: 'center', paddingVertical: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: '700', color: Colors.text },
  subtitle: { fontSize: 13, color: Colors.textMuted, textAlign: 'center', lineHeight: 20 },

  infoBox: {
    backgroundColor: Colors.card,
    borderRadius: 14,
    padding: 16,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: `${Colors.primary}30`,
  },
  infoTitle: { fontSize: 14, fontWeight: '700', color: Colors.text, marginBottom: 10 },
  infoStep: { fontSize: 13, color: Colors.textMuted, marginBottom: 6, lineHeight: 20 },
  infoTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
  infoStepRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  infoStepNum: {
    width: 20, height: 20, borderRadius: 6, backgroundColor: Colors.primaryBg,
    alignItems: 'center', justifyContent: 'center',
  },
  infoStepNumText: { fontSize: 11, fontWeight: '800', color: Colors.primary },

  section: { marginBottom: 20 },
  sectionTitle: {
    fontSize: 13, fontWeight: '700', color: Colors.textMuted,
    textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8,
  },

  editRow: { flexDirection: 'row', alignItems: 'center' },
  input: {
    flex: 1, backgroundColor: Colors.card, color: Colors.text,
    borderRadius: 10, borderWidth: 1, borderColor: Colors.primary,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14,
  },
  hint: { fontSize: 12, color: Colors.textMuted, marginTop: 4 },

  btnRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  saveBtn: {
    backgroundColor: Colors.primary, borderRadius: 10,
    paddingHorizontal: 16, paddingVertical: 10, marginLeft: 8,
  },
  saveBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  resetBtn: {
    borderRadius: 10, borderWidth: 1, borderColor: Colors.border,
    paddingHorizontal: 16, paddingVertical: 10,
  },
  resetBtnText: { color: Colors.textMuted, fontSize: 14 },

  urlDisplay: {
    backgroundColor: Colors.card, borderRadius: 10,
    borderWidth: 1, borderColor: Colors.border,
    padding: 12, flexDirection: 'row', alignItems: 'center',
  },
  urlText: { flex: 1, fontSize: 13, color: Colors.text },

  autoTag: {
    flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6,
  },
  autoTagText: { fontSize: 12, color: Colors.success },

  tableCard: {
    backgroundColor: Colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: 10,
    overflow: 'hidden',
  },
  tableCardActive: { borderColor: Colors.primary },
  tableRow: {
    flexDirection: 'row', alignItems: 'center',
    padding: 14, gap: 10,
  },
  tableNumBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: `${Colors.primary}20`,
    paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: 20,
  },
  tableNumText: { color: Colors.primary, fontWeight: '700', fontSize: 13 },
  tableURL: { flex: 1, fontSize: 11, color: Colors.textMuted },

  qrExpanded: { alignItems: 'center', paddingBottom: 20, paddingHorizontal: 16 },
  qrWrapper: {
    backgroundColor: '#fff', borderRadius: 14,
    padding: 14, marginBottom: 12,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2, shadowRadius: 10, elevation: 6,
  },
  qrLabel: { fontSize: 15, fontWeight: '700', color: Colors.text, marginBottom: 2 },
  qrSub: { fontSize: 12, color: Colors.textMuted, marginBottom: 14 },
  shareBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: Colors.primary, borderRadius: 10,
    paddingHorizontal: 20, paddingVertical: 10,
  },
  shareBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },

  warnBox: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8,
    backgroundColor: Colors.dangerBg, borderRadius: 10, padding: 12, marginBottom: 16,
  },
  warnText: { flex: 1, fontSize: 13, color: Colors.danger, lineHeight: 19 },
  emptyBox: { alignItems: 'center', gap: 10, paddingVertical: 20 },
  emptyText: { fontSize: 13, color: Colors.textMuted, textAlign: 'center', lineHeight: 19 },

  printTip: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10,
    backgroundColor: Colors.card, borderRadius: 10,
    padding: 12, marginTop: 16,
  },
  printText: { flex: 1, fontSize: 12, color: Colors.textMuted, lineHeight: 18 },
});
