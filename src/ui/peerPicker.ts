import * as vscode from 'vscode';
import { DiscoveredPeer } from '../ble/scanner';

interface PeerQuickPickItem extends vscode.QuickPickItem {
  peer: DiscoveredPeer;
}

/**
 * Show a QuickPick UI for selecting a nearby EnvDrop peer.
 * The picker stays open and updates as new peers are discovered.
 */
export async function showPeerPicker(
  initialPeers: DiscoveredPeer[],
  onRefresh: () => DiscoveredPeer[]
): Promise<DiscoveredPeer | undefined> {
  return new Promise<DiscoveredPeer | undefined>((resolve) => {
    const quickPick = vscode.window.createQuickPick<PeerQuickPickItem>();
    quickPick.title = 'Select EnvDrop Recipient';
    quickPick.placeholder = 'Scanning for nearby peers...';
    quickPick.busy = true;
    quickPick.matchOnDescription = true;

    const updateItems = (peers: DiscoveredPeer[]) => {
      quickPick.items = peers.map(peer => ({
        label: `$(broadcast) ${peer.name}`,
        description: `Signal: ${peer.rssi} dBm`,
        detail: `ID: ${peer.id.substring(0, 12)}...`,
        peer,
      }));

      if (peers.length === 0) {
        quickPick.placeholder = 'No EnvDrop peers found nearby. Make sure the recipient has EnvDrop active.';
      } else {
        quickPick.placeholder = `${peers.length} peer(s) found — select a recipient`;
      }
    };

    updateItems(initialPeers);

    // Refresh peer list periodically
    const refreshInterval = setInterval(() => {
      const peers = onRefresh();
      updateItems(peers);
    }, 2000);

    quickPick.onDidAccept(() => {
      const selected = quickPick.selectedItems[0];
      clearInterval(refreshInterval);
      quickPick.dispose();
      resolve(selected?.peer);
    });

    quickPick.onDidHide(() => {
      clearInterval(refreshInterval);
      quickPick.dispose();
      resolve(undefined);
    });

    quickPick.show();
  });
}
