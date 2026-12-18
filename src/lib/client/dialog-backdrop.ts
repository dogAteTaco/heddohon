/** Dismisses a modal only when a pointer press and release both land outside it. */
export function dismissOnBackdrop(dialog: HTMLDialogElement, dismiss: () => void) {
	let startedOutside = false;
	const outside = (event: MouseEvent | PointerEvent) => {
		const rect = dialog.getBoundingClientRect();
		return event.clientX < rect.left || event.clientX >= rect.right ||
			event.clientY < rect.top || event.clientY >= rect.bottom;
	};
	const pointerdown = (event: PointerEvent) => {
		startedOutside = event.button === 0 && event.target === dialog && outside(event);
	};
	const click = (event: MouseEvent) => {
		if (startedOutside && event.target === dialog && outside(event)) dismiss();
		startedOutside = false;
	};
	dialog.addEventListener('pointerdown', pointerdown);
	dialog.addEventListener('click', click);
	return {
		update(next: () => void) {
			dismiss = next;
		},
		destroy() {
			dialog.removeEventListener('pointerdown', pointerdown);
			dialog.removeEventListener('click', click);
		}
	};
}
