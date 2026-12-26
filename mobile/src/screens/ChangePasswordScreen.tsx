import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView,
  KeyboardAvoidingView, ActivityIndicator,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, FontSize, Spacing, BorderRadius } from '../utils/constants';
import { changePassword } from '../services/api';
import { showAlert } from '../utils/alert';

interface FieldProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
}

const PasswordField: React.FC<FieldProps> = ({ label, value, onChange }) => {
  const [show, setShow] = useState(false);
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.inputWrap}>
        <TextInput
          style={styles.input}
          value={value}
          onChangeText={onChange}
          secureTextEntry={!show}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel={label}
        />
        <TouchableOpacity onPress={() => setShow(s => !s)} hitSlop={10} accessibilityLabel={show ? 'Hide password' : 'Show password'}>
          <MaterialIcons name={show ? 'visibility' : 'visibility-off'} size={20} color={Colors.textSecondary} />
        </TouchableOpacity>
      </View>
    </View>
  );
};

/** Hotel admin changes their own password (same rules as Settings → Change Password on the web). */
const ChangePasswordScreen: React.FC = () => {
  const navigation = useNavigation();
  const { bottom } = useSafeAreaInsets();
  const [current, setCurrent] = useState('');
  const [next, setNext]       = useState('');
  const [again, setAgain]     = useState('');
  const [error, setError]     = useState('');
  const [saving, setSaving]   = useState(false);

  const edit = (set: (v: string) => void) => (v: string) => { set(v); setError(''); };

  const save = async () => {
    if (!current) { setError('Enter your current password.'); return; }
    if (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) {
      setError('Use at least 8 characters with letters and numbers.'); return;
    }
    // Sign-in trims the password, so one with a space at either end could never be typed again
    if (next !== next.trim()) { setError('The password cannot start or end with a space.'); return; }
    if (next !== again) { setError('The two new passwords do not match.'); return; }
    setSaving(true); setError('');
    try {
      await changePassword(current, next);
      showAlert('Password changed', 'Use the new password next time you sign in.');
      navigation.goBack();
    } catch (e: any) {
      setError(e.message || 'Could not change the password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    // Android draws edge to edge, so the window does not shrink for the keyboard by itself.
    <KeyboardAvoidingView style={styles.container} behavior="padding">
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={10} accessibilityLabel="Back">
          <MaterialIcons name="arrow-back" size={24} color={Colors.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Change Password</Text>
        <View style={{ width: 24 }} />
      </View>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: Spacing.xxl + bottom }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <PasswordField label="Current password" value={current} onChange={edit(setCurrent)} />
        <PasswordField label="New password" value={next} onChange={edit(setNext)} />
        <PasswordField label="New password (again)" value={again} onChange={edit(setAgain)} />
        <Text style={styles.hint}>At least 8 characters, with letters and numbers.</Text>
        {!!error && <Text style={styles.error}>{error}</Text>}
        <TouchableOpacity style={[styles.saveBtn, saving && { opacity: 0.7 }]} onPress={save} disabled={saving} activeOpacity={0.85}>
          {saving
            ? <ActivityIndicator size="small" color={Colors.white} />
            : <Text style={styles.saveText}>Save password</Text>}
        </TouchableOpacity>
        <Text style={styles.hint}>
          Forgot your current password? Log out and use "Forgot password?" on the sign-in page.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md,
    backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  headerTitle: { fontSize: FontSize.lg, fontWeight: '700', color: Colors.text },
  content: { padding: Spacing.lg, gap: Spacing.lg },
  label: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.textSecondary, marginBottom: Spacing.xs },
  inputWrap: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingHorizontal: Spacing.lg,
    backgroundColor: Colors.surface, borderRadius: BorderRadius.lg, borderWidth: 1.5, borderColor: Colors.border,
  },
  input: { flex: 1, paddingVertical: 13, fontSize: FontSize.lg, color: Colors.text },
  hint: { fontSize: FontSize.sm, color: Colors.textMuted, lineHeight: 19 },
  error: { fontSize: FontSize.md, color: Colors.danger },
  saveBtn: { minHeight: 50, borderRadius: BorderRadius.lg, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: Colors.white, fontSize: FontSize.lg, fontWeight: '700' },
});

export default ChangePasswordScreen;
