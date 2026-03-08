import { EventEmitter } from 'events';
import { BLEScanner, DiscoveredPeer } from './scanner';
import { BLEAdvertiser } from './advertiser';
import { ChunkedTransfer } from './transfer';
import {
  CHAR_DEVICE_NAME_UUID_SHORT,
  CHAR_PUBLIC_KEY_UUID_SHORT,
  CHAR_TRANSFER_CTRL_UUID_SHORT,
  CHAR_DATA_CHANNEL_UUID_SHORT,
  ENVDROP_SERVICE_UUID_SHORT,
} from './protocol';

export interface Peer {
  id: string;
  name: string;
  rssi: number;
}

export interface Connection {
  peerId: string;
  peripheral: any;
  characteristics: Map<string, any>;
}

/**
 * Manages the BLE lifecycle — initializes noble/bleno, provides
 * high-level scanning, advertising, connection, and data transfer APIs.
 */
export class BLEManager extends EventEmitter {
  private noble: any = null;
  private bleno: any = null;
  private scanner: BLEScanner | null = null;
  private advertiser: BLEAdvertiser | null = null;
  private isInitialized: boolean = false;
  private _isAdvertising: boolean = false;
  private _isScanning: boolean = false;
  private connections: Map<string, Connection> = new Map();
  private deviceName: string;

  constructor(deviceName: string) {
    super();
    this.deviceName = deviceName;
  }

  async initialize(): Promise<void> {
    if (this.isInitialized) {
      return;
    }

    try {
      // Dynamic import to handle missing native modules gracefully
      this.noble = require('@stoprocent/noble');
    } catch {
      try {
        this.noble = require('@abandonware/noble');
      } catch {
        throw new Error(
          'BLE libraries not available. Install @stoprocent/noble or @abandonware/noble and rebuild for your Electron version.'
        );
      }
    }

    try {
      this.bleno = require('@stoprocent/bleno');
    } catch {
      try {
        this.bleno = require('@abandonware/bleno');
      } catch {
        throw new Error(
          'BLE peripheral library not available. Install @stoprocent/bleno or @abandonware/bleno.'
        );
      }
    }

    this.scanner = new BLEScanner(this.noble);
    this.advertiser = new BLEAdvertiser(this.bleno, this.deviceName);

    // Forward scanner events
    this.scanner.on('peerDiscovered', (peer: DiscoveredPeer) => {
      this.emit('peerDiscovered', peer);
    });
    this.scanner.on('peerLost', (peer: DiscoveredPeer) => {
      this.emit('peerLost', peer);
    });

    // Forward advertiser events
    this.advertiser.on('publicKeyReceived', (data: Buffer) => {
      this.emit('publicKeyReceived', data);
    });
    this.advertiser.on('controlCommand', (data: Buffer) => {
      this.emit('controlCommand', data);
    });

    this.isInitialized = true;
  }

  async startAdvertising(publicKeyDer?: Buffer): Promise<void> {
    this.ensureInitialized();

    if (publicKeyDer) {
      this.advertiser!.setPublicKey(publicKeyDer);
    }

    await this.advertiser!.startAdvertising();
    this._isAdvertising = true;
    this.emit('advertisingStateChanged', true);
  }

  async stopAdvertising(): Promise<void> {
    if (!this.advertiser) return;
    await this.advertiser.stopAdvertising();
    this._isAdvertising = false;
    this.emit('advertisingStateChanged', false);
  }

  async startScanning(): Promise<void> {
    this.ensureInitialized();
    await this.scanner!.startScanning();
    this._isScanning = true;
  }

  async stopScanning(): Promise<void> {
    if (!this.scanner) return;
    await this.scanner.stopScanning();
    this._isScanning = false;
  }

  getDiscoveredPeers(): DiscoveredPeer[] {
    return this.scanner?.getDiscoveredPeers() ?? [];
  }

  getPeerCount(): number {
    return this.scanner?.getPeerCount() ?? 0;
  }

  /**
   * Connect to a discovered peer and discover EnvDrop characteristics.
   */
  async connectToPeer(peerId: string): Promise<Connection> {
    this.ensureInitialized();

    const peers = this.scanner!.getDiscoveredPeers();
    const peer = peers.find(p => p.id === peerId);
    if (!peer) {
      throw new Error(`Peer ${peerId} not found`);
    }

    const peripheral = peer.peripheral;

    return new Promise<Connection>((resolve, reject) => {
      peripheral.connect((err: Error | null) => {
        if (err) {
          reject(new Error(`Failed to connect to peer: ${err.message}`));
          return;
        }

        // Discover EnvDrop service and characteristics
        peripheral.discoverSomeServicesAndCharacteristics(
          [ENVDROP_SERVICE_UUID_SHORT],
          [
            CHAR_DEVICE_NAME_UUID_SHORT,
            CHAR_PUBLIC_KEY_UUID_SHORT,
            CHAR_TRANSFER_CTRL_UUID_SHORT,
            CHAR_DATA_CHANNEL_UUID_SHORT,
          ],
          (discoverErr: Error | null, _services: any[], characteristics: any[]) => {
            if (discoverErr) {
              peripheral.disconnect();
              reject(new Error(`Failed to discover services: ${discoverErr.message}`));
              return;
            }

            const charMap = new Map<string, any>();
            for (const char of characteristics) {
              charMap.set(char.uuid, char);
            }

            const connection: Connection = {
              peerId,
              peripheral,
              characteristics: charMap,
            };

            this.connections.set(peerId, connection);
            this.emit('connected', peerId);
            resolve(connection);
          }
        );
      });
    });
  }

  /**
   * Read a characteristic value from a connected peer.
   */
  async readCharacteristic(connection: Connection, charUuid: string): Promise<Buffer> {
    const char = connection.characteristics.get(charUuid);
    if (!char) {
      throw new Error(`Characteristic ${charUuid} not found`);
    }

    return new Promise<Buffer>((resolve, reject) => {
      char.read((err: Error | null, data: Buffer) => {
        if (err) {
          reject(new Error(`Failed to read characteristic: ${err.message}`));
          return;
        }
        resolve(data);
      });
    });
  }

  /**
   * Write data to a characteristic on a connected peer.
   */
  async writeCharacteristic(connection: Connection, charUuid: string, data: Buffer): Promise<void> {
    const char = connection.characteristics.get(charUuid);
    if (!char) {
      throw new Error(`Characteristic ${charUuid} not found`);
    }

    return new Promise<void>((resolve, reject) => {
      char.write(data, false, (err: Error | null) => {
        if (err) {
          reject(new Error(`Failed to write characteristic: ${err.message}`));
          return;
        }
        resolve();
      });
    });
  }

  /**
   * Subscribe to notifications on a characteristic.
   */
  async subscribeCharacteristic(
    connection: Connection,
    charUuid: string,
    callback: (data: Buffer) => void
  ): Promise<void> {
    const char = connection.characteristics.get(charUuid);
    if (!char) {
      throw new Error(`Characteristic ${charUuid} not found`);
    }

    char.on('data', callback);

    return new Promise<void>((resolve, reject) => {
      char.subscribe((err: Error | null) => {
        if (err) {
          reject(new Error(`Failed to subscribe: ${err.message}`));
          return;
        }
        resolve();
      });
    });
  }

  /**
   * Send data over BLE using chunked transfer via the advertiser's DataChannel.
   */
  sendDataNotification(data: Buffer): boolean {
    if (!this.advertiser) return false;
    return this.advertiser.sendDataNotification(data);
  }

  /**
   * Send a control notification via the advertiser's TransferCtrl.
   */
  sendControlNotification(data: Buffer): boolean {
    if (!this.advertiser) return false;
    return this.advertiser.sendControlNotification(data);
  }

  async disconnect(connection: Connection): Promise<void> {
    return new Promise<void>((resolve) => {
      connection.peripheral.disconnect(() => {
        this.connections.delete(connection.peerId);
        this.emit('disconnected', connection.peerId);
        resolve();
      });
    });
  }

  async cleanup(): Promise<void> {
    // Disconnect all peers
    for (const connection of this.connections.values()) {
      try {
        await this.disconnect(connection);
      } catch {
        // Best effort cleanup
      }
    }

    await this.stopScanning();
    await this.stopAdvertising();

    this.connections.clear();
    this.isInitialized = false;
  }

  isActive(): boolean {
    return this._isAdvertising || this._isScanning;
  }

  get isAdvertisingActive(): boolean {
    return this._isAdvertising;
  }

  get isScanningActive(): boolean {
    return this._isScanning;
  }

  private ensureInitialized(): void {
    if (!this.isInitialized) {
      throw new Error('BLEManager not initialized. Call initialize() first.');
    }
  }
}
