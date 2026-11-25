// Short variant of stream_drive.js (60 s of driving) for quick checks.
globalThis.__streamMaxSec = 60;
await import('./stream_drive.js');
