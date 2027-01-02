// Starter Temporal : lance le workflow d'import manuel TMDB.
// ATTENTION : avec le worker lancé, ceci exécute de VRAIS appels (TMDB + MongoDB).
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';

const taskQueue = 'cornflix-tmdb-import';
const { connectionOptions, namespace } = loadClientConnectConfig();

async function main() {
  const [kind = 'film', query = '', mode = 'title', page = '1'] = process.argv.slice(2);
  const input = { kind, query, mode: mode === 'id' ? 'id' : 'title', page: Number(page) || 1 };
  if (!input.query) {
    console.error('Usage : npm run temporal:start -- <film|serie|anime> "<titre ou id TMDB>" [title|id] [page]');
    process.exit(1);
  }

  const connection = await Connection.connect(connectionOptions);
  try {
    const client = new Client({ connection, namespace: namespace ?? 'default' });
    const workflowId = `import-tmdb-${input.kind}-${Date.now()}`;
    console.log(`Démarrage du workflow ${workflowId} (appels réels TMDB et MongoDB).`);
    const result = await client.workflow.execute('importTmdbTitle', {
      taskQueue,
      workflowId,
      args: [input],
    });
    console.log('Import terminé :', JSON.stringify(result, null, 2));
  } finally {
    await connection.close();
  }
}

main().catch((error) => {
  console.error('Le starter a échoué :', error);
  process.exit(1);
});
