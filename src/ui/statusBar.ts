import * as vscode from 'vscode';

/**
 * Manages the EnvDrop status bar item.
 * Shows current BLE state and peer count.
 */
export class StatusBar {
  private item: vscode.StatusBarItem;
  private active: boolean = false;
  private peerCount: number = 0;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.item.command = 'envdrop.toggle';
    this.update();
  }

  setActive(active: boolean): void {
    this.active = active;
    this.update();
  }

  setPeerCount(count: number): void {
    this.peerCount = count;
    this.update();
  }

  show(): void {
    this.item.show();
  }

  hide(): void {
    this.item.hide();
  }

  dispose(): void {
    this.item.dispose();
  }

  private update(): void {
    if (this.active) {
      this.item.text = `$(broadcast) EnvDrop: Active (${this.peerCount} nearby)`;
      this.item.tooltip = 'Click to disable EnvDrop BLE';
      this.item.backgroundColor = undefined;
    } else {
      this.item.text = '$(circle-slash) EnvDrop: Off';
      this.item.tooltip = 'Click to enable EnvDrop BLE';
      this.item.backgroundColor = undefined;
    }
  }
}
