// Climb survey limited to decks / boats with ray diagnostics on failures (see climb_survey.js).
globalThis.__climbOnly = ['bridge', 'pier', 'jetty', 'boat']; globalThis.__climbDiag = true;
await import('./climb_survey.js');
