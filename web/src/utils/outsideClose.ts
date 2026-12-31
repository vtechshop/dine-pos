import type { FormEvent, MouseEvent } from 'react';

/**
 * Props for the full-screen wrapper of a form drawer or dialog: a click on the dark area outside
 * closes it, but never throws away typing. It stays open when
 *  - anything in the form was changed (use Cancel, the X or Esc to leave), or
 *  - the press began inside the form (selecting text and letting go of the mouse outside).
 * The dark area is the wrapper itself, or a child marked `data-backdrop`.
 * The marks live on the wrapper element, so they are gone the next time the form opens.
 */
export function outsideClose(onClose: () => void) {
  const onBackdrop = (e: MouseEvent<HTMLElement>) =>
    e.target === e.currentTarget || (e.target as HTMLElement).hasAttribute('data-backdrop');
  return {
    onChangeCapture: (e: FormEvent<HTMLElement>) => { e.currentTarget.dataset.typed = '1'; },
    onMouseDown: (e: MouseEvent<HTMLElement>) => { e.currentTarget.dataset.pressed = onBackdrop(e) ? '1' : ''; },
    onClick: (e: MouseEvent<HTMLElement>) => {
      const { typed, pressed } = e.currentTarget.dataset;
      if (onBackdrop(e) && pressed === '1' && !typed) onClose();
    },
  };
}
