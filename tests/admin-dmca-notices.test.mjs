import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adminDmcaNotices } from '../src/lib/admin-dmca-notices.mjs';

const reference = '6b34fa231d7aebaacc5b02f0';
test('la notification est liée au signalement sans exposer son contenu ou ses coordonnées', () => {
  const [notice] = adminDmcaNotices([{ _id: reference, status: 'pending', category: 'copyright', email: 'private@example.test', message: 'Données privées', name: 'Personne privée' }]);
  assert.equal(notice.id, `admin-dmca-${reference}`);
  assert.equal(notice.href, `/administration/dmca?report=${reference}`);
  assert.equal(notice.kind, 'adminDmca');
  assert.doesNotMatch(JSON.stringify(notice), /private@example|Données privées|Personne privée/);
});
test('les demandes traitées ne restent pas dans le centre de notifications', () => {
  assert.deepEqual(adminDmcaNotices([{ _id: reference, status: 'reviewed' }, { _id: 'bad', status: 'pending' }]), []);
});
test('le flux privé vérifie le rôle côté serveur et ne passe pas dans le cache partagé', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const route = read('src/app/api/notifications/admin/route.ts');
  assert.match(route, /getSessionUser\(\)/);
  assert.match(route, /user\?\.role !== "admin"/);
  assert.match(route, /private, no-store/);
  const provider = read('src/components/announcements/announcements-provider.tsx');
  assert.match(provider, /useAdminNotices\(!loading && user\?\.role === "admin" \? user.id : null\)/);
  const hook = read('src/components/announcements/use-admin-notices.ts');
  assert.match(hook, /snapshot\?\.account === account/);
});
