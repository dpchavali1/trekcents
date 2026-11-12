import { tr } from '../i18n/index';
// Bottom sheet for supporting actions (spec 2.2: sheets, not tabs or extra
// screens). Android back and the Close button only close the sheet; they
// never navigate away underneath it (AT-036).
import React, { type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GUTTER, radius, shadow, type as fontSize, leading, useTheme, space } from '../theme';
import { useReduceMotion } from '../theme/motion';
import { useAppLock } from '../security/AppLockGate';
import { KeyboardAwareScroll, useKeyboardHeight } from './keyboard';
import { Button, Heading, IconButton } from './ui';

export function Sheet({
  visible,
  title,
  onClose,
  children,
  footer,
  testID,
  closeLabel = tr("Close"),
  takeover,
  onBack,
  full,
  onShow,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  testID?: string;
  closeLabel?: string;
  /** Shows a back arrow before the title (a page inside the sheet); Android back follows it too. Close still closes. */
  onBack?: () => void;
  /** Always the full sheet height, so moving between pages inside it doesn't resize it. */
  full?: boolean;
  /** Replaces the sheet with full-screen content inside the same native Modal (a second Modal can land behind this one on Android). */
  takeover?: ReactNode;
  /** Called once the native Modal has finished presenting: the earliest moment a second sheet or the camera can open on top (a nested Modal made visible before its parent is up is never shown on Android). */
  onShow?: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  // iOS lifts the sheet with KeyboardAvoidingView. Android doesn't resize the window, so lift the panel by the
  // keyboard's height and cap it to the space left above, which keeps the footer buttons and the field visible.
  const keyboardHeight = useKeyboardHeight();
  const keyboard = Platform.OS === 'ios' ? 0 : keyboardHeight;
  const { height: screen } = useWindowDimensions();
  const panel = keyboard ? Math.min(screen * 0.92, screen - keyboard - insets.top - 8) : '92%';
  // A native Modal floats above the app-lock cover. While truly locked it is not presented (contents
  // unmount; the parent's `visible` is untouched so it returns on unlock). During the transient privacy
  // shield (Control Center, permission dialogs, pickers, app switcher) it stays presented with its
  // children MOUNTED but hidden/inert behind an opaque cover, so in-progress form state survives.
  const { locked, concealed } = useAppLock();
  const shield = concealed && !locked;
  return (
    <Modal visible={visible && !locked} transparent animationType={reduceMotion ? 'none' : 'slide'} onRequestClose={onBack ?? onClose} onShow={onShow} statusBarTranslucent>
      {takeover && !shield ? <View style={{ flex: 1, backgroundColor: '#000' }}>{takeover}</View> : null}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={shield || takeover ? { flex: 1, display: 'none' } : { flex: 1 }}
        pointerEvents={shield ? 'none' : 'auto'}
        importantForAccessibility={shield ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={shield}
      >
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(8,12,40,0.55)' }}>
          {/* Tapping the dimmed area closes, like Close; it is hidden from screen readers. */}
          <Pressable style={{ flex: 1 }} onPress={onClose} importantForAccessibility="no" accessible={false} />
          <View
            testID={testID}
            accessibilityViewIsModal
            style={{
              backgroundColor: t.surface,
              borderTopLeftRadius: radius.sheet,
              borderTopRightRadius: radius.sheet,
              ...shadow(2),
              ...(full ? { height: panel } : { maxHeight: panel }),
              marginBottom: keyboard,
              paddingBottom: keyboard ? 8 : insets.bottom + 8,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: onBack ? 8 : GUTTER, paddingRight: space.sm, paddingTop: space.md }}>
              {onBack ? <IconButton icon="chevronLeft" accessibilityLabel={tr("Back")} onPress={onBack} testID={testID ? `${testID}-back` : undefined} /> : null}
              <View style={{ flex: 1 }}>
                <Heading level={3}>{title}</Heading>
              </View>
              <IconButton icon="close" accessibilityLabel={closeLabel} onPress={onClose} testID={testID ? `${testID}-close` : undefined} />
            </View>
            <KeyboardAwareScroll
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ padding: GUTTER, gap: 14 }}
              style={full ? { flex: 1 } : { flexGrow: 0 }}
            >
              {children}
            </KeyboardAwareScroll>
            {footer ? <View style={{ paddingHorizontal: GUTTER, paddingTop: space.sm, gap: 10 }}>{footer}</View> : null}
          </View>
        </View>
      </KeyboardAvoidingView>
      {shield ? <View testID="sheet-shield" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: t.bg }} /> : null}
    </Modal>
  );
}

// In-app confirmation for high-impact actions; no system alert (spec 2.5).
// Only the explicit confirm button acts; Cancel, Close, back and tapping
// outside all leave everything unchanged (AT-036).
export function ConfirmSheet({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel = tr("Cancel"),
  onConfirm,
  onCancel,
  busy,
  tone = 'danger',
  children,
  testID = 'confirm',
}: {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  tone?: 'primary' | 'danger';
  children?: ReactNode;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <Sheet
      visible={visible}
      title={title}
      onClose={onCancel}
      testID={testID}
      footer={
        <>
          <Button title={confirmLabel} tone={tone} onPress={onConfirm} busy={busy} testID={`${testID}-yes`} />
          <Button title={cancelLabel} tone="secondary" onPress={onCancel} testID={`${testID}-no`} />
        </>
      }
    >
      <Text style={{ color: t.ink, fontSize: fontSize.body, lineHeight: leading.body }}>{message}</Text>
      {children}
    </Sheet>
  );
}
