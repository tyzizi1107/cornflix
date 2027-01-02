// Test isolé : serveur Temporal local + activités factices aux VRAIS noms.
// Aucune activité réelle n'est exécutée : ni TMDB, ni MongoDB.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';

const workflowsPath = fileURLToPath(new URL('./workflows.mjs', import.meta.url));
const taskQueue = 'cornflix-tmdb-import-check';

test('importTmdbTitle réessaie une activité en échec puis termine', async () => {
  const env = await TestWorkflowEnvironment.createLocal({
    server: {
      executable: { type: 'cached-download', version: 'v1.10.1' },
      startupTimeout: '1 minute',
    },
  });

  const attempts = { search: 0, enrich: 0, import: 0 };

  const activities = {
    async searchManualTmdb(kind, query, mode, page) {
      attempts.search += 1;
      return {
        items: [
          {
            id: `movie-550`,
            tmdbId: 550,
            type: kind,
            titre: query,
            date: '2026-01-01',
            affiche: null,
            synopsis: '',
            added: false,
            href: '/film/550',
          },
        ],
        page,
        pages: 1,
      };
    },
    async enrichManualTmdb(kind, query) {
      attempts.enrich += 1;
      if (attempts.enrich === 1) throw new Error('TMDB indisponible (panne simulée).');
      return {
        tmdbId: 550,
        titre: query,
        date: '2026-01-01',
        affiche: null,
        banniere: null,
        logo: null,
        synopsis: '',
        genres: [],
        autresNoms: [],
      };
    },
    async importManualTmdb(kind, tmdbId) {
      attempts.import += 1;
      return {
        item: {
          id: `${kind === 'film' ? 'movie' : 'tv'}-${tmdbId}`,
          tmdbId,
          type: kind,
          titre: 'Titre factice',
          date: '2026-01-01',
          affiche: null,
          synopsis: '',
          added: true,
          href: `/film/${tmdbId}`,
        },
        created: true,
      };
    },
  };

  try {
    const worker = await Worker.create({
      connection: env.nativeConnection,
      namespace: env.namespace ?? 'default',
      taskQueue,
      workflowsPath,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute('importTmdbTitle', {
        taskQueue,
        workflowId: `check-import-tmdb-${Date.now()}`,
        args: [{ kind: 'film', query: 'Film factice', mode: 'title', page: 1 }],
      }),
    );

    assert.equal(result.tmdbId, 550);
    assert.equal(result.created, true);
    assert.equal(attempts.search, 1);
    assert.equal(attempts.enrich, 2, 'enrichManualTmdb doit être tenté exactement deux fois');
    assert.equal(attempts.import, 1);
  } finally {
    await env.teardown();
  }
});
