// Serveur Temporal local pour le développement, avec sa Web UI.
// Historique en mémoire : tout est perdu à l'arrêt. Développement seulement.
import { TestWorkflowEnvironment } from '@temporalio/testing';

const env = await TestWorkflowEnvironment.createLocal({
  server: {
    port: 7233,
    ui: true,
    executable: { type: 'cached-download', version: 'v1.10.1' },
    startupTimeout: '1 minute',
  },
});

console.log('Serveur Temporal local prêt sur http://localhost:7233');
console.log('Web UI Temporal : http://localhost:8233');

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  try {
    await env.teardown();
  } finally {
    process.exit();
  }
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

// Garde le processus en vie jusqu'à SIGINT / SIGTERM.
setInterval(() => {}, 60000);
