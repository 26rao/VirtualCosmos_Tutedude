import { useEffect, useRef } from 'react';

/**
 * Tracks which keys are currently pressed.
 * Returns a ref to a Set<string> of active key codes.
 */
export function useKeyboard() {
  const keys = useRef(new Set());

  useEffect(() => {
    const down = (e) => {
      keys.current.add(e.code);
      // Prevent page scroll with arrow keys
      if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
    };
    const up = (e) => keys.current.delete(e.code);

    window.addEventListener('keydown', down, { passive: false });
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  return keys;
}
