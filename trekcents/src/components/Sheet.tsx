import { tr } from '../i18n/index';
// Bottom sheet for supporting actions (spec 2.2: sheets, not tabs or extra
// screens). Android back and the Close button only close the sheet; they
// never navigate away underneath it (AT-036).
import React, { type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GUTTER, radius, shadow, type as fontSize, leading, useTheme } from '../theme';
import { Button, Heading, IconButton } from './ui';

export function Sheet({
  visible,
  title,
  onClose,
  children,
  footer,
  testID,
  closeLabel = tr("Close"),
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  testID?: string;
  closeLabel?: string;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(20,14,8,0.55)' }}>
          {/* Tapping the dimmed area closes, like Close; it is hidden from screen readers. */}
          <Pressable style={{ flex: 1 }} onPress={onClose} importantForAccessibility="no" accessible={false} />
          <View
            testID={testID}
            accessibilityViewIsModal
            style={{
              backgroundColor: t.surface,
              borderTopLeftRadius: radius.sheet,
              borderTopRightRadius: radius.sheet,
              ...shadow(3),
              maxHeight: '92%',
              paddingBottom: insets.bottom + 8,
            }}
          >
            {/* Grabber: a visual cue only; closing is the X, back, or the scrim. */}
            <View style={{ alignItems: 'center', paddingTop: 8 }} importantForAccessibility="no-hide-descendants">
              <View style={{ width: 40, height: 5, borderRadius: radius.pill, backgroundColor: t.line }} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: GUTTER, paddingRight: 8, paddingTop: 4 }}>
              <View style={{ flex: 1 }}>
                <Heading level={3}>{title}</Heading>
              </View>
              <IconButton icon="close" accessibilityLabel={closeLabel} onPress={onClose} testID={testID ? `${testID}-close` : undefined} />
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ padding: GUTTER, gap: 14 }}
              style={{ flexGrow: 0 }}
            >
              {children}
            </ScrollView>
            {footer ? <View style={{ paddingHorizontal: GUTTER, paddingTop: 8, gap: 10 }}>{footer}</View> : null}
          </View>
        </View>
      </KeyboardAvoidingView>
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
          <Button title={confirmLabel} tone="danger" onPress={onConfirm} busy={busy} testID={`${testID}-yes`} />
          <Button title={cancelLabel} tone="secondary" onPress={onCancel} testID={`${testID}-no`} />
        </>
      }
    >
      <Text style={{ color: t.ink, fontSize: fontSize.body, lineHeight: leading.body }}>{message}</Text>
      {children}
    </Sheet>
  );
}
