// Lets plain Node (type stripping) run the repo's TypeScript: the domain code imports "./money", not "./money.ts".
// Used by `npm run seed:test-group`; adds no dependency.
import { register } from 'node:module';

register('./ts-resolve.mjs', import.meta.url);
