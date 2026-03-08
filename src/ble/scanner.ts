import { EventEmitter } from 'events';
import { ENVDROP_SERVICE_UUID_SHORT, CHAR_DEVICE_NAME_UUID_SHORT } from './protocol';

export interface DiscoveredPeer {
  id: string;
  name: string;
  rssi: number;
  peripheral: any; // noble peripheral object
  lastSeen: number;
}

const PEER_TIMEOUT_MS = 15_000; // Remove peers not seen for 15 seconds

/**
 * Wraps noble to scan for nearby EnvDrop peers.
 * Emits 'peerDiscovered', 'peerLost', and 'error' events.
 */
export class BLEScanner extends EventEmitter {
  private noble: any;
  private peers: Map<string, DiscoveredPeer> = new Map();
  private scanning: boolean = false;
  private cleanupInterval: ReturnType<typeof setInterval> | null = null;

  constructor(noble: any) {
    super();
    this.noble = noble;
  }

  async startScanning(): Promise<void> {
    if (this.scanning) {
      return;
    }

    return new Promise<void>((resolve, reject) => {
      const state = this.noble.state;
      if (state === 'poweredOn') {
        this.beginScan();
        resolve();
      } else if (state === 'poweredOff') {
        reject(new Error('Bluetooth is turned off. Please enable Bluetooth and try again.'));
      } else {
        // Wait for state change
        const onStateChange = (newState: string) => {
          if (newState === 'poweredOn') {
            this.noble.removeListener('stateChange', onStateChange);
            this.beginScan();
            resolve();
          } else if (newState === 'poweredOff' || newState === 'unsupported') {
            this.noble.removeListener('stateChange', onStateChange);
            reject(new Error(`Bluetooth is ${newState}. Please enable Bluetooth.`));
          }
        };
        this.noble.on('stateChange', onStateChange);
      }
    });
  }

  private beginScan(): void {
    this.scanning = true;

    this.noble.on('discover', this.onDiscover);

    // Scan for EnvDrop service UUID, allow duplicates for RSSI updates
    this.noble.startScanning([ENVDROP_SERVICE_UUID_SHORT], true);

    // Periodically clean up stale peers
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [id, peer] of this.peers) {
        if (now - peer.lastSeen > PEER_TIMEOUT_MS) {
          this.peers.delete(id);
          this.emit('peerLost', peer);
        }
      }
    }, 5000);
  }

  private onDiscover = async (peripheral: any): Promise<void> => {
    const id = peripheral.id || peripheral.uuid;
    const existingPeer = this.peers.get(id);

    if (existingPeer) {
      existingPeer.rssi = peripheral.rssi;
      existingPeer.lastSeen = Date.now();
      return;
    }

    // Extract device name from advertisement data or local name
    let name = peripheral.advertisement?.localName || `EnvDrop Device (${id.substring(0, 6)})`;

    const peer: DiscoveredPeer = {
      id,
      name,
      rssi: peripheral.rssi,
      peripheral,
      lastSeen: Date.now(),
    };

    this.peers.set(id, peer);
    this.emit('peerDiscovered', peer);
  };

  async stopScanning(): Promise<void> {
    if (!this.scanning) {
      return;
    }

    this.noble.stopScanning();
    this.noble.removeListener('discover', this.onDiscover);
    this.scanning = false;

    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
  }

  getDiscoveredPeers(): DiscoveredPeer[] {
    return Array.from(this.peers.values());
  }

  getPeerCount(): number {
    return this.peers.size;
  }

  clearPeers(): void {
    this.peers.clear();
  }

  isScanning(): boolean {
    return this.scanning;
  }
}
