// Numbers per quality + one busy street view (see building_ist.js).
import { run } from './building_ist.js';
await run({ only: ['kadikoy', 'levent'], aerial: false });
