/** EnvDrop BLE Protocol Constants */

// Custom EnvDrop service UUID
export const ENVDROP_SERVICE_UUID = '0000ed00-0000-1000-8000-00805f9b34fb';

// GATT Characteristic UUIDs
export const CHAR_DEVICE_NAME_UUID = '0000ed01-0000-1000-8000-00805f9b34fb';
export const CHAR_PUBLIC_KEY_UUID = '0000ed02-0000-1000-8000-00805f9b34fb';
export const CHAR_TRANSFER_CTRL_UUID = '0000ed03-0000-1000-8000-00805f9b34fb';
export const CHAR_DATA_CHANNEL_UUID = '0000ed04-0000-1000-8000-00805f9b34fb';

// Noble/bleno use UUIDs without hyphens
export const ENVDROP_SERVICE_UUID_SHORT = ENVDROP_SERVICE_UUID.replace(/-/g, '');
export const CHAR_DEVICE_NAME_UUID_SHORT = CHAR_DEVICE_NAME_UUID.replace(/-/g, '');
export const CHAR_PUBLIC_KEY_UUID_SHORT = CHAR_PUBLIC_KEY_UUID.replace(/-/g, '');
export const CHAR_TRANSFER_CTRL_UUID_SHORT = CHAR_TRANSFER_CTRL_UUID.replace(/-/g, '');
export const CHAR_DATA_CHANNEL_UUID_SHORT = CHAR_DATA_CHANNEL_UUID.replace(/-/g, '');

// Control commands for TransferCtrl characteristic
export enum ControlCommand {
  KEY_EXCHANGE = 0x01,
  TRANSFER_REQUEST = 0x02,
  ACCEPT = 0x03,
  REJECT = 0x04,
  ACK = 0x05,
  ERROR = 0x06,
}

// Packet flags for DataChannel chunked transfer
export enum PacketFlag {
  FIRST = 0x01,
  LAST = 0x02,
  ACK_REQ = 0x04,
}

// Default BLE ATT overhead
const ATT_HEADER_SIZE = 3;
const DEFAULT_MTU = 23;
export const DEFAULT_CHUNK_SIZE = DEFAULT_MTU - ATT_HEADER_SIZE; // 20 bytes

// Packet header: seqNo (2 bytes) + flags (1 byte) = 3 bytes
const PACKET_HEADER_SIZE = 3;

export interface Packet {
  seqNo: number;
  flags: number;
  payload: Buffer;
}

export interface TransferMetadata {
  fileSize: number;
  keyCount: number;
  keyNames: string[];
  fileName: string;
}

/**
 * Serialize a packet into a Buffer for BLE transmission.
 * Format: [seqNo: uint16BE] [flags: uint8] [payload: uint8[]]
 */
export function serializePacket(packet: Packet): Buffer {
  const buf = Buffer.alloc(PACKET_HEADER_SIZE + packet.payload.length);
  buf.writeUInt16BE(packet.seqNo, 0);
  buf.writeUInt8(packet.flags, 2);
  packet.payload.copy(buf, PACKET_HEADER_SIZE);
  return buf;
}

/**
 * Deserialize a Buffer received from BLE into a Packet.
 */
export function deserializePacket(buf: Buffer): Packet {
  if (buf.length < PACKET_HEADER_SIZE) {
    throw new Error('Buffer too short to be a valid packet');
  }

  return {
    seqNo: buf.readUInt16BE(0),
    flags: buf.readUInt8(2),
    payload: Buffer.from(buf.subarray(PACKET_HEADER_SIZE)),
  };
}

/**
 * Chunk a data buffer into BLE packets for transmission.
 * First packet payload starts with uint32BE total size.
 */
export function chunkData(data: Buffer, chunkSize: number = DEFAULT_CHUNK_SIZE): Packet[] {
  const packets: Packet[] = [];
  const payloadChunkSize = chunkSize - PACKET_HEADER_SIZE;

  if (payloadChunkSize <= 0) {
    throw new Error('Chunk size too small for packet header');
  }

  // First packet includes 4-byte total size prefix
  const firstPayloadMaxSize = payloadChunkSize - 4;
  if (firstPayloadMaxSize <= 0) {
    throw new Error('Chunk size too small to include size header');
  }

  let offset = 0;
  let seqNo = 0;

  // First packet
  const firstPayloadSize = Math.min(firstPayloadMaxSize, data.length);
  const firstPayload = Buffer.alloc(4 + firstPayloadSize);
  firstPayload.writeUInt32BE(data.length, 0);
  data.copy(firstPayload, 4, 0, firstPayloadSize);
  offset = firstPayloadSize;

  let flags = PacketFlag.FIRST;
  if (offset >= data.length) {
    flags |= PacketFlag.LAST;
  }

  packets.push({ seqNo: seqNo++, flags, payload: firstPayload });

  // Remaining packets
  while (offset < data.length) {
    const end = Math.min(offset + payloadChunkSize, data.length);
    const payload = Buffer.from(data.subarray(offset, end));
    offset = end;

    let pktFlags = 0;
    if (offset >= data.length) {
      pktFlags |= PacketFlag.LAST;
    }

    packets.push({ seqNo: seqNo++, flags: pktFlags, payload });
  }

  return packets;
}

/**
 * Reassemble packets back into the original data buffer.
 * Packets must be provided in sequence order.
 */
export function reassemblePackets(packets: Packet[]): Buffer {
  if (packets.length === 0) {
    throw new Error('No packets to reassemble');
  }

  // Sort by sequence number
  const sorted = [...packets].sort((a, b) => a.seqNo - b.seqNo);

  // Validate first packet has FIRST flag
  if (!(sorted[0].flags & PacketFlag.FIRST)) {
    throw new Error('First packet missing FIRST flag');
  }

  // Validate last packet has LAST flag
  if (!(sorted[sorted.length - 1].flags & PacketFlag.LAST)) {
    throw new Error('Last packet missing LAST flag');
  }

  // Read total size from first packet
  const totalSize = sorted[0].payload.readUInt32BE(0);
  const result = Buffer.alloc(totalSize);
  let writeOffset = 0;

  for (let i = 0; i < sorted.length; i++) {
    const pkt = sorted[i];

    // Verify sequence continuity
    if (pkt.seqNo !== i) {
      throw new Error(`Missing packet at sequence ${i}, got ${pkt.seqNo}`);
    }

    let payloadData: Buffer;
    if (i === 0) {
      // First packet: skip the 4-byte total size prefix
      payloadData = pkt.payload.subarray(4);
    } else {
      payloadData = pkt.payload;
    }

    const copyLen = Math.min(payloadData.length, totalSize - writeOffset);
    payloadData.copy(result, writeOffset, 0, copyLen);
    writeOffset += copyLen;
  }

  if (writeOffset !== totalSize) {
    throw new Error(`Reassembled size ${writeOffset} does not match expected ${totalSize}`);
  }

  return result;
}

/**
 * Serialize a control command with optional payload.
 * Format: [command: uint8] [payload: uint8[]]
 */
export function serializeControlCommand(command: ControlCommand, payload?: Buffer): Buffer {
  const buf = Buffer.alloc(1 + (payload?.length ?? 0));
  buf.writeUInt8(command, 0);
  if (payload) {
    payload.copy(buf, 1);
  }
  return buf;
}

/**
 * Deserialize a control command buffer.
 */
export function deserializeControlCommand(buf: Buffer): { command: ControlCommand; payload: Buffer } {
  if (buf.length < 1) {
    throw new Error('Buffer too short for control command');
  }

  return {
    command: buf.readUInt8(0) as ControlCommand,
    payload: Buffer.from(buf.subarray(1)),
  };
}

/**
 * Serialize transfer metadata to JSON buffer.
 */
export function serializeTransferMetadata(metadata: TransferMetadata): Buffer {
  return Buffer.from(JSON.stringify(metadata), 'utf-8');
}

/**
 * Deserialize transfer metadata from JSON buffer.
 */
export function deserializeTransferMetadata(buf: Buffer): TransferMetadata {
  const json = buf.toString('utf-8');
  const parsed = JSON.parse(json);

  if (typeof parsed.fileSize !== 'number' || typeof parsed.keyCount !== 'number' || !Array.isArray(parsed.keyNames)) {
    throw new Error('Invalid transfer metadata');
  }

  return {
    fileSize: parsed.fileSize,
    keyCount: parsed.keyCount,
    keyNames: parsed.keyNames,
    fileName: parsed.fileName ?? '.env',
  };
}
