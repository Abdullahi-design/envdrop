import * as vscode from 'vscode';
import * as path from 'path';
import { BLEManager } from '../ble/manager';
import { ChunkedTransfer } from '../ble/transfer';
import {
  CHAR_PUBLIC_KEY_UUID_SHORT,
  CHAR_TRANSFER_CTRL_UUID_SHORT,
  CHAR_DATA_CHANNEL_UUID_SHORT,
  ControlCommand,
  serializeControlCommand,
  serializeTransferMetadata,
} from '../ble/protocol';
import {
  createSession,
  completeKeyExchange,
  encrypt,
  serializePayload,
  destroySession,
  CryptoSession,
} from '../crypto/encryption';
import { extractKeyNames } from '../utils/envParser';
import { isFileAllowed } from '../utils/config';
import { showPeerPicker } from '../ui/peerPicker';
import {
  showVerificationCode,
  showTransferProgress,
  showTransferSuccess,
  showError,
  formatProgressMessage,
} from '../ui/notifications';

/**
 * Execute the send command — share an .env file with a nearby peer.
 */
export async function executeSendCommand(
  bleManager: BLEManager,
  fileUri?: vscode.Uri
): Promise<void> {
  let session: CryptoSession | null = null;

  try {
    // 1. Get the file to share
    const uri = fileUri ?? await promptForFile();
    if (!uri) return;

    const fileName = path.basename(uri.fsPath);
    if (!isFileAllowed(fileName)) {
      showError(`"${fileName}" is not in the allowed file patterns. Check envdrop.allowedPatterns setting.`);
      return;
    }

    // 2. Read file content
    const fileContent = await vscode.workspace.fs.readFile(uri);
    const contentBuffer = Buffer.from(fileContent);

    // 3. Parse key names for preview
    const keyNames = extractKeyNames(contentBuffer.toString('utf-8'));

    // 4. Start scanning for peers
    try {
      await bleManager.startScanning();
    } catch (err: any) {
      showError(err.message);
      return;
    }

    // Wait briefly for initial scan results
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 5. Show peer picker
    const selectedPeer = await showPeerPicker(
      bleManager.getDiscoveredPeers(),
      () => bleManager.getDiscoveredPeers()
    );

    await bleManager.stopScanning();

    if (!selectedPeer) return;

    // 6. Connect to selected peer
    const connection = await bleManager.connectToPeer(selectedPeer.id);

    // 7. Key exchange
    session = createSession();

    // Read peer's public key
    const remotePubKey = await bleManager.readCharacteristic(
      connection,
      CHAR_PUBLIC_KEY_UUID_SHORT
    );

    // Write our public key
    await bleManager.writeCharacteristic(
      connection,
      CHAR_PUBLIC_KEY_UUID_SHORT,
      session.publicKeyDer
    );

    // Send KEY_EXCHANGE control command
    await bleManager.writeCharacteristic(
      connection,
      CHAR_TRANSFER_CTRL_UUID_SHORT,
      serializeControlCommand(ControlCommand.KEY_EXCHANGE, session.publicKeyDer)
    );

    // Complete key exchange
    const verificationCode = completeKeyExchange(session, remotePubKey);

    // 8. Show verification code
    const verified = await showVerificationCode(verificationCode, selectedPeer.name);
    if (!verified) {
      await bleManager.writeCharacteristic(
        connection,
        CHAR_TRANSFER_CTRL_UUID_SHORT,
        serializeControlCommand(ControlCommand.ERROR)
      );
      await bleManager.disconnect(connection);
      destroySession(session);
      return;
    }

    // 9. Send transfer request with metadata
    const metadata = serializeTransferMetadata({
      fileSize: contentBuffer.length,
      keyCount: keyNames.length,
      keyNames,
      fileName,
    });

    // Encrypt metadata
    const encryptedMetadata = encrypt(session, metadata);
    const metadataWire = serializePayload(encryptedMetadata);

    await bleManager.writeCharacteristic(
      connection,
      CHAR_TRANSFER_CTRL_UUID_SHORT,
      serializeControlCommand(ControlCommand.TRANSFER_REQUEST, metadataWire)
    );

    // 10. Wait for accept/reject
    const accepted = await waitForControlResponse(bleManager, connection);
    if (!accepted) {
      showError('Transfer was declined by the recipient.');
      await bleManager.disconnect(connection);
      destroySession(session);
      return;
    }

    // 11. Encrypt and send data
    await showTransferProgress('EnvDrop: Sending file...', async (progress, token) => {
      const encryptedData = encrypt(session!, contentBuffer);
      const wireData = serializePayload(encryptedData);

      const transfer = new ChunkedTransfer();
      const packets = transfer.createPackets(wireData);

      for (let i = 0; i < packets.length; i++) {
        if (token.isCancellationRequested) {
          await bleManager.writeCharacteristic(
            connection,
            CHAR_TRANSFER_CTRL_UUID_SHORT,
            serializeControlCommand(ControlCommand.ERROR)
          );
          throw new Error('Transfer cancelled');
        }

        await bleManager.writeCharacteristic(
          connection,
          CHAR_DATA_CHANNEL_UUID_SHORT,
          packets[i]
        );

        const percent = Math.round(((i + 1) / packets.length) * 100);
        progress.report({
          message: `${percent}%`,
          increment: (1 / packets.length) * 100,
        });

        // Small delay to avoid overwhelming BLE
        await new Promise(resolve => setTimeout(resolve, 10));
      }

      // Send ACK
      await bleManager.writeCharacteristic(
        connection,
        CHAR_TRANSFER_CTRL_UUID_SHORT,
        serializeControlCommand(ControlCommand.ACK)
      );
    });

    // 12. Success
    showTransferSuccess(fileName, 'sent');
    await bleManager.disconnect(connection);
  } catch (err: any) {
    showError(`Transfer failed: ${err.message}`);
  } finally {
    if (session && !session.destroyed) {
      destroySession(session);
    }
  }
}

async function promptForFile(): Promise<vscode.Uri | undefined> {
  const uris = await vscode.window.showOpenDialog({
    canSelectMany: false,
    filters: { 'Env Files': ['env', 'env.*'] },
    title: 'Select .env file to share',
  });
  return uris?.[0];
}

async function waitForControlResponse(
  bleManager: BLEManager,
  connection: Connection
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timeout = setTimeout(() => {
      resolve(false);
    }, 30_000);

    const handler = (data: Buffer) => {
      const command = data.readUInt8(0);
      if (command === ControlCommand.ACCEPT) {
        clearTimeout(timeout);
        bleManager.removeListener('controlCommand', handler);
        resolve(true);
      } else if (command === ControlCommand.REJECT || command === ControlCommand.ERROR) {
        clearTimeout(timeout);
        bleManager.removeListener('controlCommand', handler);
        resolve(false);
      }
    };

    bleManager.on('controlCommand', handler);
  });
}

// Re-export Connection type for the waitForControlResponse function
type Connection = import('../ble/manager').Connection;
