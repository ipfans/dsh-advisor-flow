import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('R-02-008/AC-01 compatibility evidence includes all ten installed and type-checked releases', () => {
    const rows = JSON.parse(readFileSync(new URL('../tasks/evidence/T-038/final-results.json', import.meta.url)));
    const versions = ['0.2.2-alpha.2', '0.2.2-alpha.3', ...[1, 2, 3, 4, 5].map(n => `0.2.2-rc.${n}`), ...[1, 2, 3].map(n => `0.2.3-alpha.${n}`)];
    assert.deepEqual(rows.map(row => row.version), versions);
    for (const row of rows) {
        assert.equal(row.typecheck, 'PASS');
        assert.equal(row.packedInstall, 'PASS');
        assert.equal(row.packedRuntime, row.version === '0.2.3-alpha.1' ? 'BLOCKED' : 'PASS');
    }
});
