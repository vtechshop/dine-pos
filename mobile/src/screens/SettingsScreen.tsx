import React, { useState, useEffect, useRef } from 'react';
import { showAlert } from '../utils/alert';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StatusBar,
  Alert,
  Linking,
  Image,
  Switch,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ROLE_IMG_KEYS, HOTEL_LOGO_KEY } from './RoleSelectScreen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MaterialIcons } from '@expo/vector-icons';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Colors, Spacing, FontSize, BorderRadius } from '../utils/constants';
import { useSettings } from '../context/SettingsContext';
import { useCart } from '../context/CartContext';
import { uploadImage, getSubscriptionInfo, getKioskHotelId, setKioskHotelId, clearKioskHotelId, getStoredHotelId } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import { validateEmail, validateGST, validateFSSAI, validatePAN, validateIFSC, validateBankAccount } from '../utils/validation';
import { RootStackParamList, TabParamList } from '../types';
import { getPairedDevices, connectPrinter, BluetoothDevice, BT_PERMISSION_DENIED } from '../utils/bluetoothPrint';

const BT_PRINTER_KEY = '@hotel_pos_bt_printer';
const BT_PRINTER_ADDRESS_KEY = '@hotel_pos_bt_printer_address';

/** Same rules as the backend PIN policy (utils/pinPolicy.ts). */
function pinProblem(pin: string): string | null {
  if (!/^\d{4,6}$/.test(pin)) return 'PIN must be 4–6 digits.';
  if (/^(\d)\1+$/.test(pin)) return 'PIN is too simple. Avoid repeated digits like 1111.';
  const asc  = [...pin].every((c, i) => i === 0 || +c === +pin[i - 1] + 1);
  const desc = [...pin].every((c, i) => i === 0 || +c === +pin[i - 1] - 1);
  if (asc || desc) return 'PIN is too simple. Avoid sequences like 1234 or 4321.';
  return null;
}

type SecKey = 'hotel' | 'legal' | 'bank' | 'tax' | 'receipt';
const SEC_NAME: Record<SecKey, string> = { hotel: 'Hotel Information', legal: 'Legal & Licenses', bank: 'Bank Details', tax: 'Tax Configuration', receipt: 'Receipt' };

/** Saved bank/legal values are shown masked — the full value never appears in the app again. */
function maskValue(key: string, v: string): string {
  const t = v.trim();
  if (!t) return '';
  if (key === 'bankAccountNumber') return `•••• •••• ${t.slice(-4)}`;
  if (key === 'bankIfscCode') return `${t.slice(0, 4)}•••••${t.slice(-2)}`;
  if (key === 'panNumber') return `${t.slice(0, 2)}••••••${t.slice(-2)}`;
  if (key === 'bankAccountHolder') return t.split(/\s+/).map(w => w[0] + '•'.repeat(Math.max(2, w.length - 1))).join(' ');
  return t; // bank name, GST and FSSAI (printed on every bill) stay readable
}

const SettingsScreen: React.FC = () => {
  const { settings, saveSettings, loading } = useSettings();
  const { logout } = useAuth();
  const { clearCart } = useCart();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { flags } = useFeatureFlags();
  const { bottom } = useSafeAreaInsets();

  // Form state
  const [hotelName, setHotelName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [businessType, setBusinessType] = useState<'veg' | 'non-veg' | 'both'>('both');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [fssaiNumber, setFssaiNumber] = useState('');
  const [gstNumber, setGstNumber] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankAccountHolder, setBankAccountHolder] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankIfscCode, setBankIfscCode] = useState('');
  const [upiId, setUpiId] = useState('');
  const [defaultTaxPercent, setDefaultTaxPercent] = useState('');
  const [printerWidth, setPrinterWidth]   = useState<'58mm' | '80mm'>('80mm');
  const [printerMode, setPrinterMode]     = useState<'single' | 'dual'>('single');
  const [kitchenPrinterAddress, setKitchenPrinterAddress] = useState('');
  const [cashierPrinterAddress, setCashierPrinterAddress] = useState('');
  const [kotAutoPrint, setKotAutoPrint]   = useState(false);
  const [currencySymbol, setCurrencySymbol] = useState('₹');
  const [qrGuestTimeout, setQrGuestTimeout] = useState('');
  const [footerText, setFooterText]       = useState('');
  const [kitchenPin, setKitchenPin]       = useState('');
  const scrollRef = useRef<ScrollView>(null);
  const kitchenY = useRef(0);

  // Each section is read-only until its own Edit is tapped; Save saves only that section.
  const [editSec, setEditSec]         = useState<SecKey | null>(null);
  const [secSaving, setSecSaving]     = useState(false);
  const [formTick, setFormTick]       = useState(0);   // bump → refill form from saved settings
  const [savingPrinter, setSavingPrinter] = useState(false);
  const [hasKitchenPin, setHasKitchenPin] = useState(false);
  const [pinEditing, setPinEditing]   = useState(false);
  const [showPin, setShowPin]         = useState(false);
  const [savingPin, setSavingPin]     = useState(false);
  const [subscriptionInfo, setSubscriptionInfo] = useState<import('../types').SubscriptionInfo | null>(null);

  // Kiosk device lock
  const [kioskLockedId, setKioskLockedId] = useState<string | null>(null);
  useEffect(() => {
    getKioskHotelId().then(setKioskLockedId).catch(() => {});
  }, []);

  // Hotel logo
  const [hotelLogo, setHotelLogo] = useState('');
  const [uploadingLogo, setUploadingLogo] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(HOTEL_LOGO_KEY)
      .then(stored => setHotelLogo(stored || settings.hotelLogo || ''))
      .catch(() => {});
  }, [settings.hotelLogo]);

  const pickHotelLogo = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') { showAlert('Permission needed', 'Allow photo library access to pick an image.'); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (!result.canceled && result.assets[0]) {
      setUploadingLogo(true);
      try {
        const url = await uploadImage(result.assets[0].uri);
        await AsyncStorage.setItem(HOTEL_LOGO_KEY, url);
        await saveSettings({ hotelLogo: url } as any);
        setHotelLogo(url);
      } catch (e: any) {
        showAlert('Upload Failed', e.message || 'Could not upload image. Check your connection.');
      } finally {
        setUploadingLogo(false);
      }
    }
  };

  const removeHotelLogo = async () => {
    await AsyncStorage.removeItem(HOTEL_LOGO_KEY);
    await saveSettings({ hotelLogo: '' } as any).catch(() => {});
    setHotelLogo('');
  };

  // Role card images
  const [roleImgs, setRoleImgs] = useState({ customer: '', admin: '', staff: '' });
  const [uploadingRoleImg, setUploadingRoleImg] = useState<string | null>(null);

  useEffect(() => {
    // Load from AsyncStorage first (fast), fallback to server-synced URL from settings
    AsyncStorage.multiGet([ROLE_IMG_KEYS.customer, ROLE_IMG_KEYS.admin, ROLE_IMG_KEYS.staff])
      .then(([[, c], [, a], [, s]]) => setRoleImgs({
        customer: c || settings.roleImageCustomer || '',
        admin:    a || settings.roleImageAdmin    || '',
        staff:    s || settings.roleImageStaff    || '',
      }))
      .catch(() => {});
  }, [settings.roleImageAdmin, settings.roleImageCustomer, settings.roleImageStaff]);

  const pickRoleImage = async (role: 'customer' | 'admin' | 'staff') => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') { showAlert('Permission needed', 'Allow photo library access to pick an image.'); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 0.7 });
    if (!result.canceled && result.assets[0]) {
      setUploadingRoleImg(role);
      try {
        const url = await uploadImage(result.assets[0].uri);
        // Save Cloudinary URL to AsyncStorage (fast local load) + server (cross-device sync)
        await AsyncStorage.setItem(ROLE_IMG_KEYS[role], url);
        const serverKey = role === 'admin' ? 'roleImageAdmin' : role === 'customer' ? 'roleImageCustomer' : 'roleImageStaff';
        await saveSettings({ [serverKey]: url } as any);
        setRoleImgs(prev => ({ ...prev, [role]: url }));
      } catch (e: any) {
        showAlert('Upload Failed', e.message || 'Could not upload image. Check your connection.');
      } finally {
        setUploadingRoleImg(null);
      }
    }
  };

  const removeRoleImage = async (role: 'customer' | 'admin' | 'staff') => {
    await AsyncStorage.removeItem(ROLE_IMG_KEYS[role]);
    const serverKey = role === 'admin' ? 'roleImageAdmin' : role === 'customer' ? 'roleImageCustomer' : 'roleImageStaff';
    await saveSettings({ [serverKey]: '' } as any).catch(() => {});
    setRoleImgs(prev => ({ ...prev, [role]: '' }));
  };
  const [btDevices, setBtDevices] = useState<BluetoothDevice[]>([]);
  const [connectedPrinter, setConnectedPrinter] = useState<string>('');
  const [scanningBt, setScanningBt] = useState(false);
  const [selectingRole, setSelectingRole] = useState<'cashier' | 'kitchen' | null>(null);

  // Pre-fill form from context settings
  useEffect(() => {
    setHotelName(settings.hotelName || '');
    setOwnerName(settings.ownerName || '');
    setBusinessType(settings.businessType || 'both');
    setAddress(settings.address || '');
    setPhone(settings.phone || '');
    setEmail(settings.email || '');
    setFssaiNumber(settings.fssaiNumber || '');
    setGstNumber(settings.gstNumber || '');
    setPanNumber(settings.panNumber || '');
    setBankName(settings.bankName || '');
    setBankAccountHolder(settings.bankAccountHolder || '');
    setBankAccountNumber(settings.bankAccountNumber || '');
    setBankIfscCode(settings.bankIfscCode || '');
    setUpiId(settings.upiId || '');
    setDefaultTaxPercent(String(settings.defaultTaxPercent || 5));
    setPrinterWidth(settings.printerWidth || '80mm');
    setPrinterMode(settings.printerMode || 'single');
    setKitchenPrinterAddress(settings.kitchenPrinterAddress || '');
    setCashierPrinterAddress(settings.cashierPrinterAddress || '');
    setKotAutoPrint(settings.kotAutoPrint ?? false);
    setCurrencySymbol(settings.currencySymbol || '₹');
    setQrGuestTimeout(settings.qrGuestTimeoutMinutes != null ? String(settings.qrGuestTimeoutMinutes) : '');
    setFooterText(settings.footerText || '');
    setHasKitchenPin(!!settings.kitchenPin);
    setKitchenPin(''); // never pre-fill with the stored hash — user types a new PIN to change it
    setPinEditing(false);
    setShowPin(false);
  }, [settings, formTick]);

  // Load subscription info once on mount
  useEffect(() => {
    getSubscriptionInfo().then(setSubscriptionInfo).catch(() => {});
  }, []);

  // Load stored API base URL and printer
  useEffect(() => {
    const loadStored = async () => {
      try {
        const storedPrinter = await AsyncStorage.getItem(BT_PRINTER_KEY);
        if (storedPrinter) setConnectedPrinter(storedPrinter);
      } catch (err) { console.warn('[SettingsScreen] loadStored error:', err); }
    };
    loadStored();
  }, []);

  const handleScanPrinters = async () => {
    try {
      setScanningBt(true);
      const devices = await getPairedDevices();
      if (devices.length === 0) {
        showAlert('No Printers Found', 'Pair your Bluetooth printer in Android Bluetooth settings first, then try again.');
        return;
      }
      setBtDevices(devices);
    } catch (e: any) {
      if (e.message === BT_PERMISSION_DENIED) {
        Alert.alert(
          'Permission Required',
          'Nearby devices permission is needed to scan for Bluetooth printers.\n\nTap "Open Settings" → Permissions → Nearby devices → Allow.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() },
          ]
        );
      } else {
        showAlert('Bluetooth Error', e.message || 'Could not scan for printers');
      }
    } finally {
      setScanningBt(false);
    }
  };

  const handleConnectPrinter = async (device: BluetoothDevice) => {
    try {
      await connectPrinter(device.address);
      await AsyncStorage.setItem(BT_PRINTER_KEY, device.name + ' (' + device.address + ')');
      await AsyncStorage.setItem(BT_PRINTER_ADDRESS_KEY, device.address);
      setConnectedPrinter(device.name + ' (' + device.address + ')');
      setBtDevices([]);
      showAlert('Connected', device.name + ' is ready to print');
    } catch (e: any) {
      showAlert('Connection Failed', e.message || 'Could not connect to printer');
    }
  };

  const handleScanForRole = async (role: 'cashier' | 'kitchen') => {
    setSelectingRole(role);
    setBtDevices([]);
    await handleScanPrinters();
  };

  const handleConnectForRole = async (device: BluetoothDevice, role: 'cashier' | 'kitchen') => {
    try {
      await connectPrinter(device.address);
      if (role === 'cashier') {
        setCashierPrinterAddress(device.address);
      } else {
        setKitchenPrinterAddress(device.address);
      }
      setBtDevices([]);
      setSelectingRole(null);
      // Auto-save to server immediately so the backend uses the correct BT address
      // when dispatching print jobs — without this the address only lives in local state
      // until the user presses the main Save button.
      await saveSettings(
        role === 'cashier'
          ? { cashierPrinterAddress: device.address, printerMode }
          : { kitchenPrinterAddress: device.address, printerMode }
      );
      showAlert('Connected', `${device.name} set as ${role === 'cashier' ? 'cashier' : 'kitchen'} printer`);
    } catch (e: any) {
      showAlert('Connection Failed', e.message || 'Could not connect to printer');
    }
  };

  const ed = (k: SecKey) => editSec === k;
  const savedVal = (k: string) => String((settings as any)[k] ?? '').trim();

  const startEdit = (k: SecKey) => {
    if (editSec && editSec !== k) setFormTick(t => t + 1); // drop unsaved changes in the other section
    setEditSec(k);
  };
  // Opened from a setup step: jump to that section, ready to type.
  const jump = useRoute<RouteProp<TabParamList, 'Settings'>>().params;
  const sectionY = useRef<Record<string, number>>({});
  useEffect(() => {
    const section = jump?.section;
    if (!section || loading) return;
    startEdit(section);
    const t = setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, (sectionY.current[section] ?? 0) - 12), animated: true }), 350);
    return () => clearTimeout(t);
  }, [jump?.at, loading]);

  const cancelEdit = () => { setEditSec(null); setFormTick(t => t + 1); };

  const doSave = async (k: SecKey, payload: Record<string, any>) => {
    try {
      setSecSaving(true);
      await saveSettings(payload as any);
      setEditSec(null);
      showAlert('Saved', `${SEC_NAME[k]} saved.`);
    } catch (e: any) {
      showAlert('Error', e?.message || `Could not save ${SEC_NAME[k]}`);
    } finally {
      setSecSaving(false);
    }
  };

  /** Only the fields that are still empty on the server can be filled; saved ones are locked. */
  const newLegal = (pairs: [string, string][]) => {
    const out: Record<string, string> = {};
    for (const [k, v] of pairs) if (!savedVal(k) && v.trim()) out[k] = v.trim();
    return out;
  };

  const saveSection = (k: SecKey) => {
    if (k === 'hotel') {
      if (!hotelName.trim()) { showAlert('Hotel name', 'Hotel name is required.'); return; }
      const ph = phone.replace(/\D/g, '');
      if (phone.trim() && !/^\d{10}$/.test(ph.length === 12 && ph.startsWith('91') ? ph.slice(2) : ph)) { showAlert('Phone', 'Enter a valid 10-digit phone number.'); return; }
      if (email.trim() && !validateEmail(email)) { showAlert('Email', 'Enter a valid email address.'); return; }
      const t = qrGuestTimeout ? parseInt(qrGuestTimeout, 10) : undefined;
      if (t !== undefined && (t < 5 || t > 1440)) { showAlert('QR timeout', 'QR guest timeout must be between 5 and 1440 minutes.'); return; }
      doSave(k, {
        hotelName: hotelName.trim(), ownerName: ownerName.trim(), businessType,
        address: address.trim(), phone: phone.trim(), email: email.trim(),
        currencySymbol: currencySymbol.trim() || '₹', qrGuestTimeoutMinutes: t,
      });
      return;
    }
    if (k === 'tax') {
      const taxNum = parseFloat(defaultTaxPercent);
      if (isNaN(taxNum) || taxNum < 0 || taxNum > 100) { showAlert('Tax', 'Tax percent must be between 0 and 100.'); return; }
      doSave(k, { defaultTaxPercent: taxNum });
      return;
    }
    if (k === 'receipt') { doSave(k, { footerText: footerText.trim() }); return; }

    // Legal / bank: write-once. Validate, then confirm before locking.
    let payload: Record<string, any>;
    if (k === 'legal') {
      payload = newLegal([['fssaiNumber', fssaiNumber], ['gstNumber', gstNumber.toUpperCase()], ['panNumber', panNumber.toUpperCase()]]);
      if (payload.fssaiNumber && !validateFSSAI(payload.fssaiNumber)) { showAlert('FSSAI', 'FSSAI number must be 14 digits.'); return; }
      if (payload.gstNumber && !validateGST(payload.gstNumber)) { showAlert('GST', 'Enter a valid 15-character GSTIN (e.g. 33ABCDE1234F1Z5).'); return; }
      if (payload.panNumber && !validatePAN(payload.panNumber)) { showAlert('PAN', 'Enter a valid PAN (e.g. ABCDE1234F).'); return; }
    } else {
      payload = newLegal([['bankName', bankName], ['bankAccountHolder', bankAccountHolder], ['bankAccountNumber', bankAccountNumber.replace(/\s+/g, '')], ['bankIfscCode', bankIfscCode.toUpperCase()]]);
      if (payload.bankAccountNumber && !validateBankAccount(payload.bankAccountNumber)) { showAlert('Account number', 'Account number must be 9–18 digits.'); return; }
      if (payload.bankIfscCode && !validateIFSC(payload.bankIfscCode)) { showAlert('IFSC', 'Enter a valid 11-character IFSC (e.g. SBIN0001234).'); return; }
      const upi = upiId.trim();
      if (upi && !/^[\w.\-]{2,}@[a-zA-Z][\w.\-]*$/.test(upi)) { showAlert('UPI ID', 'Enter a valid UPI ID (e.g. 9876543210@okicici).'); return; }
      if (upi !== savedVal('upiId')) payload.upiId = upi;
    }
    const lockKeys = Object.keys(payload).filter(x => x !== 'upiId');
    if (Object.keys(payload).length === 0) { setEditSec(null); return; }
    if (lockKeys.length === 0) { doSave(k, payload); return; }
    showAlert(
      'Save and lock?',
      'Once saved, these details are locked and hidden in the app. To change them later you must raise a request to DinePOS support. Please check they are correct.',
      [
        { text: 'Check again', style: 'cancel' },
        { text: 'Save & Lock', onPress: () => doSave(k, payload) },
      ],
    );
  };

  const savePrinter = async () => {
    try {
      setSavingPrinter(true);
      await saveSettings({
        printerWidth, printerMode,
        kitchenPrinterAddress: kitchenPrinterAddress.trim(),
        cashierPrinterAddress: cashierPrinterAddress.trim(),
        kotAutoPrint,
      } as any);
      showAlert('Saved', 'Printer settings saved.');
    } catch (e: any) {
      showAlert('Error', e?.message || 'Could not save printer settings');
    } finally {
      setSavingPrinter(false);
    }
  };

  const renderSecActions = (k: SecKey, canEdit = true) => ed(k) ? (
    <View style={styles.secActions}>
      <TouchableOpacity style={styles.secCancelBtn} onPress={cancelEdit} disabled={secSaving} activeOpacity={0.8}>
        <Text style={styles.secCancelText}>Cancel</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.secSaveBtn} onPress={() => saveSection(k)} disabled={secSaving} activeOpacity={0.8}>
        {secSaving ? <ActivityIndicator size="small" color={Colors.white} /> : (
          <>
            <MaterialIcons name="check" size={18} color={Colors.white} />
            <Text style={styles.secSaveText}>Save</Text>
          </>
        )}
      </TouchableOpacity>
    </View>
  ) : canEdit ? (
    <TouchableOpacity style={styles.secEditBtn} onPress={() => startEdit(k)} activeOpacity={0.8}>
      <MaterialIcons name="edit" size={16} color={Colors.primary} />
      <Text style={styles.secEditText}>Edit</Text>
    </TouchableOpacity>
  ) : null;

  /** A bank/legal field: masked + locked once saved, otherwise a normal input (enabled in edit mode). */
  const renderLocked = (
    key: string, label: string, value: string, onChange: (v: string) => void, sec: SecKey,
    opts: { placeholder: string; keyboardType?: any; maxLength?: number; caps?: boolean },
  ) => {
    const saved = savedVal(key);
    return (
      <View style={styles.fieldGroup} key={key}>
        <Text style={styles.label}>{label}</Text>
        {saved ? (
          <View style={styles.lockedBox}>
            <MaterialIcons name="lock" size={16} color={Colors.textSecondary} />
            <Text style={styles.lockedText} numberOfLines={1}>{maskValue(key, saved)}</Text>
            <Text style={styles.lockedChip}>Locked</Text>
          </View>
        ) : (
          <TextInput
            style={[styles.input, !ed(sec) && styles.inputRO]}
            editable={ed(sec)}
            value={value}
            onChangeText={onChange}
            placeholder={ed(sec) ? opts.placeholder : 'Not added, tap Edit'}
            placeholderTextColor={Colors.textMuted}
            keyboardType={opts.keyboardType}
            maxLength={opts.maxLength}
            autoCapitalize={opts.caps ? 'characters' : 'words'}
          />
        )}
      </View>
    );
  };

  const supportNote = (
    <TouchableOpacity style={styles.lockNote} onPress={() => navigation.navigate('Support')} activeOpacity={0.8}>
      <MaterialIcons name="support-agent" size={16} color={Colors.info} />
      <Text style={styles.lockNoteText}>Saved details are locked. To change them, ask DinePOS Support. We unlock them, and they lock again after you save.</Text>
    </TouchableOpacity>
  );

  // Save only the kitchen PIN (button next to the PIN field).
  const handleSaveKitchenPin = async () => {
    const pin = kitchenPin.trim();
    const err = pinProblem(pin);
    if (err) { showAlert('Kitchen PIN', err); return; }
    try {
      setSavingPin(true);
      await saveSettings({ kitchenPin: pin } as any);
      setKitchenPin(''); setPinEditing(false); setShowPin(false); setHasKitchenPin(true);
      showAlert('Saved', 'Kitchen PIN updated. Kitchen staff must use the new PIN from now on.');
    } catch (e: any) {
      showAlert('Error', e?.message || 'Could not save the kitchen PIN');
    } finally {
      setSavingPin(false);
    }
  };

  // The PIN field sits low on the page; keep it above the keyboard while typing.
  const scrollToKitchenPin = () => {
    setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, kitchenY.current - 12), animated: true }), 250);
  };

  const cancelPinEdit = () => { setKitchenPin(''); setPinEditing(false); setShowPin(false); };

  if (loading) {
    return (
      <View style={[styles.container, styles.centered]}>
        <ActivityIndicator size="large" color={Colors.primary} />
        <Text style={styles.loadingText}>Loading settings...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={Colors.background} />

      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Settings</Text>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.scrollView}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: Spacing.xxl * 3 + bottom }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Hotel Branding */}
        <Text style={styles.sectionHeader}>Hotel Branding</Text>
        <View style={styles.section}>
          <Text style={[styles.label, { marginBottom: Spacing.md }]}>
            Shown on the login screen.
          </Text>
          <View style={styles.roleImgRow}>
            <TouchableOpacity style={styles.roleImgThumb} onPress={uploadingLogo ? undefined : pickHotelLogo} activeOpacity={0.8}>
              {uploadingLogo ? (
                <ActivityIndicator size="small" color={Colors.primary} />
              ) : hotelLogo ? (
                <Image source={{ uri: hotelLogo }} style={styles.roleImgPreview} resizeMode="cover" />
              ) : (
                <Image source={require('../../assets/dinepos-logo.png')} style={styles.roleImgPreview} resizeMode="contain" />
              )}
              <View style={styles.roleImgEditBadge}>
                <MaterialIcons name={uploadingLogo ? 'hourglass-empty' : 'edit'} size={11} color={Colors.white} />
              </View>
            </TouchableOpacity>
            <View style={{ flex: 1 }}>
              <Text style={styles.roleImgLabel}>Hotel Logo</Text>
              <Text style={styles.roleImgSub}>{hotelLogo ? 'Custom logo set' : 'Using the DinePOS logo'}</Text>
            </View>
            {hotelLogo ? (
              <TouchableOpacity onPress={removeHotelLogo} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <MaterialIcons name="close" size={20} color={Colors.danger} />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>

        {/* Role Card Appearance */}
        <Text style={styles.sectionHeader}>Role Card Appearance</Text>
        <View style={styles.section}>
          <Text style={[styles.label, { marginBottom: Spacing.md }]}>
            Tap a card to change its picture.
          </Text>
          {([
            { role: 'customer' as const, label: 'Customer',       icon: 'restaurant' as const },
            { role: 'admin'    as const, label: 'Business Admin',  icon: 'business'   as const },
            { role: 'staff'    as const, label: 'Staff Login',     icon: 'people'     as const },
          ]).map(({ role, label, icon }) => (
            <View key={role} style={styles.roleImgRow}>
              <TouchableOpacity style={styles.roleImgThumb} onPress={uploadingRoleImg === role ? undefined : () => pickRoleImage(role)} activeOpacity={0.8}>
                {uploadingRoleImg === role ? (
                  <ActivityIndicator size="small" color={Colors.primary} />
                ) : roleImgs[role] ? (
                  <Image source={{ uri: roleImgs[role] }} style={styles.roleImgPreview} resizeMode="cover" />
                ) : (
                  <MaterialIcons name={icon} size={28} color={Colors.primary} />
                )}
                <View style={styles.roleImgEditBadge}>
                  <MaterialIcons name={uploadingRoleImg === role ? 'hourglass-empty' : 'edit'} size={11} color={Colors.white} />
                </View>
              </TouchableOpacity>
              <View style={{ flex: 1 }}>
                <Text style={styles.roleImgLabel}>{label}</Text>
                <Text style={styles.roleImgSub}>{roleImgs[role] ? 'Custom image set' : 'Using default icon'}</Text>
              </View>
              {roleImgs[role] ? (
                <TouchableOpacity onPress={() => removeRoleImage(role)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <MaterialIcons name="close" size={20} color={Colors.danger} />
                </TouchableOpacity>
              ) : null}
            </View>
          ))}
        </View>

        {/* Hotel Info Section */}
        <Text style={styles.sectionHeader} onLayout={e => { sectionY.current.hotel = e.nativeEvent.layout.y; }}>Hotel Information</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Hotel Name</Text>
            <TextInput
              style={[styles.input, !ed('hotel') && styles.inputRO]}
              editable={ed('hotel')}
              value={hotelName}
              onChangeText={setHotelName}
              placeholder="Enter hotel name"
              placeholderTextColor={Colors.textMuted}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Address</Text>
            <TextInput
              style={[styles.input, styles.multilineInput, !ed('hotel') && styles.inputRO]}
              editable={ed('hotel')}
              value={address}
              onChangeText={setAddress}
              placeholder="Enter full address"
              placeholderTextColor={Colors.textMuted}
              multiline
              numberOfLines={2}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Phone</Text>
            <TextInput
              style={[styles.input, !ed('hotel') && styles.inputRO]}
              editable={ed('hotel')}
              value={phone}
              onChangeText={setPhone}
              placeholder="Enter phone number"
              placeholderTextColor={Colors.textMuted}
              keyboardType="phone-pad"
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Email</Text>
            <TextInput
              style={[styles.input, !ed('hotel') && styles.inputRO]}
              editable={ed('hotel')}
              value={email}
              onChangeText={setEmail}
              placeholder="Enter email address"
              placeholderTextColor={Colors.textMuted}
              keyboardType="email-address"
              autoCapitalize="none"
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Owner Name</Text>
            <TextInput
              style={[styles.input, !ed('hotel') && styles.inputRO]}
              editable={ed('hotel')}
              value={ownerName}
              onChangeText={setOwnerName}
              placeholder="Enter owner name"
              placeholderTextColor={Colors.textMuted}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Business Type</Text>
            <View style={styles.toggleRow}>
              {(['veg', 'non-veg', 'both'] as const).map((type) => (
                <TouchableOpacity
                  key={type}
                  style={[styles.toggleOption, businessType === type && styles.toggleOptionActive]}
                  onPress={() => setBusinessType(type)}
                  disabled={!ed('hotel')}
                >
                  <MaterialIcons
                    name={type === 'veg' ? 'eco' : type === 'non-veg' ? 'kebab-dining' : 'restaurant'}
                    size={22}
                    color={businessType === type ? Colors.primary : Colors.textSecondary}
                    style={styles.toggleEmoji}
                  />
                  <Text style={[styles.toggleText, businessType === type && styles.toggleTextActive]}>
                    {type === 'veg' ? 'Veg' : type === 'non-veg' ? 'Non-Veg' : 'Both'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Currency Symbol</Text>
            <TextInput
              style={[styles.input, !ed('hotel') && styles.inputRO]}
              editable={ed('hotel')}
              value={currencySymbol}
              onChangeText={setCurrencySymbol}
              placeholder="₹"
              placeholderTextColor={Colors.textMuted}
              maxLength={3}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>QR Guest Session Timeout (minutes)</Text>
            <TextInput
              style={[styles.input, !ed('hotel') && styles.inputRO]}
              editable={ed('hotel')}
              value={qrGuestTimeout}
              onChangeText={v => setQrGuestTimeout(v.replace(/[^0-9]/g, ''))}
              placeholder="e.g. 60 (leave empty for default)"
              placeholderTextColor={Colors.textMuted}
              keyboardType="number-pad"
            />
          </View>
          {renderSecActions('hotel')}
        </View>

        {/* Legal Section — write-once (backend LEGAL_FIELDS) */}
        <Text style={styles.sectionHeader} onLayout={e => { sectionY.current.legal = e.nativeEvent.layout.y; }}>Legal & Licenses</Text>
        <View style={styles.section}>
          {renderLocked('fssaiNumber', 'FSSAI License Number', fssaiNumber, v => setFssaiNumber(v.replace(/\D/g, '')), 'legal', { placeholder: '14-digit FSSAI number', keyboardType: 'number-pad', maxLength: 14 })}
          {renderLocked('gstNumber', 'GST Number', gstNumber, v => setGstNumber(v.toUpperCase().replace(/[^A-Z0-9]/g, '')), 'legal', { placeholder: '15-character GSTIN', maxLength: 15, caps: true })}
          {renderLocked('panNumber', 'PAN Number', panNumber, v => setPanNumber(v.toUpperCase().replace(/[^A-Z0-9]/g, '')), 'legal', { placeholder: '10-character PAN', maxLength: 10, caps: true })}
          {['fssaiNumber', 'gstNumber', 'panNumber'].some(k => savedVal(k)) ? supportNote : null}
          {renderSecActions('legal', !['fssaiNumber', 'gstNumber', 'panNumber'].every(k => savedVal(k)))}
        </View>

        {/* Bank Section — bank fields write-once and masked; UPI stays editable */}
        <Text style={styles.sectionHeader} onLayout={e => { sectionY.current.bank = e.nativeEvent.layout.y; }}>Bank Details</Text>
        <View style={styles.section}>
          {renderLocked('bankName', 'Bank Name', bankName, setBankName, 'bank', { placeholder: 'e.g. State Bank of India' })}
          {renderLocked('bankAccountHolder', 'Account Holder Name', bankAccountHolder, setBankAccountHolder, 'bank', { placeholder: 'As per bank records' })}
          {renderLocked('bankAccountNumber', 'Account Number', bankAccountNumber, v => setBankAccountNumber(v.replace(/\D/g, '')), 'bank', { placeholder: 'Bank account number', keyboardType: 'number-pad', maxLength: 18 })}
          {renderLocked('bankIfscCode', 'IFSC Code', bankIfscCode, v => setBankIfscCode(v.toUpperCase().replace(/[^A-Z0-9]/g, '')), 'bank', { placeholder: 'e.g. SBIN0001234', maxLength: 11, caps: true })}

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>UPI ID</Text>
            <TextInput
              style={[styles.input, !ed('bank') && styles.inputRO]}
              editable={ed('bank')}
              value={upiId}
              onChangeText={v => setUpiId(v.replace(/\s/g, ''))}
              placeholder={ed('bank') ? 'e.g. 9876543210@upi' : 'Not added, tap Edit'}
              placeholderTextColor={Colors.textMuted}
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <Text style={styles.hint}>Used for the payment QR on bills. You can change this anytime.</Text>
          </View>
          {['bankName', 'bankAccountHolder', 'bankAccountNumber', 'bankIfscCode'].some(k => savedVal(k)) ? supportNote : null}
          {renderSecActions('bank')}
        </View>

        {/* Tax Section */}
        <Text style={styles.sectionHeader}>Tax Configuration</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Default Tax Percent (%)</Text>
            <TextInput
              style={[styles.input, !ed('tax') && styles.inputRO]}
              value={defaultTaxPercent}
              onChangeText={v => setDefaultTaxPercent(v.replace(/[^0-9.]/g, ''))}
              editable={ed('tax')}
              placeholder="e.g. 5"
              placeholderTextColor={Colors.textMuted}
              keyboardType="decimal-pad"
            />
          </View>
          {renderSecActions('tax')}
        </View>

        {/* Printer Section */}
        <Text style={styles.sectionHeader}>Printer Settings</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Printer Width</Text>
            <View style={styles.toggleRow}>
              <TouchableOpacity
                style={[
                  styles.toggleOption,
                  printerWidth === '58mm' && styles.toggleOptionActive,
                ]}
                onPress={() => setPrinterWidth('58mm')}
                activeOpacity={0.7}
              >
                <Text
                  style={[
                    styles.toggleText,
                    printerWidth === '58mm' && styles.toggleTextActive,
                  ]}
                >
                  58mm
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.toggleOption,
                  printerWidth === '80mm' && styles.toggleOptionActive,
                ]}
                onPress={() => setPrinterWidth('80mm')}
                activeOpacity={0.7}
              >
                <Text
                  style={[
                    styles.toggleText,
                    printerWidth === '80mm' && styles.toggleTextActive,
                  ]}
                >
                  80mm
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Printer Mode</Text>
            <View style={styles.toggleRow}>
              {(['single', 'dual'] as const).map(m => (
                <TouchableOpacity
                  key={m}
                  style={[styles.toggleOption, printerMode === m && styles.toggleOptionActive]}
                  onPress={() => setPrinterMode(m)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.toggleText, printerMode === m && styles.toggleTextActive]}>
                    {m === 'single' ? 'Single' : 'Dual (Kitchen + Cashier)'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {printerMode === 'dual' && (
            <>
              {(['cashier', 'kitchen'] as const).map(role => {
                const addr = role === 'cashier' ? cashierPrinterAddress : kitchenPrinterAddress;
                const isScanning = scanningBt && selectingRole === role;
                const label = role === 'cashier' ? 'Cashier Printer (Receipt)' : 'Kitchen Printer (KOT)';
                const btnLabel = addr
                  ? (role === 'cashier' ? 'Change Cashier Printer' : 'Change Kitchen Printer')
                  : (role === 'cashier' ? 'Select Cashier Printer' : 'Select Kitchen Printer');
                return (
                  <View key={role} style={styles.fieldGroup}>
                    <Text style={styles.label}>{label}</Text>
                    {addr ? (
                      <Text style={{ color: Colors.success, fontSize: FontSize.sm, marginBottom: Spacing.sm }}>
                        {addr}
                      </Text>
                    ) : null}
                    <TouchableOpacity
                      style={styles.platformBtn}
                      onPress={() => handleScanForRole(role)}
                      disabled={scanningBt}
                      activeOpacity={0.7}
                    >
                      {isScanning ? (
                        <ActivityIndicator color={Colors.white} size="small" />
                      ) : (
                        <>
                          <MaterialIcons name="bluetooth-searching" size={20} color={Colors.white} />
                          <Text style={styles.platformBtnText}>{btnLabel}</Text>
                        </>
                      )}
                    </TouchableOpacity>
                    {btDevices.length > 0 && selectingRole === role && (
                      <View style={{ marginTop: Spacing.sm }}>
                        {btDevices.map(device => (
                          <TouchableOpacity
                            key={device.address}
                            style={styles.printerItem}
                            onPress={() => handleConnectForRole(device, role)}
                            activeOpacity={0.7}
                          >
                            <MaterialIcons name="print" size={20} color={Colors.primary} />
                            <View style={{ flex: 1, marginLeft: Spacing.sm }}>
                              <Text style={{ color: Colors.text, fontSize: FontSize.md, fontWeight: '600' }}>{device.name}</Text>
                              <Text style={{ color: Colors.textMuted, fontSize: FontSize.sm }}>{device.address}</Text>
                            </View>
                            <MaterialIcons name="chevron-right" size={20} color={Colors.textSecondary} />
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}
                  </View>
                );
              })}
            </>
          )}

          <View style={[styles.fieldGroup, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Auto-Print KOT</Text>
              <Text style={[styles.hint, { marginTop: 0 }]}>Automatically print KOT on new order</Text>
            </View>
            <Switch
              value={kotAutoPrint}
              onValueChange={setKotAutoPrint}
              trackColor={{ false: Colors.border, true: Colors.success + '60' }}
              thumbColor={kotAutoPrint ? Colors.success : Colors.textMuted}
            />
          </View>
          <TouchableOpacity style={[styles.secSaveBtn, { alignSelf: 'stretch' }]} onPress={savePrinter} disabled={savingPrinter} activeOpacity={0.8}>
            {savingPrinter ? <ActivityIndicator size="small" color={Colors.white} /> : (
              <>
                <MaterialIcons name="check" size={18} color={Colors.white} />
                <Text style={styles.secSaveText}>Save Printer Settings</Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        {/* Receipt Section */}
        <Text style={styles.sectionHeader}>Receipt</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Footer Text</Text>
            <TextInput
              style={[styles.input, styles.multilineInput, !ed('receipt') && styles.inputRO]}
              editable={ed('receipt')}
              value={footerText}
              onChangeText={setFooterText}
              placeholder="Thank you! Visit again!"
              placeholderTextColor={Colors.textMuted}
              multiline
              numberOfLines={2}
              maxLength={200}
            />
          </View>
          {renderSecActions('receipt')}
        </View>

        {/* Bluetooth Printer Section — single mode only; dual mode uses inline selectors above */}
        {printerMode === 'single' && <Text style={styles.sectionHeader}>Bluetooth Printer</Text>}
        {printerMode === 'single' && <View style={styles.section}>
          {connectedPrinter ? (
            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Connected Printer</Text>
              <Text style={{ color: Colors.success, fontSize: FontSize.md, marginBottom: Spacing.md }}>{connectedPrinter}</Text>
            </View>
          ) : null}
          <TouchableOpacity
            style={styles.platformBtn}
            onPress={handleScanPrinters}
            disabled={scanningBt}
            activeOpacity={0.7}
          >
            {scanningBt ? (
              <ActivityIndicator color={Colors.white} size="small" />
            ) : (
              <>
                <MaterialIcons name="bluetooth-searching" size={20} color={Colors.white} />
                <Text style={styles.platformBtnText}>
                  {connectedPrinter ? 'Change Printer' : 'Select Printer'}
                </Text>
              </>
            )}
          </TouchableOpacity>
          {btDevices.length > 0 && (
            <View style={{ marginTop: Spacing.md }}>
              <Text style={styles.label}>Select Your Printer</Text>
              {btDevices.map((device) => (
                <TouchableOpacity
                  key={device.address}
                  style={styles.printerItem}
                  onPress={() => handleConnectPrinter(device)}
                  activeOpacity={0.7}
                >
                  <MaterialIcons name="print" size={20} color={Colors.primary} />
                  <View style={{ flex: 1, marginLeft: Spacing.sm }}>
                    <Text style={{ color: Colors.text, fontSize: FontSize.md, fontWeight: '600' }}>{device.name}</Text>
                    <Text style={{ color: Colors.textMuted, fontSize: FontSize.sm }}>{device.address}</Text>
                  </View>
                  <MaterialIcons name="chevron-right" size={20} color={Colors.textSecondary} />
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>}

        {/* Kitchen PIN Section */}
        <Text style={styles.sectionHeader} onLayout={e => { kitchenY.current = e.nativeEvent.layout.y; }}>Kitchen Display</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Kitchen PIN</Text>
            {hasKitchenPin && !pinEditing ? (
              <View style={styles.pinRow}>
                <View style={styles.pinSetBox}>
                  <MaterialIcons name="lock" size={18} color={Colors.success} />
                  <Text style={styles.pinDots}>••••</Text>
                  <Text style={styles.pinSetText}>PIN is set</Text>
                </View>
                <TouchableOpacity style={styles.pinBtn} onPress={() => setPinEditing(true)} activeOpacity={0.8}>
                  <MaterialIcons name="edit" size={16} color={Colors.white} />
                  <Text style={styles.pinBtnText}>Change</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <View style={styles.pinRow}>
                  <View style={styles.pinInputWrap}>
                    <TextInput
                      style={[styles.input, styles.pinInput, showPin && kitchenPin ? { letterSpacing: 4 } : null]}
                      value={kitchenPin}
                      onChangeText={v => setKitchenPin(v.replace(/\D/g, '').slice(0, 6))}
                      placeholder={hasKitchenPin ? 'Enter new PIN' : '4–6 digit PIN'}
                      placeholderTextColor={Colors.textMuted}
                      keyboardType="number-pad"
                      maxLength={6}
                      secureTextEntry={!showPin}
                      autoFocus={pinEditing}
                      onFocus={scrollToKitchenPin}
                    />
                    <TouchableOpacity style={styles.pinEye} onPress={() => setShowPin(v => !v)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      <MaterialIcons name={showPin ? 'visibility-off' : 'visibility'} size={20} color={Colors.textSecondary} />
                    </TouchableOpacity>
                  </View>
                  <TouchableOpacity
                    style={[styles.pinBtn, (!kitchenPin || savingPin) && { opacity: 0.5 }]}
                    onPress={handleSaveKitchenPin}
                    disabled={!kitchenPin || savingPin}
                    activeOpacity={0.8}
                  >
                    {savingPin ? <ActivityIndicator size="small" color={Colors.white} /> : (
                      <>
                        <MaterialIcons name="check" size={16} color={Colors.white} />
                        <Text style={styles.pinBtnText}>Save</Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
                {hasKitchenPin ? (
                  <TouchableOpacity onPress={cancelPinEdit} style={{ alignSelf: 'flex-start', marginTop: Spacing.xs }}>
                    <Text style={styles.pinCancel}>Cancel, keep current PIN</Text>
                  </TouchableOpacity>
                ) : null}
              </>
            )}
            <Text style={styles.hint}>
              Kitchen staff enter this PIN to access the Kitchen Display (KDS). For security the saved PIN is stored encrypted and cannot be shown. Use Change to set a new one.
            </Text>
          </View>
        </View>

        {/* Account / Device Management */}
        <Text style={styles.sectionHeader}>Account</Text>
        <View style={styles.section}>
          <TouchableOpacity
            style={styles.navRow}
            onPress={() => navigation.navigate('TrustedDevices' as any)}
            activeOpacity={0.8}
          >
            <View style={styles.navRowLeft}>
              <View style={[styles.navRowIcon, { backgroundColor: Colors.primaryBg }]}>
                <MaterialIcons name="devices" size={22} color={Colors.primary} />
              </View>
              <View>
                <Text style={styles.navRowTitle}>Trusted Devices</Text>
                <Text style={styles.navRowSub}>Manage devices with saved login sessions</Text>
              </View>
            </View>
            <MaterialIcons name="chevron-right" size={22} color={Colors.textMuted} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.navRow}
            onPress={() => navigation.navigate('ChangePassword' as any)}
            activeOpacity={0.8}
          >
            <View style={styles.navRowLeft}>
              <View style={[styles.navRowIcon, { backgroundColor: Colors.primaryBg }]}>
                <MaterialIcons name="lock-outline" size={22} color={Colors.primary} />
              </View>
              <View>
                <Text style={styles.navRowTitle}>Change Password</Text>
                <Text style={styles.navRowSub}>Change your admin sign-in password</Text>
              </View>
            </View>
            <MaterialIcons name="chevron-right" size={22} color={Colors.textMuted} />
          </TouchableOpacity>
        </View>

        {/* Waiter Management */}
        <Text style={styles.sectionHeader}>Waiter Management</Text>
        <View style={styles.section}>
          <TouchableOpacity
            style={styles.navRow}
            onPress={() => navigation.navigate('WaiterManagement' as any)}
            activeOpacity={0.8}
          >
            <View style={styles.navRowLeft}>
              <View style={[styles.navRowIcon, { backgroundColor: Colors.primaryBg }]}>
                <MaterialIcons name="room-service" size={22} color={Colors.primary} />
              </View>
              <View>
                <Text style={styles.navRowTitle}>Manage Waiters</Text>
                <Text style={styles.navRowSub}>Add, edit, remove waiter accounts</Text>
              </View>
            </View>
            <MaterialIcons name="chevron-right" size={22} color={Colors.textMuted} />
          </TouchableOpacity>
        </View>

        {/* Cashier Management */}
        <Text style={styles.sectionHeader}>Cashier Management</Text>
        <View style={styles.section}>
          <TouchableOpacity
            style={styles.navRow}
            onPress={() => navigation.navigate('CashierManagement' as any)}
            activeOpacity={0.8}
          >
            <View style={styles.navRowLeft}>
              <View style={[styles.navRowIcon, { backgroundColor: Colors.primaryBg }]}>
                <MaterialIcons name="point-of-sale" size={22} color={Colors.primary} />
              </View>
              <View>
                <Text style={styles.navRowTitle}>Manage Cashiers</Text>
                <Text style={styles.navRowSub}>Add, edit, remove cashier accounts</Text>
              </View>
            </View>
            <MaterialIcons name="chevron-right" size={22} color={Colors.textMuted} />
          </TouchableOpacity>
        </View>

        {/* Loyalty Program */}
        <Text style={styles.sectionHeader}>Loyalty Program</Text>
        <View style={styles.section}>
          <TouchableOpacity
            style={styles.navRow}
            onPress={() => navigation.navigate('LoyaltyProgram' as any)}
            activeOpacity={0.8}
          >
            <View style={styles.navRowLeft}>
              <View style={[styles.navRowIcon, { backgroundColor: Colors.primaryBg }]}>
                <MaterialIcons name="card-giftcard" size={22} color={Colors.primary} />
              </View>
              <View>
                <Text style={styles.navRowTitle}>Loyalty Program</Text>
                <Text style={styles.navRowSub}>Manage customer points &amp; rewards</Text>
              </View>
            </View>
            <MaterialIcons name="chevron-right" size={22} color={Colors.textMuted} />
          </TouchableOpacity>
        </View>

        {/* Subscription Status */}
        {subscriptionInfo && (
          <>
            <Text style={styles.sectionHeader}>Subscription</Text>
            <View style={styles.section}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.sm }}>
                <Text style={[styles.label, { marginBottom: 0 }]}>Plan</Text>
                <Text style={{ fontSize: FontSize.md, fontWeight: '800', color: Colors.primary, textTransform: 'capitalize' }}>
                  {subscriptionInfo.subscriptionType || 'Trial'}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.sm }}>
                <Text style={[styles.label, { marginBottom: 0 }]}>Status</Text>
                <Text style={{ fontSize: FontSize.md, fontWeight: '700', color: subscriptionInfo.isExpired ? Colors.danger : Colors.success, textTransform: 'capitalize' }}>
                  {subscriptionInfo.subscriptionStatus}
                </Text>
              </View>
              {subscriptionInfo.daysRemaining > 0 && (
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.sm }}>
                  <Text style={[styles.label, { marginBottom: 0 }]}>Days Remaining</Text>
                  <Text style={{ fontSize: FontSize.md, fontWeight: '700', color: subscriptionInfo.daysRemaining <= 7 ? Colors.danger : Colors.text }}>
                    {subscriptionInfo.daysRemaining}
                  </Text>
                </View>
              )}
              {subscriptionInfo.subscriptionEndDate && (
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[styles.label, { marginBottom: 0 }]}>Expires</Text>
                  <Text style={{ fontSize: FontSize.sm, color: Colors.textMuted }}>
                    {new Date(subscriptionInfo.subscriptionEndDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                  </Text>
                </View>
              )}
              {subscriptionInfo.trialEndDate && !subscriptionInfo.subscriptionEndDate && (
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[styles.label, { marginBottom: 0 }]}>Trial Ends</Text>
                  <Text style={{ fontSize: FontSize.sm, color: Colors.textMuted }}>
                    {new Date(subscriptionInfo.trialEndDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                  </Text>
                </View>
              )}
            </View>
          </>
        )}

        {/* Feature Flags */}
        {settings.features && (
          <>
            <Text style={styles.sectionHeader}>Enabled Features</Text>
            <View style={styles.section}>
              {Object.entries(settings.features).map(([key, enabled]) => (
                <View
                  key={key}
                  style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: Spacing.xs }}
                >
                  <Text style={{ fontSize: FontSize.sm, color: Colors.text, textTransform: 'capitalize' }}>
                    {key.replace(/([A-Z])/g, ' $1').trim()}
                  </Text>
                  <View style={[
                    { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
                    enabled ? { backgroundColor: Colors.successBg } : { backgroundColor: Colors.background },
                  ]}>
                    <Text style={{ fontSize: FontSize.xs, fontWeight: '700', color: enabled ? Colors.success : Colors.textMuted }}>
                      {enabled ? 'ON' : 'OFF'}
                    </Text>
                  </View>
                </View>
              ))}
              <Text style={[styles.hint, { marginTop: Spacing.sm }]}>Feature flags are managed by your service provider.</Text>
            </View>
          </>
        )}

        {/* Online Delivery */}
        <Text style={styles.sectionHeader}>Online Delivery</Text>
        <View style={styles.section}>
          <TouchableOpacity
            style={styles.navRow}
            onPress={() => navigation.navigate('AggregatorConfig' as any)}
            activeOpacity={0.8}
          >
            <View style={styles.navRowLeft}>
              <View style={[styles.navRowIcon, { backgroundColor: Colors.primaryBg }]}>
                <MaterialIcons name="delivery-dining" size={22} color={Colors.primary} />
              </View>
              <View>
                <Text style={styles.navRowTitle}>Swiggy &amp; Zomato Config</Text>
                <Text style={styles.navRowSub}>API keys, enable/disable, menu sync</Text>
              </View>
            </View>
            <MaterialIcons name="chevron-right" size={22} color={Colors.textMuted} />
          </TouchableOpacity>
        </View>

        {/* Restaurant Tools Section */}
        <View style={styles.seedSection}>
          <Text style={styles.sectionHeader}>Restaurant Tools</Text>
          <View style={styles.section}>
            {[
              { label: 'Table Layout',      sub: 'Manage floor map & table status',    icon: 'table-restaurant'      as const, nav: 'TableLayout'     as const },
              { label: 'Reservations',      sub: 'View & manage table bookings',       icon: 'event-available'       as const, nav: 'Reservations'    as const },
              { label: 'Expenses & P&L',    sub: 'Track costs and profit/loss',        icon: 'account-balance-wallet' as const, nav: 'Expenses'       as const },
              { label: 'QR Ordering Menu',  sub: 'Generate QR codes for tables',       icon: 'qr-code'               as const, nav: 'QRMenu'          as const },
              { label: 'Coupons',               sub: 'Create & manage discount codes',    icon: 'local-offer'             as const, nav: 'Coupons'                  as const },
              { label: 'Gift Vouchers',         sub: 'Issue & redeem gift vouchers',      icon: 'card-giftcard'           as const, nav: 'GiftVouchers'             as const },
              { label: 'Payment Settings',      sub: 'Gateways, transactions & refunds',  icon: 'credit-card'             as const, nav: 'PaymentSettings'         as const },
              { label: 'WhatsApp Receipts',     sub: 'Auto-send receipts via WhatsApp',   icon: 'message'                 as const, nav: 'WhatsAppReceipts'        as const },
              // Tally Accounting hidden: Direct Sync needs the desktop Tally Bridge connector, which is not
              // available yet — jobs would stay Pending forever. Screen + route kept (nav: 'TallyConfig').
              { label: 'Modifier Groups',       sub: 'Add-ons, spice levels & combos',    icon: 'tune'                    as const, nav: 'ModifierGroups'          as const },
              { label: 'Campaigns',             sub: 'WhatsApp & SMS marketing',          icon: 'campaign'                as const, nav: 'Campaigns'              as const },
              { label: 'Audit Logs',            sub: 'Staff activity & security trail',   icon: 'security'                as const, nav: 'AuditLogs'              as const },
              { label: 'Branch Admin',          sub: 'Multi-branch management',           icon: 'account-tree'            as const, nav: 'BranchAdmin'            as const },
            ].map((item) => (
              <TouchableOpacity
                key={item.nav}
                style={styles.toolRow}
                onPress={() => navigation.navigate(item.nav as any)}
                activeOpacity={0.7}
              >
                <View style={styles.toolIconWrap}>
                  <MaterialIcons name={item.icon} size={22} color={Colors.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.toolLabel}>{item.label}</Text>
                  <Text style={styles.toolSub}>{item.sub}</Text>
                </View>
                <MaterialIcons name="chevron-right" size={22} color={Colors.textMuted} />
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Purchase & Stock — supplier → order → receive → bill → pay, in that order.
            Hidden when the hotel's plan has the feature off (the backend would answer 403). */}
        {(() => {
          const supply = flags.supplyChain !== false;   // backend default: ON
          const items = [
            { label: 'Vendors',            sub: 'Your suppliers & how much you owe',  icon: 'store'                  as const, nav: 'Vendors',               show: supply },
            { label: 'Purchase Orders',    sub: 'Order stock from a vendor',          icon: 'shopping-bag'           as const, nav: 'PurchaseOrders',        show: supply },
            { label: 'Receive Goods',      sub: 'Record delivery, adds to stock',    icon: 'inventory'              as const, nav: 'GoodsReceive',          show: supply },
            { label: 'Purchase Invoices',  sub: "Vendor bills you have to pay",       icon: 'receipt-long'           as const, nav: 'PurchaseInvoices',      show: supply },
            { label: 'Vendor Ledger',      sub: 'Pay vendors & see balances',         icon: 'account-balance-wallet' as const, nav: 'VendorLedger',          show: supply },
            { label: 'Waste Log',          sub: 'Record spoiled / wasted stock',      icon: 'delete-outline'         as const, nav: 'WasteLog',              show: !!flags.waste },
            { label: 'Stock Intelligence', sub: 'Waste, costs, vendor & movement',    icon: 'analytics'              as const, nav: 'InventoryIntelligence', show: supply || !!flags.ingredients },
          ].filter(i => i.show);
          if (items.length === 0) return null;
          return (
            <View style={styles.seedSection}>
              <Text style={styles.sectionHeader}>Purchase & Stock</Text>
              <View style={styles.section}>
                {items.map((item) => (
                  <TouchableOpacity
                    key={item.nav}
                    style={styles.toolRow}
                    onPress={() => navigation.navigate(item.nav as any)}
                    activeOpacity={0.7}
                  >
                    <View style={styles.toolIconWrap}>
                      <MaterialIcons name={item.icon} size={22} color={Colors.primary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.toolLabel}>{item.label}</Text>
                      <Text style={styles.toolSub}>{item.sub}</Text>
                    </View>
                    <MaterialIcons name="chevron-right" size={22} color={Colors.textMuted} />
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          );
        })()}

        {/* Platform Section */}
        <View style={styles.seedSection}>
          <Text style={styles.sectionHeader}>Support</Text>
          <View style={styles.section}>
            <TouchableOpacity
              style={styles.supportBtn}
              onPress={() => navigation.navigate('Support')}
              activeOpacity={0.7}
            >
              <MaterialIcons name="support-agent" size={20} color={Colors.info} />
              <Text style={styles.supportBtnText}>Customer Support / Raise Ticket</Text>
              <MaterialIcons name="chevron-right" size={20} color={Colors.info} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Kiosk Device Lock */}
        <View style={[styles.seedSection, { marginTop: Spacing.sm }]}>
          <View style={styles.section}>
            <Text style={styles.sectionHeader}>Kiosk Device</Text>
            <Text style={[styles.label, { marginBottom: Spacing.sm, color: Colors.textMuted }]}>
              {kioskLockedId
                ? `This device is locked to serve customers for this hotel. Staff login/logout will not change the customer menu.`
                : `Lock this device so the customer menu always shows this hotel, even if staff from another hotel log in.`}
            </Text>
            {kioskLockedId ? (
              <TouchableOpacity
                style={[styles.logoutBtn, { backgroundColor: Colors.warning }]}
                onPress={() =>
                  showAlert(
                    'Release Kiosk Lock',
                    'Customer menu will fall back to whoever is logged in. Release the lock?',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Release',
                        style: 'destructive',
                        onPress: async () => {
                          await clearKioskHotelId();
                          setKioskLockedId(null);
                          showAlert('Done', 'Kiosk lock released.');
                        },
                      },
                    ],
                  )
                }
                activeOpacity={0.7}
              >
                <MaterialIcons name="lock-open" size={20} color={Colors.white} />
                <Text style={styles.logoutBtnText}>Release Kiosk Lock</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.logoutBtn, { backgroundColor: Colors.info }]}
                onPress={() =>
                  showAlert(
                    'Lock as Kiosk Device',
                    'The customer menu on this device will always show this hotel\'s menu. Staff login from any hotel will not change it. Continue?',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Lock',
                        onPress: async () => {
                          const id = await getStoredHotelId();
                          if (!id) { showAlert('Error', 'No hotel found. Log in as admin first.'); return; }
                          await setKioskHotelId(id);
                          setKioskLockedId(id);
                          showAlert('Locked', 'This device is now locked as a kiosk for this hotel.');
                        },
                      },
                    ],
                  )
                }
                activeOpacity={0.7}
              >
                <MaterialIcons name="lock" size={20} color={Colors.white} />
                <Text style={styles.logoutBtnText}>Lock as Kiosk Device</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* Logout */}
        <View style={[styles.seedSection, { marginTop: Spacing.sm }]}>
          <View style={styles.section}>
            <TouchableOpacity
              style={styles.logoutBtn}
              onPress={() =>
                showAlert('Logout', 'Are you sure you want to logout?', [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Logout',
                    style: 'destructive',
                    onPress: async () => { clearCart(); await logout(); },
                  },
                ])
              }
              activeOpacity={0.7}
            >
              <MaterialIcons name="logout" size={20} color={Colors.white} />
              <Text style={styles.logoutBtnText}>Logout</Text>
            </TouchableOpacity>
          </View>
        </View>

      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  centered: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: Colors.textSecondary,
    marginTop: Spacing.md,
    fontSize: FontSize.md,
  },
  header: {
    backgroundColor: Colors.surface,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xxl,
    paddingBottom: Spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  headerTitle: {
    fontSize: FontSize.xxl,
    fontWeight: 'bold',
    color: Colors.text,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: Spacing.lg,
  },
  sectionHeader: {
    fontSize: FontSize.lg,
    fontWeight: 'bold',
    color: Colors.primary,
    marginTop: Spacing.lg,
    marginBottom: Spacing.sm,
  },
  section: {
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.md,
    padding: Spacing.lg,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  fieldGroup: {
    marginBottom: Spacing.lg,
  },
  label: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    fontWeight: '600',
    marginBottom: Spacing.xs,
  },
  input: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 2,
    color: Colors.text,
    fontSize: FontSize.md,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  multilineInput: {
    minHeight: 60,
    textAlignVertical: 'top',
  },
  inputRO: { backgroundColor: Colors.background, color: Colors.textSecondary },
  secActions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xs },
  secEditBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: Spacing.xs,
    borderWidth: 1, borderColor: Colors.primary, borderRadius: BorderRadius.sm, paddingVertical: Spacing.sm,
  },
  secEditText: { color: Colors.primary, fontWeight: '700', fontSize: FontSize.sm },
  secCancelBtn: {
    flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: BorderRadius.sm,
    borderWidth: 1, borderColor: Colors.border, paddingVertical: Spacing.sm + 2, backgroundColor: Colors.surface,
  },
  secCancelText: { color: Colors.textSecondary, fontWeight: '700', fontSize: FontSize.sm },
  secSaveBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: Spacing.xs,
    backgroundColor: Colors.primary, borderRadius: BorderRadius.sm, paddingVertical: Spacing.sm + 2,
  },
  secSaveText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.sm },
  lockedBox: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, backgroundColor: Colors.background,
    borderRadius: BorderRadius.sm, borderWidth: 1, borderColor: Colors.border,
    paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm + 2,
  },
  lockedText: { flex: 1, fontSize: FontSize.md, color: Colors.textSecondary, letterSpacing: 0.5 },
  lockedChip: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary },
  lockNote: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 6, backgroundColor: Colors.infoBg,
    borderRadius: BorderRadius.sm, padding: Spacing.sm, marginBottom: Spacing.sm,
  },
  lockNoteText: { flex: 1, fontSize: FontSize.xs, color: Colors.info, lineHeight: 16 },
  pinRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  pinSetBox: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    backgroundColor: Colors.surface, borderRadius: BorderRadius.sm, borderWidth: 1, borderColor: Colors.border,
    paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm + 2,
  },
  pinDots: { fontSize: FontSize.lg, color: Colors.text, letterSpacing: 2 },
  pinSetText: { fontSize: FontSize.sm, color: Colors.success, fontWeight: '600' },
  pinInputWrap: { flex: 1, justifyContent: 'center' },
  pinInput: { paddingRight: 44 },
  pinEye: { position: 'absolute', right: Spacing.md },
  pinBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: Colors.primary,
    borderRadius: BorderRadius.sm, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm + 2, minWidth: 84, justifyContent: 'center',
  },
  pinBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.sm },
  pinCancel: { color: Colors.textSecondary, fontSize: FontSize.sm, fontWeight: '600' },
  hint: {
    fontSize: FontSize.xs,
    color: Colors.textMuted,
    marginTop: Spacing.xs,
    fontStyle: 'italic',
  },
  toggleRow: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  toggleOption: {
    flex: 1,
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.sm,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: Colors.border,
    minHeight: 68,
  },
  toggleOptionActive: {
    borderColor: Colors.primary,
    backgroundColor: Colors.primaryBg,
  },
  toggleEmoji: {
    fontSize: 22,
    marginBottom: 3,
  },
  toggleText: {
    fontSize: FontSize.md,
    color: Colors.textSecondary,
    fontWeight: '600',
    textAlign: 'center',
  },
  toggleTextActive: {
    color: Colors.primary,
    fontWeight: 'bold',
  },
  saveButton: {
    backgroundColor: Colors.primary,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.lg,
    alignItems: 'center',
    marginTop: Spacing.xxl,
  },
  saveButtonText: {
    color: Colors.white,
    fontSize: FontSize.lg,
    fontWeight: 'bold',
    letterSpacing: 0.5,
  },
  printerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    marginBottom: Spacing.sm,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  logoutBtn: {
    backgroundColor: Colors.danger,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  logoutBtnText: {
    color: Colors.white,
    fontSize: FontSize.lg,
    fontWeight: 'bold',
  },
  seedSection: {
    marginTop: Spacing.lg,
  },
  seedDescription: {
    fontSize: FontSize.md,
    color: Colors.textSecondary,
    marginBottom: Spacing.lg,
    lineHeight: 20,
  },
  seedButton: {
    backgroundColor: Colors.warning,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    alignItems: 'center',
  },
  seedButtonText: {
    color: Colors.white,
    fontSize: FontSize.lg,
    fontWeight: 'bold',
  },
  platformBtn: {
    backgroundColor: Colors.primary,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Spacing.sm,
    marginBottom: Spacing.md,
  },
  platformBtnText: {
    color: Colors.white,
    fontSize: FontSize.lg,
    fontWeight: 'bold',
  },
  supportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    gap: Spacing.sm,
    borderWidth: 1,
    borderColor: Colors.info,
  },
  supportBtnText: {
    flex: 1,
    color: Colors.info,
    fontSize: FontSize.md,
    fontWeight: '600',
  },
  toolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderLight,
    gap: Spacing.md,
  },
  toolIconWrap: {
    width: 40,
    height: 40,
    borderRadius: BorderRadius.sm,
    backgroundColor: Colors.primaryBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolLabel: {
    fontSize: FontSize.md,
    fontWeight: '700',
    color: Colors.text,
  },
  toolSub: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  roleImgRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginBottom: Spacing.md },
  roleImgThumb: {
    width: 60, height: 60, borderRadius: BorderRadius.md,
    backgroundColor: Colors.primaryBg, borderWidth: 1.5, borderColor: Colors.primary + '30',
    alignItems: 'center', justifyContent: 'center', position: 'relative',
  },
  roleImgPreview: { width: 60, height: 60, borderRadius: BorderRadius.md },
  roleImgEditBadge: {
    position: 'absolute', bottom: -4, right: -4,
    width: 20, height: 20, borderRadius: 10,
    backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: Colors.surface,
  },
  roleImgLabel: { fontSize: FontSize.md, fontWeight: '700', color: Colors.text },
  roleImgSub: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },

  navRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: Spacing.md,
  },
  navRowLeft: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, flex: 1 },
  navRowIcon: {
    width: 44, height: 44, borderRadius: 12,
    alignItems: 'center', justifyContent: 'center',
  },
  navRowTitle: { fontSize: FontSize.md, fontWeight: '700', color: Colors.text },
  navRowSub:   { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
});

export default SettingsScreen;
