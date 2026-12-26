/**
 * Ref for a form's confirmation or refusal: brings it on screen when it
 * appears, so a person on a phone sees the answer to what they just sent.
 */
export function reveal(el: HTMLElement | null) {
  el?.scrollIntoView?.({ block: 'center' });
}
