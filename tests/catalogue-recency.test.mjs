import test from 'node:test';
import assert from 'node:assert/strict';
import { activityTimestamp,latestActivity,sortCatalogueRecency,recentCatalogueEntries } from '../src/lib/catalogue-recency.mjs';
const now=Date.parse('2026-12-29T12:00:00Z');
test('la dernière mise à jour est triée après fusion et ignore les dates futures',()=>{
 const entries=[{id:'fiche-a',sourceUpdated:'2026-12-28T15:00:00Z'},{id:'sans-date',sourceUpdated:null},{id:'fiche-b',sourceUpdated:'2026-12-29T10:00:00Z'},{id:'futur',sourceUpdated:'2027-01-01'},{id:'ancien',sourceUpdated:'2026-12-14'}];
 assert.deepEqual(recentCatalogueEntries(entries,3,now).map(row=>row.id),['fiche-b','fiche-a','ancien']);
 assert.equal(sortCatalogueRecency(entries,now)[0].id,'fiche-b');assert.equal(activityTimestamp('2027-01-01',now),0);
 assert.equal(latestActivity(['2027-01-01','2026-12-28'],now),'2026-12-28T00:00:00.000Z');
});
