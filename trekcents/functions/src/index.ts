// Cloud Functions entry point. Commands arrive from T06 onward; each one
// must call requireAccess (./access) before touching group data.
import { setGlobalOptions } from 'firebase-functions/v2';

// Mumbai, next to the production Firestore (spec 13.1). maxInstances caps
// runaway cost; a budget alert is not a hard cap.
setGlobalOptions({ region: 'asia-south1', maxInstances: 10 });

export {};
