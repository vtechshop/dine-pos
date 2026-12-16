import React, { useState, useEffect } from 'react';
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
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Colors, Spacing, FontSize, BorderRadius } from '../utils/constants';
import { useSettings } from '../context/SettingsContext';
import { useCart } from '../context/CartContext';
import { registerHotel, clearApiUrlCache, seedData, uploadImage, getSubscriptionInfo, getKioskHotelId, setKioskHotelId, clearKioskHotelId, getStoredHotelId } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { RootStackParamList } from '../types';
import { getPairedDevices, connectPrinter, BluetoothDevice, BT_PERMISSION_DENIED } from '../utils/bluetoothPrint';

const API_URL_STORAGE_KEY = '@hotel_pos_api_base_url';
const BT_PRINTER_KEY = '@hotel_pos_bt_printer';
const BT_PRINTER_ADDRESS_KEY = '@hotel_pos_bt_printer_address';

const SettingsScreen: React.FC = () => {
  const { settings, saveSettings, loading } = useSettings();
  const { logout } = useAuth();
  const { clearCart } = useCart();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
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
  const [apiBaseUrl, setApiBaseUrl]       = useState('');

  const [saving, setSaving]           = useState(false);
  const [registering, setRegistering] = useState(false);
  const [hasKitchenPin, setHasKitchenPin] = useState(false);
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
  const [seeding, setSeeding] = useState(false);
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
  }, [settings]);

  // Load subscription info once on mount
  useEffect(() => {
    getSubscriptionInfo().then(setSubscriptionInfo).catch(() => {});
  }, []);

  // Load stored API base URL and printer
  useEffect(() => {
    const loadStored = async () => {
      try {
        const storedUrl = await AsyncStorage.getItem(API_URL_STORAGE_KEY);
        if (storedUrl) setApiBaseUrl(storedUrl);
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

  const handleSeedDemoData = async () => {
    showAlert(
      'Load Demo Data',
      'This will add 7 categories and 21 sample dishes to your menu. Safe to run — skips if data already exists.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Load Data',
          onPress: async () => {
            setSeeding(true);
            try {
              const result: any = await seedData();
              if (result.alreadySeeded) {
                showAlert('Already Loaded', 'Demo data is already in your menu.');
              } else {
                showAlert('Done!', `${result.data?.categories} categories and ${result.data?.products} dishes added to your menu.`);
              }
            } catch (e: any) {
              showAlert('Error', e.message || 'Failed to load demo data');
            } finally {
              setSeeding(false);
            }
          },
        },
      ]
    );
  };

  const handleSave = async () => {
    const taxNum = parseFloat(defaultTaxPercent);
    if (isNaN(taxNum) || taxNum < 0 || taxNum > 100) {
      showAlert('Validation Error', 'Tax percent must be between 0 and 100');
      return;
    }

    try {
      setSaving(true);

      // Save API URL to AsyncStorage
      if (apiBaseUrl.trim()) {
        await AsyncStorage.setItem(API_URL_STORAGE_KEY, apiBaseUrl.trim());
        clearApiUrlCache();
      }

      // Save settings to backend
      await saveSettings({
        hotelName: hotelName.trim(),
        ownerName: ownerName.trim(),
        businessType,
        address: address.trim(),
        phone: phone.trim(),
        email: email.trim(),
        fssaiNumber: fssaiNumber.trim(),
        gstNumber: gstNumber.trim(),
        panNumber: panNumber.trim(),
        bankName: bankName.trim(),
        bankAccountHolder: bankAccountHolder.trim(),
        bankAccountNumber: bankAccountNumber.trim(),
        bankIfscCode: bankIfscCode.trim().toUpperCase(),
        upiId: upiId.trim(),
        defaultTaxPercent: taxNum,
        currencySymbol: currencySymbol.trim() || '₹',
        qrGuestTimeoutMinutes: qrGuestTimeout ? parseInt(qrGuestTimeout) : undefined,
        printerWidth,
        printerMode,
        kitchenPrinterAddress: kitchenPrinterAddress.trim(),
        cashierPrinterAddress: cashierPrinterAddress.trim(),
        kotAutoPrint,
        footerText: footerText.trim(),
        ...(kitchenPin.trim() ? { kitchenPin: kitchenPin.trim() } : {}),
      });

      showAlert('Success', 'Settings saved successfully');
    } catch (error: any) {
      showAlert('Error', error.message || 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };


  const handleRegisterOnPlatform = async () => {
    if (!settings.phone?.trim()) {
      showAlert('Required', 'Please save your phone number first before registering');
      return;
    }
    if (!settings.fssaiNumber?.trim()) {
      showAlert('Required', 'FSSAI number is required for platform registration');
      return;
    }
    setRegistering(true);
    try {
      await registerHotel({
        hotelName: settings.hotelName,
        ownerName: settings.ownerName,
        businessType: settings.businessType,
        phone: settings.phone,
        email: settings.email,
        address: settings.address,
        fssaiNumber: settings.fssaiNumber,
        gstNumber: settings.gstNumber,
        panNumber: settings.panNumber,
        bankName: settings.bankName,
        bankAccountHolder: settings.bankAccountHolder,
        bankAccountNumber: settings.bankAccountNumber,
        bankIfscCode: settings.bankIfscCode,
        upiId: settings.upiId,
      });
      showAlert('Submitted!', 'Your hotel has been registered on the platform. Awaiting super admin approval.');
    } catch (error: any) {
      if (error.message?.includes('already registered')) {
        showAlert('Already Registered', 'This hotel is already registered on the platform.');
      } else {
        showAlert('Error', error.message || 'Registration failed');
      }
    } finally {
      setRegistering(false);
    }
  };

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
        style={styles.scrollView}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: Spacing.xxl * 3 + bottom }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Hotel Branding */}
        <Text style={styles.sectionHeader}>Hotel Branding</Text>
        <View style={styles.section}>
          <Text style={[styles.label, { marginBottom: Spacing.md }]}>
            Hotel Logo — shown in the header of the role select screen.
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
            Tap a card to change its image. Shown on the login role selector screen.
          </Text>
          {([
            { role: 'customer' as const, label: 'Customer',       emoji: '👤' },
            { role: 'admin'    as const, label: 'Business Admin',  emoji: '👨‍💼' },
            { role: 'staff'    as const, label: 'Staff Login',     emoji: '👥' },
          ]).map(({ role, label, emoji }) => (
            <View key={role} style={styles.roleImgRow}>
              <TouchableOpacity style={styles.roleImgThumb} onPress={uploadingRoleImg === role ? undefined : () => pickRoleImage(role)} activeOpacity={0.8}>
                {uploadingRoleImg === role ? (
                  <ActivityIndicator size="small" color={Colors.primary} />
                ) : roleImgs[role] ? (
                  <Image source={{ uri: roleImgs[role] }} style={styles.roleImgPreview} resizeMode="cover" />
                ) : (
                  <Text style={{ fontSize: 28 }}>{emoji}</Text>
                )}
                <View style={styles.roleImgEditBadge}>
                  <MaterialIcons name={uploadingRoleImg === role ? 'hourglass-empty' : 'edit'} size={11} color={Colors.white} />
                </View>
              </TouchableOpacity>
              <View style={{ flex: 1 }}>
                <Text style={styles.roleImgLabel}>{label}</Text>
                <Text style={styles.roleImgSub}>{roleImgs[role] ? 'Custom image set' : 'Using default emoji'}</Text>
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
        <Text style={styles.sectionHeader}>Hotel Information</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Hotel Name</Text>
            <TextInput
              style={styles.input}
              value={hotelName}
              onChangeText={setHotelName}
              placeholder="Enter hotel name"
              placeholderTextColor={Colors.textMuted}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Address</Text>
            <TextInput
              style={[styles.input, styles.multilineInput]}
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
              style={styles.input}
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
              style={styles.input}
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
              style={styles.input}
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
                >
                  <Text style={styles.toggleEmoji}>
                    {type === 'veg' ? '🌿' : type === 'non-veg' ? '🍗' : '🍽'}
                  </Text>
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
              style={styles.input}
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
              style={styles.input}
              value={qrGuestTimeout}
              onChangeText={v => setQrGuestTimeout(v.replace(/[^0-9]/g, ''))}
              placeholder="e.g. 60 (leave empty for default)"
              placeholderTextColor={Colors.textMuted}
              keyboardType="number-pad"
            />
          </View>
        </View>

        {/* Legal Section */}
        <Text style={styles.sectionHeader}>Legal & Licenses</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>FSSAI License Number</Text>
            <TextInput
              style={styles.input}
              value={fssaiNumber}
              onChangeText={setFssaiNumber}
              placeholder="14-digit FSSAI number"
              placeholderTextColor={Colors.textMuted}
              keyboardType="number-pad"
              maxLength={14}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>GST Number</Text>
            <TextInput
              style={styles.input}
              value={gstNumber}
              onChangeText={setGstNumber}
              placeholder="15-character GSTIN"
              placeholderTextColor={Colors.textMuted}
              autoCapitalize="characters"
              maxLength={15}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>PAN Number</Text>
            <TextInput
              style={styles.input}
              value={panNumber}
              onChangeText={setPanNumber}
              placeholder="10-character PAN"
              placeholderTextColor={Colors.textMuted}
              autoCapitalize="characters"
              maxLength={10}
            />
          </View>
        </View>

        {/* Bank Section */}
        <Text style={styles.sectionHeader}>Bank Details</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Bank Name</Text>
            <TextInput
              style={styles.input}
              value={bankName}
              onChangeText={setBankName}
              placeholder="e.g. State Bank of India"
              placeholderTextColor={Colors.textMuted}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Account Holder Name</Text>
            <TextInput
              style={styles.input}
              value={bankAccountHolder}
              onChangeText={setBankAccountHolder}
              placeholder="As per bank records"
              placeholderTextColor={Colors.textMuted}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Account Number</Text>
            <TextInput
              style={styles.input}
              value={bankAccountNumber}
              onChangeText={setBankAccountNumber}
              placeholder="Bank account number"
              placeholderTextColor={Colors.textMuted}
              keyboardType="number-pad"
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>IFSC Code</Text>
            <TextInput
              style={styles.input}
              value={bankIfscCode}
              onChangeText={setBankIfscCode}
              placeholder="e.g. SBIN0001234"
              placeholderTextColor={Colors.textMuted}
              autoCapitalize="characters"
              maxLength={11}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>UPI ID</Text>
            <TextInput
              style={styles.input}
              value={upiId}
              onChangeText={setUpiId}
              placeholder="e.g. 9876543210@upi"
              placeholderTextColor={Colors.textMuted}
              autoCapitalize="none"
              keyboardType="email-address"
            />
          </View>
        </View>

        {/* Tax Section */}
        <Text style={styles.sectionHeader}>Tax Configuration</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Default Tax Percent (%)</Text>
            <TextInput
              style={styles.input}
              value={defaultTaxPercent}
              onChangeText={setDefaultTaxPercent}
              placeholder="e.g. 5"
              placeholderTextColor={Colors.textMuted}
              keyboardType="decimal-pad"
            />
          </View>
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
        </View>

        {/* Receipt Section */}
        <Text style={styles.sectionHeader}>Receipt</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Footer Text</Text>
            <TextInput
              style={[styles.input, styles.multilineInput]}
              value={footerText}
              onChangeText={setFooterText}
              placeholder="Thank you! Visit again!"
              placeholderTextColor={Colors.textMuted}
              multiline
              numberOfLines={2}
            />
          </View>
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
        <Text style={styles.sectionHeader}>Kitchen Display</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Kitchen PIN</Text>
            <TextInput
              style={styles.input}
              value={kitchenPin}
              onChangeText={v => setKitchenPin(v.replace(/\D/g, '').slice(0, 6))}
              placeholder={hasKitchenPin ? 'PIN set — enter new PIN to change' : '4–6 digit PIN for kitchen staff'}
              placeholderTextColor={Colors.textMuted}
              keyboardType="number-pad"
              maxLength={6}
              secureTextEntry
            />
            <Text style={styles.hint}>
              Kitchen staff enter this PIN to access the Kitchen Display (KDS)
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
                <Text style={{ fontSize: 18 }}>📱</Text>
              </View>
              <View>
                <Text style={styles.navRowTitle}>Trusted Devices</Text>
                <Text style={styles.navRowSub}>Manage devices with saved login sessions</Text>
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
              <View style={[styles.navRowIcon, { backgroundColor: Colors.accentBg }]}>
                <Text style={{ fontSize: 18 }}>🛎️</Text>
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
              <View style={[styles.navRowIcon, { backgroundColor: Colors.infoBg }]}>
                <Text style={{ fontSize: 18 }}>💰</Text>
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
              <View style={[styles.navRowIcon, { backgroundColor: Colors.successBg }]}>
                <Text style={{ fontSize: 18 }}>🎁</Text>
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
              <View style={[styles.navRowIcon, { backgroundColor: '#FC801920' }]}>
                <Text style={{ fontSize: 18 }}>🚚</Text>
              </View>
              <View>
                <Text style={styles.navRowTitle}>Swiggy &amp; Zomato Config</Text>
                <Text style={styles.navRowSub}>API keys, enable/disable, menu sync</Text>
              </View>
            </View>
            <MaterialIcons name="chevron-right" size={22} color={Colors.textMuted} />
          </TouchableOpacity>
        </View>

        {/* API Section */}
        <Text style={styles.sectionHeader}>Server Connection</Text>
        <View style={styles.section}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>API Base URL</Text>
            <TextInput
              style={styles.input}
              value={apiBaseUrl}
              onChangeText={setApiBaseUrl}
              placeholder="http://192.168.1.100:5000/api"
              placeholderTextColor={Colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            <Text style={styles.hint}>
              Change requires app restart to take effect
            </Text>
          </View>
        </View>

        {/* Save button */}
        <TouchableOpacity
          style={styles.saveButton}
          onPress={handleSave}
          disabled={saving}
          activeOpacity={0.7}
        >
          {saving ? (
            <ActivityIndicator color={Colors.white} size="small" />
          ) : (
            <Text style={styles.saveButtonText}>Save Settings</Text>
          )}
        </TouchableOpacity>

        {/* Demo Data Section */}
        <View style={styles.seedSection}>
          <Text style={styles.sectionHeader}>Demo Data</Text>
          <View style={styles.section}>
            <Text style={styles.seedDescription}>
              Load 7 categories and 21 sample menu items to test your POS quickly. You can delete them later from Products.
            </Text>
            <TouchableOpacity
              style={[styles.platformBtn, { backgroundColor: Colors.warning }]}
              onPress={handleSeedDemoData}
              disabled={seeding}
              activeOpacity={0.7}
            >
              {seeding ? (
                <ActivityIndicator color={Colors.white} size="small" />
              ) : (
                <>
                  <MaterialIcons name="restaurant-menu" size={20} color={Colors.white} />
                  <Text style={styles.platformBtnText}>Load Demo Menu Data</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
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
              { label: 'Vendors',           sub: 'Manage suppliers & outstanding',     icon: 'store'                 as const, nav: 'Vendors'         as const },
              { label: 'Purchase Orders',   sub: 'Create and track POs',              icon: 'shopping-bag'           as const, nav: 'PurchaseOrders'  as const },
              { label: 'Receive Goods',     sub: 'Record stock receipts & GRNs',      icon: 'inventory'               as const, nav: 'GoodsReceive'    as const },
              { label: 'Vendor Ledger',         sub: 'Payments & outstanding balances',   icon: 'account-balance-wallet'  as const, nav: 'VendorLedger'             as const },
              { label: 'Stock Intelligence',    sub: 'Waste, costs, vendor & movement',   icon: 'analytics'               as const, nav: 'InventoryIntelligence'    as const },
              { label: 'Coupons',               sub: 'Create & manage discount codes',    icon: 'local-offer'             as const, nav: 'Coupons'                  as const },
              { label: 'Gift Vouchers',         sub: 'Issue & redeem gift vouchers',      icon: 'card-giftcard'           as const, nav: 'GiftVouchers'             as const },
              { label: 'Purchase Invoices',     sub: 'Track supplier invoices & payments', icon: 'receipt-long'            as const, nav: 'PurchaseInvoices'         as const },
              { label: 'Payment Settings',      sub: 'Gateways, transactions & refunds',  icon: 'credit-card'             as const, nav: 'PaymentSettings'         as const },
              { label: 'WhatsApp Receipts',     sub: 'Auto-send receipts via WhatsApp',   icon: 'message'                 as const, nav: 'WhatsAppReceipts'        as const },
              { label: 'Tally Accounting',      sub: 'Direct sync to TallyPrime',         icon: 'sync'                    as const, nav: 'TallyConfig'             as const },
              { label: 'Modifier Groups',       sub: 'Add-ons, spice levels & combos',    icon: 'tune'                    as const, nav: 'ModifierGroups'          as const },
              { label: 'Waste Log',             sub: 'Track & log ingredient waste',      icon: 'delete-outline'          as const, nav: 'WasteLog'               as const },
              { label: 'Campaigns',             sub: 'WhatsApp & SMS marketing',          icon: 'campaign'                as const, nav: 'Campaigns'              as const },
              { label: 'Vendor Returns',        sub: 'Returns to suppliers',              icon: 'assignment-return'       as const, nav: 'VendorReturns'          as const },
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

        {/* Platform Section */}
        <View style={styles.seedSection}>
          <Text style={styles.sectionHeader}>Platform</Text>
          <View style={styles.section}>
            <Text style={styles.seedDescription}>
              Register your hotel on the SaaS platform to get monitored and supported by the super admin.
            </Text>
            <TouchableOpacity
              style={styles.platformBtn}
              onPress={handleRegisterOnPlatform}
              disabled={registering}
              activeOpacity={0.7}
            >
              {registering ? (
                <ActivityIndicator color={Colors.white} size="small" />
              ) : (
                <>
                  <MaterialIcons name="cloud-upload" size={20} color={Colors.white} />
                  <Text style={styles.platformBtnText}>Register on Platform</Text>
                </>
              )}
            </TouchableOpacity>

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
                : `Lock this device so the customer menu always shows this hotel — even if staff from another hotel log in.`}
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
    textTransform: 'uppercase',
    letterSpacing: 1,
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
    textTransform: 'uppercase',
    letterSpacing: 0.5,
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
    backgroundColor: Colors.background, borderWidth: 1.5, borderColor: Colors.border,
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
