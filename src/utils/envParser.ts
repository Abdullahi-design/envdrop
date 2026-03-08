/**
 * Parse .env file content to extract key names only (never values).
 * Used to show a preview to the recipient before they accept a transfer.
 */
export function extractKeyNames(content: string): string[] {
  return content
    .split('\n')
    .filter(line => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !trimmed.startsWith('#') && trimmed.includes('=');
    })
    .map(line => line.split('=')[0].trim())
    .filter(key => key.length > 0);
}

/**
 * Format key names for display in a notification or QuickPick.
 * Shows up to 10 keys, then "...and N more".
 */
export function formatKeyPreview(keys: string[]): string {
  const maxShow = 10;
  const shown = keys.slice(0, maxShow);
  const remaining = keys.length - maxShow;
  let preview = shown.map(k => `  ${k}`).join('\n');
  if (remaining > 0) {
    preview += `\n  ...and ${remaining} more`;
  }
  return preview;
}
