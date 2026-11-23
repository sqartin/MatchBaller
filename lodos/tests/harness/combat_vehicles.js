// The vehicles factory for the combat entries: the REAL system when it is no longer a stub, the fake otherwise.
// Kept apart from combat_fakes.js so entries that need no vehicles do not bundle the vehicle modules.
import { createVehicles } from '../../src/entities/vehicles.js';
import { pick, fakeVehicles } from './combat_fakes.js';

export const pickVehicles = pick('vehicles', createVehicles, fakeVehicles);
