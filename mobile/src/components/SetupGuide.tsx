// Guided setup for a newly registered hotel, like the web app: a checklist on Home, a bar on each
// setup screen that says what to do and leads to the next step, and a lock screen everywhere else.
import React, { useEffect } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useSetup } from '../context/SetupContext';
import { navigationRef } from '../utils/navigationRef';
import { SetupStep, stepForRoute } from '../utils/setupSteps';
import { BorderRadius, Colors, FontSize, Spacing } from '../utils/constants';

/** Open a screen, going back to it when it is already open below this one. */
function open(name: string, params?: object) {
  if (navigationRef.isReady()) (navigationRef as any).navigate({ name, params, pop: true });
}
const openTab = (screen: string, params?: object) => open('MainTabs', { screen, params });

function goToStep(step: SetupStep) {
  // `at` makes Settings jump to the section again when the same step is tapped twice.
  if (step.section) openTab('Settings', { section: step.section, at: Date.now() });
  else open(step.route);
}

const Dot: React.FC<{ step: SetupStep; index: number; current: boolean }> = ({ step, index, current }) => (
  <View style={[styles.dot, current && styles.dotCurrent, step.done && styles.dotDone]}>
    {step.done
      ? <MaterialIcons name="check" size={15} color={Colors.white} />
      : <Text style={[styles.dotText, current && { color: Colors.white }]}>{index + 1}</Text>}
  </View>
);

const NextButton: React.FC<{ label: string; onPress: () => void; testID?: string }> = ({ label, onPress, testID }) => (
  <TouchableOpacity testID={testID} style={styles.button} onPress={onPress} activeOpacity={0.85}>
    <Text style={styles.buttonText}>{label}</Text>
    <MaterialIcons name="arrow-forward" size={16} color={Colors.white} />
  </TouchableOpacity>
);

/** Home: every step with its tick, and a button for the next one. */
export const SetupChecklist: React.FC = () => {
  const { steps, locked, approvalPending } = useSetup();
  if (!locked || steps.length === 0) return null;
  const done = steps.filter(s => s.done).length;
  const next = steps.find(s => !s.done);
  return (
    <View testID="setup-checklist" style={styles.card}>
      <View style={styles.row}>
        <Text style={styles.cardTitle}>{next ? 'Set up your hotel' : 'Setup done'}</Text>
        <Text style={styles.muted}>{done} of {steps.length} done</Text>
      </View>
      <View style={styles.track}><View style={[styles.fill, { width: `${(done / steps.length) * 100}%` }]} /></View>
      {approvalPending && (
        <View style={styles.pendingRow}>
          <MaterialIcons name="schedule" size={18} color={Colors.warning} />
          <Text style={styles.pendingText}>
            {next
              ? 'Waiting for approval. Finish these steps so we can approve your hotel.'
              : 'Waiting for approval. Everything opens as soon as your hotel is approved.'}
          </Text>
        </View>
      )}
      {steps.map((s, i) => (
        <TouchableOpacity
          key={s.key} testID={`setup-step-${s.key}`} style={styles.step} onPress={() => goToStep(s)}
          disabled={s.done} activeOpacity={0.7}
          accessibilityLabel={`${s.title}, ${s.done ? 'done' : 'to do'}`}
        >
          <Dot step={s} index={i} current={s === next} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.stepTitle, s.done && styles.stepTitleDone]}>{s.title}</Text>
            {!s.done && <Text style={styles.muted}>{s.detail}</Text>}
            {s === next && <NextButton testID="setup-next" label={s.action} onPress={() => goToStep(s)} />}
          </View>
        </TouchableOpacity>
      ))}
    </View>
  );
};

/** On each setup screen: which step this is, what it needs, and the way to the next one. */
const GuideBar: React.FC<{ route: string }> = ({ route }) => {
  const { steps } = useSetup();
  if (steps.length === 0) return null;
  const step = stepForRoute(steps, route);
  if (!step) {
    return (
      <View testID="setup-guide" style={[styles.bar, styles.row]}>
        <MaterialIcons name="schedule" size={20} color={Colors.warning} />
        <Text style={[styles.stepTitle, { flex: 1 }]}>Setup done. Everything opens once your hotel is approved.</Text>
      </View>
    );
  }
  const after = steps.find(s => !s.done && s !== step);
  const here = step.route === route;
  return (
    <View testID="setup-guide" style={styles.bar}>
      <View style={[styles.row, { justifyContent: 'flex-start' }]}>
        {steps.map((s, i) => <Dot key={s.key} step={s} index={i} current={s === step} />)}
        <Text style={[styles.muted, { marginLeft: 'auto' }]}>Step {steps.indexOf(step) + 1} of {steps.length}</Text>
      </View>
      <Text style={[styles.stepTitle, { marginTop: Spacing.sm }]}>
        {step.title}: <Text style={{ color: step.done ? Colors.success : Colors.primary }}>{step.done ? 'Done' : step.need}</Text>
      </Text>
      {step.done && after && <NextButton testID="setup-next" label={`Next: ${after.title}`} onPress={() => goToStep(after)} />}
      {!step.done && (step.section || !here) && <NextButton testID="setup-next" label={step.action} onPress={() => goToStep(step)} />}
      {!step.done && !step.section && here && <Text style={styles.muted}>The Next button appears here once it is added.</Text>}
    </View>
  );
};

/** Once, right after everything opened. */
const DoneBar: React.FC = () => {
  const { clearJustUnlocked } = useSetup();
  return (
    <View testID="setup-done" style={[styles.bar, { backgroundColor: Colors.successBg }]}>
      <View style={styles.row}>
        <Text style={[styles.stepTitle, { flex: 1 }]}>All set! Everything is open now.</Text>
        <TouchableOpacity onPress={clearJustUnlocked} hitSlop={12} accessibilityLabel="Close">
          <MaterialIcons name="close" size={20} color={Colors.textSecondary} />
        </TouchableOpacity>
      </View>
      <NextButton label="Take your first order" onPress={() => { clearJustUnlocked(); openTab('Billing'); }} />
    </View>
  );
};

const LockScreen: React.FC = () => {
  const { steps, approvalPending } = useSetup();
  const left = steps.filter(s => !s.done);
  return (
    <ScrollView testID="setup-locked" style={{ backgroundColor: Colors.background }} contentContainerStyle={styles.lockWrap}>
      <View style={styles.lockIcon}>
        <MaterialIcons name={approvalPending ? 'schedule' : 'lock'} size={30} color={Colors.primary} />
      </View>
      <Text style={styles.lockTitle}>{approvalPending ? 'Opens after approval' : 'Finish your setup to use this'}</Text>
      <Text style={styles.lockText}>
        {left.length === 0
          ? 'Your setup is done. Everything opens once your hotel is approved.'
          : `${left.length} ${left.length === 1 ? 'step' : 'steps'} left:`}
      </Text>
      <View>
        {left.map(s => <Text key={s.key} style={styles.lockStep}>•  {s.title}</Text>)}
      </View>
      {left[0] && (
        <View style={{ marginTop: Spacing.md }}>
          <NextButton testID="setup-next" label={left[0].action} onPress={() => goToStep(left[0])} />
        </View>
      )}
      <TouchableOpacity onPress={() => openTab('Home')} hitSlop={12} style={{ marginTop: Spacing.xl }}>
        <Text style={styles.link}>Back to Home</Text>
      </TouchableOpacity>
    </ScrollView>
  );
};

/** Wraps every admin screen. The outer views never change, so a bar coming or going keeps typed text. */
export const SetupGate: React.FC<{ route: string; navigation: any; children: React.ReactNode }> = ({ route, navigation, children }) => {
  const { locked, isOpen, justUnlocked, refresh } = useSetup();
  useEffect(() => navigation.addListener('focus', refresh), [navigation, refresh]);
  if (route === 'MainTabs') return <>{children}</>; // its tabs are wrapped one by one
  // The add-item form keeps the whole screen; the bar is on the menu behind it.
  const bar = route === 'AddProduct' ? null
    : locked ? (route === 'Home' || !isOpen(route) ? null : <GuideBar route={route} />)
    : justUnlocked ? <DoneBar /> : null;
  return (
    <View style={{ flex: 1 }}>
      {bar}
      <View style={{ flex: 1 }}>{isOpen(route) ? children : <LockScreen />}</View>
    </View>
  );
};

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  card: {
    backgroundColor: Colors.card, borderRadius: BorderRadius.lg, borderWidth: 1, borderColor: Colors.border,
    padding: Spacing.lg, marginBottom: Spacing.lg,
  },
  cardTitle: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.text },
  muted: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: 2 },
  track: { height: 6, borderRadius: 3, backgroundColor: Colors.border, overflow: 'hidden', marginTop: Spacing.md },
  fill: { height: 6, borderRadius: 3, backgroundColor: Colors.success },
  pendingRow: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, backgroundColor: Colors.warningBg,
    borderRadius: BorderRadius.md, padding: Spacing.md, marginTop: Spacing.md,
  },
  pendingText: { flex: 1, fontSize: FontSize.sm, color: Colors.text },
  step: { flexDirection: 'row', gap: Spacing.md, paddingTop: Spacing.lg },
  stepTitle: { fontSize: FontSize.md, fontWeight: '700', color: Colors.text },
  stepTitleDone: { color: Colors.textSecondary, textDecorationLine: 'line-through', marginTop: 3 },
  dot: {
    width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface,
  },
  dotCurrent: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dotDone: { backgroundColor: Colors.success, borderColor: Colors.success },
  dotText: { fontSize: 12, fontWeight: '700', color: Colors.textSecondary },
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, alignSelf: 'flex-start',
    backgroundColor: Colors.primary, borderRadius: BorderRadius.md, paddingHorizontal: Spacing.lg, paddingVertical: 10,
    marginTop: Spacing.sm,
  },
  buttonText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '700' },
  bar: {
    backgroundColor: Colors.card, borderBottomWidth: 1, borderBottomColor: Colors.border,
    paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md,
  },
  lockWrap: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.xl },
  lockIcon: {
    width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center',
    backgroundColor: Colors.primaryBg, marginBottom: Spacing.lg,
  },
  lockTitle: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.text, textAlign: 'center' },
  lockText: { fontSize: FontSize.md, color: Colors.textSecondary, textAlign: 'center', marginTop: Spacing.sm, marginBottom: Spacing.sm },
  lockStep: { fontSize: FontSize.md, color: Colors.text, marginTop: 4 },
  link: { fontSize: FontSize.md, fontWeight: '700', color: Colors.primary },
});
