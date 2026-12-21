import React from 'react';
import { Keyboard, Modal as RNModal, ModalProps } from 'react-native';

/**
 * Drop-in replacement for react-native's Modal.
 *
 * On Android a Back press while the keyboard is open inside a Modal hides the
 * keyboard AND fires onRequestClose, so the whole form closes and typed data is
 * lost. This wrapper swallows the close when the keyboard is open or has just
 * been hidden by that same Back press; the next Back closes the modal normally.
 */
let lastKeyboardHide = 0;
Keyboard.addListener('keyboardDidHide', () => { lastKeyboardHide = Date.now(); });

const KEYBOARD_BACK_WINDOW_MS = 400;

function keyboardConsumedBack(): boolean {
  return Keyboard.isVisible() || Date.now() - lastKeyboardHide < KEYBOARD_BACK_WINDOW_MS;
}

export default function KeyboardSafeModal({ onRequestClose, ...rest }: ModalProps) {
  const handleRequestClose = React.useCallback((e: any) => {
    if (keyboardConsumedBack()) { Keyboard.dismiss(); return; }
    onRequestClose?.(e);
  }, [onRequestClose]);

  return <RNModal {...rest} onRequestClose={onRequestClose ? handleRequestClose : undefined} />;
}
