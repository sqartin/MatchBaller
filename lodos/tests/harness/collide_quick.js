// Short collide_audit.js run (first N probes) for timing / quick checks.
globalThis.__auditProbes = globalThis.__auditProbes || 6;
await import('./collide_audit.js');
