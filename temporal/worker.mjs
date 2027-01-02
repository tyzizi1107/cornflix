// Worker Temporal : écoute la file d'attente et exécute les activités réelles.
import { fileURLToPath } from 'node:url';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { NativeConnection, Worker } from '@temporalio/worker';
import * as activities from './activities.mjs';

export const taskQueue = 'cornflix-tmdb-import';
const workflowsPath = fileURLToPath(new URL('./workflows.mjs', import.meta.url));

const { connectionOptions, namespace } = loadClientConnectConfig();

async function main() {
  const connection = await NativeConnection.connect(connectionOptions);
  try {
    const worker = await Worker.create({
      connection,
      namespace: namespace ?? 'default',
      taskQueue,
      workflowsPath,
      activities,
    });
    console.log(`Worker Temporal démarré sur la file « ${taskQueue} ».`);
    await worker.run();
  } finally {
    await connection.close();
  }
}

main().catch((error) => {
  console.error('Le worker Temporal s’est arrêté sur une erreur :', error);
  process.exit(1);
});
