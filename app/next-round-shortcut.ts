export function handleNextRoundKey(
  event: KeyboardEvent,
  button: HTMLButtonElement | null,
) {
  if (
    !button ||
    button.disabled ||
    event.key !== "Enter" ||
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;

  const target = event.target;
  if (
    target !== button &&
    target &&
    "closest" in target &&
    typeof target.closest === "function" &&
    target.closest(
      "button, a[href], input, select, textarea, summary, [contenteditable], [tabindex], [role='dialog'], [role='alertdialog']",
    )
  )
    return;

  event.preventDefault();
  if (!event.repeat) button.click();
}
