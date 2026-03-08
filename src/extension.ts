import * as vscode from 'vscode';
import { BLEManager } from './ble/manager';
import { StatusBar } from './ui/statusBar';
import { getDeviceName, getAutoStart } from './utils/config';
import { executeSendCommand } from './commands/send';
import { executeReceiveCommand } from './commands/receive';
import { showError, showWarning } from './ui/notifications';

let bleManager: BLEManager | null = null;
let statusBar: StatusBar | null = null;
let peerCountInterval: ReturnType<typeof setInterval> | null = null;

interface TransferHistoryEntry {
  timestamp: number;
  direction: 'sent' | 'received';
  fileName: string;
  peerName: string;
}

const transferHistory: TransferHistoryEntry[] = [];

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const deviceName = getDeviceName();
  bleManager = new BLEManager(deviceName);
  statusBar = new StatusBar();
  statusBar.show();

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand('envdrop.send', (fileUri?: vscode.Uri) => {
      if (!bleManager) {
        showError('EnvDrop not initialized.');
        return;
      }
      executeSendCommand(bleManager, fileUri);
    }),

    vscode.commands.registerCommand('envdrop.receive', () => {
      if (!bleManager) {
        showError('EnvDrop not initialized.');
        return;
      }
      executeReceiveCommand(bleManager);
    }),

    vscode.commands.registerCommand('envdrop.toggle', async () => {
      if (!bleManager || !statusBar) return;

      if (bleManager.isActive()) {
        await bleManager.stopAdvertising();
        await bleManager.stopScanning();
        statusBar.setActive(false);
        statusBar.setPeerCount(0);
        stopPeerCountUpdates();
      } else {
        try {
          await bleManager.initialize();
          await bleManager.startAdvertising();
          await bleManager.startScanning();
          statusBar.setActive(true);
          startPeerCountUpdates();
        } catch (err: any) {
          showError(err.message);
          statusBar.setActive(false);
        }
      }
    }),

    vscode.commands.registerCommand('envdrop.history', () => {
      if (transferHistory.length === 0) {
        vscode.window.showInformationMessage('EnvDrop: No transfer history yet.');
        return;
      }

      const items = transferHistory.map(entry => {
        const date = new Date(entry.timestamp).toLocaleString();
        const icon = entry.direction === 'sent' ? '$(arrow-up)' : '$(arrow-down)';
        return {
          label: `${icon} ${entry.fileName}`,
          description: `${entry.direction} ${entry.direction === 'sent' ? 'to' : 'from'} ${entry.peerName}`,
          detail: date,
        };
      });

      vscode.window.showQuickPick(items, {
        title: 'EnvDrop Transfer History',
        placeHolder: 'Recent transfers',
      });
    })
  );

  // Register status bar for cleanup
  context.subscriptions.push({ dispose: () => statusBar?.dispose() });

  // Auto-start if configured
  if (getAutoStart()) {
    try {
      await bleManager.initialize();
      await bleManager.startAdvertising();
      await bleManager.startScanning();
      statusBar.setActive(true);
      startPeerCountUpdates();
    } catch (err: any) {
      // Don't show an error on auto-start failure — BLE may not be available
      console.warn('EnvDrop: Auto-start failed:', err.message);
      statusBar.setActive(false);
    }
  }
}

export async function deactivate(): Promise<void> {
  stopPeerCountUpdates();

  if (bleManager) {
    await bleManager.cleanup();
    bleManager = null;
  }

  if (statusBar) {
    statusBar.dispose();
    statusBar = null;
  }
}

function startPeerCountUpdates(): void {
  stopPeerCountUpdates();
  peerCountInterval = setInterval(() => {
    if (bleManager && statusBar) {
      statusBar.setPeerCount(bleManager.getPeerCount());
    }
  }, 3000);
}

function stopPeerCountUpdates(): void {
  if (peerCountInterval) {
    clearInterval(peerCountInterval);
    peerCountInterval = null;
  }
}

/**
 * Add a transfer to the history log.
 */
export function addToHistory(entry: Omit<TransferHistoryEntry, 'timestamp'>): void {
  transferHistory.unshift({
    ...entry,
    timestamp: Date.now(),
  });

  // Keep only the last 50 entries
  if (transferHistory.length > 50) {
    transferHistory.length = 50;
  }
}
