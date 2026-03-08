import { EventEmitter } from 'events';
import {
  Packet,
  PacketFlag,
  chunkData,
  reassemblePackets,
  serializePacket,
  deserializePacket,
  DEFAULT_CHUNK_SIZE,
} from './protocol';

export interface TransferProgress {
  bytesTransferred: number;
  totalBytes: number;
  percent: number;
}

/**
 * Handles chunked data transfer over BLE GATT characteristics.
 * Splits large buffers into MTU-sized packets and reassembles them.
 */
export class ChunkedTransfer extends EventEmitter {
  private receivedPackets: Map<number, Packet> = new Map();
  private totalSize: number = 0;
  private totalSizeKnown: boolean = false;
  private bytesReceived: number = 0;
  private complete: boolean = false;

  constructor(private mtu: number = DEFAULT_CHUNK_SIZE + 3) {
    super();
  }

  /**
   * Chunk data into packets ready for BLE transmission.
   */
  createPackets(data: Buffer): Buffer[] {
    const chunkSize = this.mtu;
    const packets = chunkData(data, chunkSize);
    return packets.map(pkt => serializePacket(pkt));
  }

  /**
   * Process an incoming packet buffer. Emits 'progress' and 'complete' events.
   */
  receivePacket(raw: Buffer): void {
    if (this.complete) {
      return;
    }

    const packet = deserializePacket(raw);
    this.receivedPackets.set(packet.seqNo, packet);

    // Extract total size from first packet
    if (packet.flags & PacketFlag.FIRST) {
      this.totalSize = packet.payload.readUInt32BE(0);
      this.totalSizeKnown = true;
      this.bytesReceived += packet.payload.length - 4;
    } else {
      this.bytesReceived += packet.payload.length;
    }

    // Emit progress
    if (this.totalSizeKnown && this.totalSize > 0) {
      const progress: TransferProgress = {
        bytesTransferred: Math.min(this.bytesReceived, this.totalSize),
        totalBytes: this.totalSize,
        percent: Math.min(100, Math.round((this.bytesReceived / this.totalSize) * 100)),
      };
      this.emit('progress', progress);
    }

    // Check if transfer is complete
    if (packet.flags & PacketFlag.LAST) {
      this.complete = true;
      try {
        const data = reassemblePackets(Array.from(this.receivedPackets.values()));
        this.emit('complete', data);
      } catch (err) {
        this.emit('error', err);
      }
    }
  }

  /**
   * Reset the transfer state for reuse.
   */
  reset(): void {
    this.receivedPackets.clear();
    this.totalSize = 0;
    this.totalSizeKnown = false;
    this.bytesReceived = 0;
    this.complete = false;
  }

  isComplete(): boolean {
    return this.complete;
  }

  getReceivedCount(): number {
    return this.receivedPackets.size;
  }
}
