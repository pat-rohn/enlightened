/**
 * The element toasts sit above.
 *
 * Shared so the tab bar that carries the id and the service that points at it
 * cannot drift apart: a wrong id makes Ionic fall back to the default bottom
 * position, which is exactly the tab-covering placement this avoids.
 */
export const TOAST_ANCHOR_ID = 'app-tab-bar';
