import {fileURLToPath} from 'node:url';
import {executeObservation} from '../src/project-bootstrap-observation-runtime.mjs';
try {
  const receipt=await executeObservation({consumerRoot:process.cwd(),runtimeRoot:fileURLToPath(new URL('../',import.meta.url))});
  console.log('Read-only baseline observed: '+receipt.openIssuesObserved+' open issues.');
} catch {
  console.error('Observation unavailable; no proof accepted.');
  process.exitCode=1;
}
