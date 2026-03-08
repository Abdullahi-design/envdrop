import * as vscode from 'vscode';
import * as os from 'os';

const CONFIG_SECTION = 'envdrop';

export function getConfig(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration(CONFIG_SECTION);
}

export function getDeviceName(): string {
  const configured = getConfig().get<string>('deviceName', '');
  return configured || os.hostname();
}

export function getAutoStart(): boolean {
  return getConfig().get<boolean>('autoStart', true);
}

export function getTrustedDevices(): string[] {
  return getConfig().get<string[]>('trustedDevices', []);
}

export function getAllowedPatterns(): string[] {
  return getConfig().get<string[]>('allowedPatterns', [
    '.env', '.env.*', '.env.local', '.env.development', '.env.production',
  ]);
}

export function getSaveLocation(): 'projectRoot' | 'ask' {
  return getConfig().get<'projectRoot' | 'ask'>('saveLocation', 'projectRoot');
}

export function getShowKeyPreview(): boolean {
  return getConfig().get<boolean>('showKeyPreview', true);
}

/**
 * Check if a filename matches the allowed patterns for sharing.
 */
export function isFileAllowed(fileName: string): boolean {
  const patterns = getAllowedPatterns();
  return patterns.some(pattern => {
    if (pattern.includes('*')) {
      // Convert glob-like pattern to regex
      const regex = new RegExp('^' + pattern.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$');
      return regex.test(fileName);
    }
    return fileName === pattern;
  });
}
