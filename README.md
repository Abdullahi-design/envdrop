# EnvDrop

Share `.env` files securely over Bluetooth. No servers, no cloud, no accounts.

## How It Works

```
Developer A                          Developer B
    |                                     |
    |  1. Right-click .env → "Share       |
    |     via EnvDrop"                    |
    |                                     |  2. EnvDrop auto-discovers
    |  3. Pick recipient from peer list   |     nearby peers
    |                                     |
    |  ── BLE Key Exchange ──────────>    |
    |  <── BLE Key Exchange ──────────    |
    |                                     |
    |  Both see verification code: 4827   |
    |  Both confirm match ✓               |
    |                                     |
    |  4. Encrypt .env with AES-256-GCM   |
    |  ── Encrypted transfer over BLE ──> |
    |                                     |  5. Decrypt & save to project
    |  Done. ~5 seconds.                  |
```

## Installation

### From VSIX (recommended during development)

```bash
cd envdrop
npm install
npm run build
npx vsce package
code --install-extension envdrop-0.1.0.vsix
```

### Native Module Rebuild

EnvDrop uses native BLE libraries that must be compiled against VS Code's Electron version:

```bash
npm run rebuild
```

If `@electron/rebuild` doesn't work, try:

```bash
# Find VS Code's Electron version
code --version  # note the Electron version

# Rebuild manually
npx node-gyp rebuild --target=<electron-version> --arch=x64 --dist-url=https://electronjs.org/headers
```

### macOS Permissions

On first launch, macOS will prompt for Bluetooth permission. Grant it to allow EnvDrop to discover and connect to nearby peers.

## Usage

### Sending a File

1. Right-click any `.env` file in the Explorer sidebar
2. Select **"Share via EnvDrop"**
3. Pick a recipient from the list of nearby peers
4. Confirm the 4-digit verification code matches on both devices
5. File is encrypted and transferred

[screenshot: right-click context menu showing "Share via EnvDrop"]

[screenshot: peer picker showing nearby devices]

[screenshot: verification code dialog]

### Receiving a File

1. Run **"EnvDrop: Start Receiving"** from the Command Palette (`Cmd+Shift+P`)
2. When a transfer request arrives, you'll see the sender's name and a preview of key names (no values)
3. Accept the transfer
4. The file is decrypted and saved to your project root

[screenshot: incoming transfer notification with key preview]

### Status Bar

The status bar shows EnvDrop's current state:
- `$(broadcast) EnvDrop: Active (2 nearby)` — BLE is on, 2 peers detected
- `$(circle-slash) EnvDrop: Off` — click to enable

[screenshot: status bar showing active state]

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `envdrop.autoStart` | `true` | Auto-start BLE when VS Code opens |
| `envdrop.deviceName` | OS hostname | Display name shown to peers |
| `envdrop.trustedDevices` | `[]` | Auto-accept transfers from these devices |
| `envdrop.allowedPatterns` | `[".env", ".env.*", ...]` | File patterns allowed for sharing |
| `envdrop.saveLocation` | `"projectRoot"` | Where to save received files |
| `envdrop.showKeyPreview` | `true` | Show key names before accepting |

## Security Model

EnvDrop is designed with a security-first approach:

1. **No network, no cloud.** Data travels only over Bluetooth Low Energy (~10m range). Nothing leaves your local airspace.

2. **Ephemeral keys.** Every transfer uses a fresh X25519 keypair. Keys are generated, used once, and destroyed. No key reuse, no stored secrets.

3. **Authenticated encryption.** File content is encrypted with AES-256-GCM after deriving a shared key via HKDF. The auth tag ensures tampering is detected.

4. **Verification codes.** Both peers see a 4-digit code derived from the key exchange. If the codes don't match, someone is intercepting the connection (MITM). Abort.

5. **Key preview.** Recipients see only key *names* (e.g., `DB_HOST`, `API_KEY`) before accepting — never values. You know what you're getting before you accept.

6. **Zero residual.** All cryptographic material (shared secrets, derived keys) is zeroed out in memory after each transfer.

## Supported Platforms

| Platform | Status | Notes |
|----------|--------|-------|
| macOS | Supported | CoreBluetooth via native bindings |
| Linux | Experimental | Requires BlueZ 5.x |
| Windows | Planned | WinRT BLE support coming |

## FAQ

**Is it safe?**
Yes. EnvDrop uses the same cryptographic primitives (X25519 + AES-256-GCM) used by Signal, WireGuard, and TLS 1.3. Each transfer generates fresh keys that are destroyed after use.

**What about Bluetooth range?**
BLE typically works within ~10 meters. Your `.env` file won't leave the room.

**Does it need internet?**
No. EnvDrop works entirely over Bluetooth. No internet, no servers, no accounts.

**Can I share other files?**
By default, only `.env` and `.env.*` patterns are allowed. You can customize this via the `envdrop.allowedPatterns` setting, but the extension is intentionally scoped to environment files.

**What if the transfer fails?**
EnvDrop handles disconnections gracefully. If a transfer is interrupted, both sides clean up and you can retry. No partial files are saved.

**Can someone intercept the transfer?**
A Bluetooth MITM attack would require the attacker to be within BLE range and actively relay the connection. The verification code catches this — if the codes don't match, abort the transfer.

## Contributing

1. Clone the repo
2. `npm install`
3. `npm run rebuild` (rebuild native BLE modules for your Electron version)
4. Open in VS Code and press F5 to launch the Extension Development Host
5. Run `npm test` to run the test suite

### Project Structure

```
src/
├── extension.ts          # Entry point
├── commands/             # Send and receive command handlers
├── ble/                  # BLE protocol, scanning, advertising, transfer
├── crypto/               # X25519 key exchange + AES-256-GCM encryption
├── ui/                   # VS Code UI components
└── utils/                # .env parser, config wrapper
```

## License

MIT
