/** A smaller change is a toolbar, or the bar of a real keyboard. */
const KEYBOARD = 150;

/**
 * Where the page goes while a keyboard covers part of it, or null to fill the
 * screen. An iPhone also reports a wrong height at launch, a wrong place after
 * the keyboard closed, and every pull of a finger; the page must not follow those.
 */
export function aboveKeyboard({ height, top, tallest, typing }: { height: number; top: number; tallest: number; typing: boolean }): { height: number; top: number } | null {
  return typing && tallest - height > KEYBOARD ? { height, top: Math.max(0, top) } : null;
}
