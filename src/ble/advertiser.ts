import { EventEmitter } from 'events';
import {
  ENVDROP_SERVICE_UUID_SHORT,
  CHAR_DEVICE_NAME_UUID_SHORT,
  CHAR_PUBLIC_KEY_UUID_SHORT,
  CHAR_TRANSFER_CTRL_UUID_SHORT,
  CHAR_DATA_CHANNEL_UUID_SHORT,
} from './protocol';

/**
 * Wraps bleno to advertise this device as an EnvDrop peripheral.
 * Sets up GATT service with the EnvDrop characteristics.
 * Emits 'connected', 'disconnected', 'publicKeyReceived', 'controlCommand', 'error'.
 */
export class BLEAdvertiser extends EventEmitter {
  private bleno: any;
  private advertising: boolean = false;
  private deviceName: string;
  private publicKeyDer: Buffer | null = null;
  private transferCtrlChar: any = null;
  private dataChannelChar: any = null;

  constructor(bleno: any, deviceName: string) {
    super();
    this.bleno = bleno;
    this.deviceName = deviceName;
  }

  setPublicKey(publicKeyDer: Buffer): void {
    this.publicKeyDer = publicKeyDer;
  }

  async startAdvertising(): Promise<void> {
    if (this.advertising) {
      return;
    }

    return new Promise<void>((resolve, reject) => {
      const state = this.bleno.state;

      const startAdv = () => {
        const characteristics = this.createCharacteristics();
        const service = new this.bleno.PrimaryService({
          uuid: ENVDROP_SERVICE_UUID_SHORT,
          characteristics,
        });

        this.bleno.setServices([service], (err: Error | null) => {
          if (err) {
            reject(new Error(`Failed to set BLE services: ${err.message}`));
            return;
          }

          this.bleno.startAdvertising(this.deviceName, [ENVDROP_SERVICE_UUID_SHORT], (advErr: Error | null) => {
            if (advErr) {
              reject(new Error(`Failed to start advertising: ${advErr.message}`));
              return;
            }
            this.advertising = true;
            resolve();
          });
        });
      };

      if (state === 'poweredOn') {
        startAdv();
      } else if (state === 'poweredOff') {
        reject(new Error('Bluetooth is turned off. Please enable Bluetooth.'));
      } else {
        const onStateChange = (newState: string) => {
          if (newState === 'poweredOn') {
            this.bleno.removeListener('stateChange', onStateChange);
            startAdv();
          } else if (newState === 'poweredOff' || newState === 'unsupported') {
            this.bleno.removeListener('stateChange', onStateChange);
            reject(new Error(`Bluetooth is ${newState}.`));
          }
        };
        this.bleno.on('stateChange', onStateChange);
      }
    });
  }

  async stopAdvertising(): Promise<void> {
    if (!this.advertising) {
      return;
    }

    this.bleno.stopAdvertising();
    this.advertising = false;
  }

  /**
   * Send data via the DataChannel characteristic (notify).
   */
  sendDataNotification(data: Buffer): boolean {
    if (!this.dataChannelChar) {
      return false;
    }
    return this.dataChannelChar.updateValueCallback?.(data) ?? false;
  }

  /**
   * Send a control notification via TransferCtrl.
   */
  sendControlNotification(data: Buffer): boolean {
    if (!this.transferCtrlChar) {
      return false;
    }
    return this.transferCtrlChar.updateValueCallback?.(data) ?? false;
  }

  isAdvertising(): boolean {
    return this.advertising;
  }

  private createCharacteristics(): any[] {
    const Characteristic = this.bleno.Characteristic;
    const self = this;

    // DeviceName — Read
    const deviceNameChar = new Characteristic({
      uuid: CHAR_DEVICE_NAME_UUID_SHORT,
      properties: ['read'],
      onReadRequest(offset: number, callback: (result: number, data?: Buffer) => void) {
        const data = Buffer.from(self.deviceName, 'utf-8');
        callback(Characteristic.RESULT_SUCCESS, data.subarray(offset));
      },
    });

    // PublicKey — Read, Write
    const publicKeyChar = new Characteristic({
      uuid: CHAR_PUBLIC_KEY_UUID_SHORT,
      properties: ['read', 'write'],
      onReadRequest(offset: number, callback: (result: number, data?: Buffer) => void) {
        if (!self.publicKeyDer) {
          callback(Characteristic.RESULT_UNLIKELY_ERROR);
          return;
        }
        callback(Characteristic.RESULT_SUCCESS, self.publicKeyDer.subarray(offset));
      },
      onWriteRequest(data: Buffer, _offset: number, _withoutResponse: boolean, callback: (result: number) => void) {
        self.emit('publicKeyReceived', data);
        callback(Characteristic.RESULT_SUCCESS);
      },
    });

    // TransferCtrl — Write, Notify
    const transferCtrlChar = new Characteristic({
      uuid: CHAR_TRANSFER_CTRL_UUID_SHORT,
      properties: ['write', 'notify'],
      onWriteRequest(data: Buffer, _offset: number, _withoutResponse: boolean, callback: (result: number) => void) {
        self.emit('controlCommand', data);
        callback(Characteristic.RESULT_SUCCESS);
      },
      onSubscribe(_maxValueSize: number, updateValueCallback: (data: Buffer) => void) {
        transferCtrlChar.updateValueCallback = updateValueCallback;
      },
      onUnsubscribe() {
        transferCtrlChar.updateValueCallback = null;
      },
    });
    this.transferCtrlChar = transferCtrlChar;

    // DataChannel — Notify
    const dataChannelChar = new Characteristic({
      uuid: CHAR_DATA_CHANNEL_UUID_SHORT,
      properties: ['notify'],
      onSubscribe(_maxValueSize: number, updateValueCallback: (data: Buffer) => void) {
        dataChannelChar.updateValueCallback = updateValueCallback;
      },
      onUnsubscribe() {
        dataChannelChar.updateValueCallback = null;
      },
    });
    this.dataChannelChar = dataChannelChar;

    return [deviceNameChar, publicKeyChar, transferCtrlChar, dataChannelChar];
  }
}
