import * as vscode from 'vscode';
import * as path from 'path';
import { BLEManager } from '../ble/manager';
import { ChunkedTransfer } from '../ble/transfer';
import {
  ControlCommand,
  deserializeControlCommand,
  deserializeTransferMetadata,
  serializeControlCommand,
} from '../ble/protocol';
import {
  createSession,
  completeKeyExchange,
  decrypt,
  deserializePayload,
  destroySession,
  CryptoSession,
} from '../crypto/encryption';
import { formatKeyPreview } from '../utils/envParser';
import { getSaveLocation, getShowKeyPreview } from '../utils/config';
import {
  showVerificationCode,
  showTransferRequest,
  showTransferProgress,
  showTransferSuccess,
  showError,
  showWarning,
  formatProgressMessage,
} from '../ui/notifications';

/**
 * Execute the receive command — start listening for incoming EnvDrop transfers.
 */
export async function executeReceiveCommand(bleManager: BLEManager): Promise<void> {
  let session: CryptoSession | null = null;

  try {
    // 1. Create crypto session and start advertising
    session = createSession();

    try {
      await bleManager.startAdvertising(session.publicKeyDer);
    } catch (err: any) {
      showError(err.message);
      destroySession(session);
      return;
    }

    vscode.window.showInformationMessage('EnvDrop: Listening for incoming transfers...');

    // 2. Wait for key exchange
    const remotePubKey = await waitForEvent<Buffer>(bleManager, 'publicKeyReceived', 120_000);
    if (!remotePubKey) {
      showWarning('No incoming connection received. Stopped listening.');
      await bleManager.stopAdvertising();
      destroySession(session);
      return;
    }

    // 3. Complete key exchange
    const verificationCode = completeKeyExchange(session, remotePubKey);

    // 4. Show verification code
    const senderName = 'Nearby Device'; // Will be updated when we get the transfer request
    const verified = await showVerificationCode(verificationCode, senderName);
    if (!verified) {
      bleManager.sendControlNotification(serializeControlCommand(ControlCommand.ERROR));
      await bleManager.stopAdvertising();
      destroySession(session);
      return;
    }

    // 5. Wait for transfer request
    const controlData = await waitForEvent<Buffer>(bleManager, 'controlCommand', 30_000);
    if (!controlData) {
      showError('Transfer request timed out.');
      await bleManager.stopAdvertising();
      destroySession(session);
      return;
    }

    const { command, payload } = deserializeControlCommand(controlData);
    if (command !== ControlCommand.TRANSFER_REQUEST) {
      showError('Unexpected command received. Aborting.');
      await bleManager.stopAdvertising();
      destroySession(session);
      return;
    }

    // 6. Decrypt metadata
    const encryptedMetadata = deserializePayload(payload);
    const metadataBuffer = decrypt(session, encryptedMetadata);
    const metadata = deserializeTransferMetadata(metadataBuffer);

    // 7. Show transfer request to user
    const showPreview = getShowKeyPreview();
    const keyPreview = showPreview ? formatKeyPreview(metadata.keyNames) : '(preview disabled)';

    const accepted = await showTransferRequest(senderName, keyPreview, metadata.fileName);
    if (!accepted) {
      bleManager.sendControlNotification(serializeControlCommand(ControlCommand.REJECT));
      await bleManager.stopAdvertising();
      destroySession(session);
      return;
    }

    // 8. Send accept
    bleManager.sendControlNotification(serializeControlCommand(ControlCommand.ACCEPT));

    // 9. Receive chunked data
    let receivedData: Buffer | null = null;

    await showTransferProgress('EnvDrop: Receiving file...', async (progress, token) => {
      const transfer = new ChunkedTransfer();

      transfer.on('progress', (transferProgress) => {
        progress.report({
          message: formatProgressMessage(transferProgress),
          increment: transferProgress.percent,
        });
      });

      const dataPromise = new Promise<Buffer>((resolve, reject) => {
        transfer.on('complete', resolve);
        transfer.on('error', reject);

        token.onCancellationRequested(() => {
          bleManager.sendControlNotification(serializeControlCommand(ControlCommand.ERROR));
          reject(new Error('Transfer cancelled by user'));
        });
      });

      // Listen for incoming data packets
      const dataHandler = (data: Buffer) => {
        transfer.receivePacket(data);
      };
      bleManager.on('dataReceived', dataHandler);

      // Also handle data from control command events that may carry data channel info
      const controlHandler = (ctrlData: Buffer) => {
        const parsed = deserializeControlCommand(ctrlData);
        if (parsed.command === ControlCommand.ACK) {
          // Transfer complete signal from sender
        } else if (parsed.command === ControlCommand.ERROR) {
          transfer.emit('error', new Error('Sender reported an error'));
        }
      };
      bleManager.on('controlCommand', controlHandler);

      try {
        receivedData = await Promise.race([
          dataPromise,
          new Promise<Buffer>((_, reject) =>
            setTimeout(() => reject(new Error('Transfer timed out')), 120_000)
          ),
        ]);
      } finally {
        bleManager.removeListener('dataReceived', dataHandler);
        bleManager.removeListener('controlCommand', controlHandler);
      }
    });

    if (!receivedData) {
      showError('No data received.');
      await bleManager.stopAdvertising();
      destroySession(session);
      return;
    }

    // 10. Decrypt received data
    const encryptedPayload = deserializePayload(receivedData);
    const decryptedContent = decrypt(session, encryptedPayload);

    // 11. Save file
    const savedPath = await saveReceivedFile(decryptedContent, metadata.fileName);
    if (savedPath) {
      showTransferSuccess(metadata.fileName, 'received');

      // Send ACK
      bleManager.sendControlNotification(serializeControlCommand(ControlCommand.ACK));
    }

    await bleManager.stopAdvertising();
  } catch (err: any) {
    showError(`Receive failed: ${err.message}`);
  } finally {
    if (session && !session.destroyed) {
      destroySession(session);
    }
  }
}

/**
 * Wait for a specific event with a timeout.
 */
function waitForEvent<T>(
  emitter: NodeJS.EventEmitter,
  event: string,
  timeoutMs: number
): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    const timeout = setTimeout(() => {
      emitter.removeListener(event, handler);
      resolve(null);
    }, timeoutMs);

    const handler = (data: T) => {
      clearTimeout(timeout);
      emitter.removeListener(event, handler);
      resolve(data);
    };

    emitter.on(event, handler);
  });
}

/**
 * Save the received file to disk.
 */
async function saveReceivedFile(content: Buffer, fileName: string): Promise<string | null> {
  const saveLocation = getSaveLocation();

  let targetUri: vscode.Uri | undefined;

  if (saveLocation === 'ask' || !vscode.workspace.workspaceFolders?.length) {
    const result = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(fileName),
      filters: { 'Env Files': ['env'] },
      title: 'Save received .env file',
    });
    targetUri = result;
  } else {
    // Save to project root
    const workspaceRoot = vscode.workspace.workspaceFolders[0].uri;
    targetUri = vscode.Uri.joinPath(workspaceRoot, fileName);

    // Check if file exists
    try {
      await vscode.workspace.fs.stat(targetUri);
      const overwrite = await vscode.window.showWarningMessage(
        `"${fileName}" already exists in the project root. Overwrite?`,
        { modal: true },
        'Overwrite',
        'Save As...'
      );

      if (overwrite === 'Save As...') {
        const result = await vscode.window.showSaveDialog({
          defaultUri: targetUri,
          title: 'Save received .env file',
        });
        targetUri = result;
      } else if (overwrite !== 'Overwrite') {
        return null;
      }
    } catch {
      // File doesn't exist, proceed
    }
  }

  if (!targetUri) return null;

  await vscode.workspace.fs.writeFile(targetUri, content);
  return targetUri.fsPath;
}
