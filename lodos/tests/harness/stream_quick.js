// Short variant of stream_drive.js (150 s of driving) for quick checks.
globalThis.__streamMaxSec = 150;
await import('./stream_drive.js');
