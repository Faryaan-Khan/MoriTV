const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** A short pulse that says "that worked". */
export function pulse(el: Element) {
  if (calm.matches) return;
  el.animate({ scale: [1, 1.12, 1] }, { duration: 220, easing: 'ease-out' });
}

/** Opens a dialog as if the button that was pressed grew into it. */
export function openFrom(dialog: HTMLDialogElement, source: Element | null) {
  dialog.showModal();
  if (!source || calm.matches) return;
  const [from, to] = [source.getBoundingClientRect(), dialog.getBoundingClientRect()];
  const x = from.x + from.width / 2 - (to.x + to.width / 2);
  const y = from.y + from.height / 2 - (to.y + to.height / 2);
  const start = `translate(${x}px, ${y}px) scale(${from.width / to.width}, ${from.height / to.height})`;
  dialog.animate(
    { transform: [start, 'none'], opacity: [0.3, 1] },
    { duration: 200, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
  );
}
