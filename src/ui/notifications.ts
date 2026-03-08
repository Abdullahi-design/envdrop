import * as vscode from 'vscode';
import { TransferProgress } from '../ble/transfer';

/**
 * Show a transfer progress notification using VS Code's withProgress API.
 */
export function showTransferProgress(
  title: string,
  task: (
    progress: vscode.Progress<{ message?: string; increment?: number }>,
    token: vscode.CancellationToken
  ) => Promise<void>
): Thenable<void> {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title,
      cancellable: true,
    },
    task
  );
}

/**
 * Show a verification code dialog — user confirms match.
 */
export async function showVerificationCode(
  code: string,
  peerName: string
): Promise<boolean> {
  const result = await vscode.window.showInformationMessage(
    `Verification code for ${peerName}: ${code}\n\nDoes this code match the one shown on the other device?`,
    { modal: true },
    'Yes, it matches',
    'No, abort'
  );

  return result === 'Yes, it matches';
}

/**
 * Show an incoming transfer request notification with key preview.
 */
export async function showTransferRequest(
  senderName: string,
  keyPreview: string,
  fileName: string
): Promise<boolean> {
  const detail = `Sender: ${senderName}\nFile: ${fileName}\n\nKeys in this file:\n${keyPreview}`;

  const result = await vscode.window.showInformationMessage(
    `Incoming EnvDrop transfer from ${senderName}`,
    {
      modal: true,
      detail,
    },
    'Accept',
    'Decline'
  );

  return result === 'Accept';
}

/**
 * Show a success notification after transfer completion.
 */
export function showTransferSuccess(fileName: string, direction: 'sent' | 'received'): void {
  const message = direction === 'sent'
    ? `EnvDrop: "${fileName}" sent successfully`
    : `EnvDrop: "${fileName}" received and saved`;

  vscode.window.showInformationMessage(message);
}

/**
 * Show an error notification.
 */
export function showError(message: string): void {
  vscode.window.showErrorMessage(`EnvDrop: ${message}`);
}

/**
 * Show a warning notification.
 */
export function showWarning(message: string): void {
  vscode.window.showWarningMessage(`EnvDrop: ${message}`);
}

/**
 * Update progress notification from transfer progress data.
 */
export function formatProgressMessage(progress: TransferProgress): string {
  const kb = (progress.bytesTransferred / 1024).toFixed(1);
  const totalKb = (progress.totalBytes / 1024).toFixed(1);
  return `${kb}/${totalKb} KB (${progress.percent}%)`;
}
