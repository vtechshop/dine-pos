import React, { useEffect, useState } from 'react';
import {
  View, Text, TextInput, TextInputProps, TouchableOpacity, StyleSheet,
  ScrollView, KeyboardAvoidingView, ActivityIndicator,
} from 'react-native';
import Modal from '../components/KeyboardSafeModal';
import { MaterialIcons } from '@expo/vector-icons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList, BusinessType } from '../types';
import { showAlert } from '../utils/alert';
import { Colors } from '../utils/constants';
import { registerHotel, checkLoginId } from '../services/api';
import {
  cleanLoginId, loginIdProblem, passwordProblem, LOGIN_ID_MIN, LOGIN_ID_MAX, PASSWORD_MAX,
} from '../utils/ownerLogin';

type Props = NativeStackScreenProps<RootStackParamList, 'HotelRegister'>;

const BUSINESS_TYPES: { value: BusinessType; label: string }[] = [
  { value: 'restaurant',    label: 'Restaurant' },
  { value: 'hotel',         label: 'Hotel' },
  { value: 'bakery',        label: 'Bakery' },
  { value: 'cafe',          label: 'Café' },
  { value: 'sweet-shop',    label: 'Sweet Shop' },
  { value: 'juice-shop',    label: 'Juice Shop' },
  { value: 'fast-food',     label: 'Fast Food' },
  { value: 'cloud-kitchen', label: 'Cloud Kitchen' },
  { value: 'food-court',    label: 'Food Court' },
  { value: 'mess',          label: 'Mess' },
  { value: 'catering',      label: 'Catering' },
  { value: 'veg',           label: 'Pure Veg' },
  { value: 'non-veg',       label: 'Non-Veg' },
  { value: 'both',          label: 'Veg & Non-Veg' },
];

type FieldProps = TextInputProps & {
  label: string;
  icon: keyof typeof MaterialIcons.glyphMap;
  right?: React.ReactNode;
};

const Field: React.FC<FieldProps> = ({ label, icon, right, ...input }) => {
  const [focused, setFocused] = useState(false);
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputWrap, focused && styles.inputFocused]}>
        <MaterialIcons name={icon} size={20} color={focused ? Colors.primary : Colors.textSecondary} />
        <TextInput
          style={styles.input}
          placeholderTextColor={Colors.textMuted}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          {...input}
        />
        {right}
      </View>
    </>
  );
};

const EyeButton: React.FC<{ testID: string; shown: boolean; onPress: () => void }> = ({ testID, shown, onPress }) => (
  <TouchableOpacity testID={testID} onPress={onPress} hitSlop={12} accessibilityLabel={shown ? 'Hide password' : 'Show password'}>
    <MaterialIcons name={shown ? 'visibility-off' : 'visibility'} size={20} color={Colors.textSecondary} />
  </TouchableOpacity>
);

const HotelRegisterScreen: React.FC<Props> = ({ navigation }) => {
  const [hotelName, setHotelName]     = useState('');
  const [ownerName, setOwnerName]     = useState('');
  const [phone, setPhone]             = useState('');
  const [email, setEmail]             = useState('');
  const [businessType, setBusinessType] = useState<BusinessType | ''>('');
  const [stateVal, setStateVal]       = useState('');
  const [city, setCity]               = useState('');
  const [loading, setLoading]         = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);

  const [loginId, setLoginId]         = useState('');
  const [password, setPassword]       = useState('');
  const [confirm, setConfirm]         = useState('');
  const [showPw, setShowPw]           = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  // null while unknown, so nothing is shown
  const [idCheck, setIdCheck] = useState<{ id: string; ok: boolean; message?: string } | null>(null);

  useEffect(() => {
    if (loginIdProblem(loginId)) { setIdCheck(null); return; }
    let live = true;
    const t = setTimeout(() => {
      checkLoginId(loginId)
        .then(r => { if (live) setIdCheck({ id: loginId, ok: r.available, message: r.message }); })
        .catch(() => { if (live) setIdCheck(null); }); // the server checks again on submit
    }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [loginId]);

  const checked = idCheck?.id === loginId ? idCheck : null;
  const idError = (loginId ? loginIdProblem(loginId) : null)
    || (checked && !checked.ok ? checked.message || 'This login ID is already taken' : null);

  // The login screen trims the password, so one with a space at either end could never sign in.
  const pwError = (password ? passwordProblem(password) : null)
    || (password !== password.trim() ? 'Password cannot start or end with a space' : null)
    || (confirm && confirm !== password ? 'Passwords do not match' : null);

  // Accept pasted "+91 98765 43210" / "098765 43210": keep the 10-digit number.
  const onPhone = (text: string) => {
    let digits = text.replace(/\D/g, '');
    if (digits.length > 10 && digits.startsWith('91')) digits = digits.slice(2);
    if (digits.length > 10 && digits.startsWith('0'))  digits = digits.slice(1);
    setPhone(digits.slice(0, 10));
  };

  const selectedType = BUSINESS_TYPES.find(t => t.value === businessType);

  const handleSubmit = async () => {
    if (!hotelName.trim())                   { showAlert('Required', 'Business name is required.');               return; }
    if (!ownerName.trim())                   { showAlert('Required', 'Owner name is required.');                  return; }
    if (!/^\d{10}$/.test(phone.trim()))      { showAlert('Invalid',  'Enter a valid 10-digit mobile number.');   return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { showAlert('Invalid', 'Enter a valid email address.'); return; }
    if (!businessType)                        { showAlert('Required', 'Please select a business type.');           return; }
    if (!stateVal.trim())                    { showAlert('Required', 'State is required.');                       return; }
    if (!city.trim())                        { showAlert('Required', 'City is required.');                        return; }
    const idProblem = loginIdProblem(loginId) || idError;
    if (idProblem)                           { showAlert('Login ID', idProblem);                                 return; }
    const pwProblem = passwordProblem(password) || pwError || (confirm !== password ? 'Passwords do not match' : null);
    if (pwProblem)                           { showAlert('Password', pwProblem);                                 return; }

    setLoading(true);
    try {
      await registerHotel({
        hotelName:    hotelName.trim(),
        ownerName:    ownerName.trim(),
        phone:        phone.trim(),
        email:        email.trim(),
        businessType: businessType as BusinessType,
        state:        stateVal.trim(),
        city:         city.trim(),
        loginId,
        password,
      });
      navigation.replace('HotelRegisterSuccess');
    } catch (e: any) {
      showAlert('Registration Failed', e.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    // Android draws edge to edge, so the window does not shrink for the keyboard by itself.
    <KeyboardAvoidingView style={styles.root} behavior="padding">
      <View testID="screen-hotel-register" style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <MaterialIcons name="arrow-back" size={22} color={Colors.surface} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>New Hotel Registration</Text>
      </View>

      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.subTitle}>Fill in your business details to get started</Text>

        <Field
          label="Business Name *" icon="storefront" testID="reg-hotel-name"
          placeholder="Your restaurant / hotel name"
          value={hotelName} onChangeText={setHotelName} autoCapitalize="words"
        />
        <Field
          label="Owner Name *" icon="person-outline" testID="reg-owner-name"
          placeholder="Full name of the owner"
          value={ownerName} onChangeText={setOwnerName} autoCapitalize="words"
        />
        <Field
          label="Mobile Number *" icon="phone" testID="reg-phone"
          placeholder="10-digit mobile number"
          value={phone} onChangeText={onPhone} keyboardType="phone-pad"
        />
        <Field
          label="Email *" icon="email" testID="reg-email"
          placeholder="owner@example.com"
          value={email} onChangeText={setEmail}
          keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
        />

        <Text style={styles.label}>Business Type *</Text>
        <TouchableOpacity
          style={[styles.inputWrap, pickerVisible && styles.inputFocused]}
          onPress={() => setPickerVisible(true)}
          activeOpacity={0.7}
        >
          <MaterialIcons name="category" size={20} color={businessType ? Colors.primary : Colors.textSecondary} />
          <Text style={[styles.input, !selectedType && { color: Colors.textMuted }]}>
            {selectedType ? selectedType.label : 'Select type…'}
          </Text>
          <MaterialIcons name="expand-more" size={20} color={Colors.textSecondary} />
        </TouchableOpacity>

        <Field
          label="State *" icon="location-on" testID="reg-state"
          placeholder="e.g. Tamil Nadu"
          value={stateVal} onChangeText={setStateVal} autoCapitalize="words"
        />
        <Field
          label="City *" icon="location-city" testID="reg-city"
          placeholder="e.g. Chennai"
          value={city} onChangeText={setCity} autoCapitalize="words"
        />

        <View style={styles.loginSection}>
          <Text style={styles.sectionTitle}>Your login</Text>
          <Text style={styles.hint}>You will sign in with this ID and password. You can also use your email.</Text>
        </View>

        <Field
          label="Login ID (Admin ID) *" icon="badge" testID="reg-login-id"
          placeholder="e.g. abcrestaurant"
          value={loginId} onChangeText={t => setLoginId(cleanLoginId(t))}
          autoCapitalize="none" autoCorrect={false} autoComplete="username-new"
        />
        <Text testID="reg-login-id-msg" style={[styles.hint, idError ? styles.hintError : checked?.ok && styles.hintOk]}>
          {idError || (checked?.ok ? 'Available' : `${LOGIN_ID_MIN}–${LOGIN_ID_MAX} letters or numbers`)}
        </Text>

        <Field
          label="Password *" icon="lock-outline" testID="reg-password"
          placeholder="At least 8 characters"
          value={password} onChangeText={setPassword} maxLength={PASSWORD_MAX}
          secureTextEntry={!showPw} autoCapitalize="none" autoCorrect={false} autoComplete="password-new"
          right={<EyeButton testID="reg-show-password" shown={showPw} onPress={() => setShowPw(v => !v)} />}
        />
        <Field
          label="Confirm Password *" icon="lock-outline" testID="reg-confirm"
          placeholder="Type it again"
          value={confirm} onChangeText={setConfirm} maxLength={PASSWORD_MAX}
          secureTextEntry={!showConfirm} autoCapitalize="none" autoCorrect={false} autoComplete="password-new"
          right={<EyeButton testID="reg-show-confirm" shown={showConfirm} onPress={() => setShowConfirm(v => !v)} />}
        />
        <Text testID="reg-password-msg" style={[styles.hint, pwError && styles.hintError]}>
          {pwError || 'At least 8 characters, with letters and numbers'}
        </Text>

        <TouchableOpacity
          testID="reg-submit"
          style={[styles.submitBtn, loading && styles.submitDisabled]}
          onPress={handleSubmit}
          disabled={loading}
          activeOpacity={0.85}
        >
          {loading
            ? <ActivityIndicator size="small" color={Colors.surface} />
            : <Text style={styles.submitText}>Register Hotel</Text>
          }
        </TouchableOpacity>

        <Text style={[styles.hint, styles.reviewNote]}>
          We'll review your details within 24–48 hours.
        </Text>

        <TouchableOpacity style={styles.loginRow} onPress={() => navigation.reset({ index: 0, routes: [{ name: 'AdminLogin' }] })}>
          <Text style={styles.loginText}>Already registered? </Text>
          <Text style={[styles.loginText, { color: Colors.primary, fontWeight: '800' }]}>Login →</Text>
        </TouchableOpacity>
      </ScrollView>

      <Modal
        visible={pickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPickerVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setPickerVisible(false)}
        >
          <View style={styles.modalSheet}>
            <View style={styles.modalHandle} />
            <Text style={styles.modalTitle}>Select Business Type</Text>
            <ScrollView>
              {BUSINESS_TYPES.map(t => (
                <TouchableOpacity
                  key={t.value}
                  style={[
                    styles.modalOption,
                    businessType === t.value && styles.modalOptionSelected,
                  ]}
                  onPress={() => { setBusinessType(t.value); setPickerVisible(false); }}
                >
                  <Text style={[
                    styles.modalOptionText,
                    businessType === t.value && styles.modalOptionTextSelected,
                  ]}>
                    {t.label}
                  </Text>
                  {businessType === t.value && (
                    <MaterialIcons name="check" size={18} color={Colors.primary} />
                  )}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  root:    { flex: 1, backgroundColor: Colors.background },
  header:  {
    backgroundColor: Colors.primary,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  backBtn:      { padding: 4, marginRight: 12 },
  headerTitle:  { fontSize: 18, fontWeight: '700', color: Colors.surface, flex: 1 },
  container:    { padding: 20, paddingBottom: 48 },
  subTitle:     { fontSize: 13, color: Colors.textSecondary, marginBottom: 16 },
  label:        { fontSize: 13, fontWeight: '600', color: Colors.textSecondary, marginBottom: 6, marginTop: 16 },
  inputWrap:    {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
  },
  inputFocused: { borderColor: Colors.primary },
  // Vertical padding is on the input, not the box: Android scrolls only the input itself above the
  // keyboard, so padding on the box would stay hidden behind it.
  input:        { flex: 1, fontSize: 14, color: Colors.text, marginLeft: 10, paddingHorizontal: 0, paddingTop: 12, paddingBottom: 14 },
  loginSection: { borderTopWidth: 1, borderTopColor: Colors.border, marginTop: 24, paddingTop: 16 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: Colors.text },
  hint:         { fontSize: 12, color: Colors.textSecondary, marginTop: 5 },
  hintError:    { color: Colors.danger },
  hintOk:       { color: Colors.success, fontWeight: '600' },
  reviewNote:   { textAlign: 'center', marginTop: 12 },
  submitBtn:    {
    backgroundColor: Colors.primary,
    borderRadius: 10,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 28,
  },
  submitDisabled: { opacity: 0.65 },
  submitText:   { fontSize: 15, fontWeight: '700', color: Colors.surface },
  loginRow:     { flexDirection: 'row', justifyContent: 'center', marginTop: 20 },
  loginText:    { fontSize: 14, color: Colors.textSecondary },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalSheet:   {
    backgroundColor: Colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingBottom: 40,
    maxHeight: '72%',
  },
  modalHandle:  {
    width: 40, height: 4,
    backgroundColor: Colors.border,
    borderRadius: 2,
    alignSelf: 'center',
    marginVertical: 12,
  },
  modalTitle:        { fontSize: 16, fontWeight: '700', color: Colors.text, marginBottom: 8 },
  modalOption:       {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderLight,
  },
  modalOptionSelected:     { backgroundColor: Colors.primaryBg, marginHorizontal: -20, paddingHorizontal: 20 },
  modalOptionText:         { fontSize: 14, color: Colors.text },
  modalOptionTextSelected: { color: Colors.primary, fontWeight: '600' },
});

export default HotelRegisterScreen;
