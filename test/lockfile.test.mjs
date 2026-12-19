import {readFileSync} from 'node:fs';
import {expect, test} from 'vitest';

test('standalone registry packages have locked tarballs and integrity for downstream verification', () => {
    const {packages} = JSON.parse(readFileSync('package-lock.json', 'utf8'));
    for (const key of Object.keys(packages)) {
        if (!key || packages[key].link) continue;
        expect(packages[key].resolved, key).toMatch(/^https:\/\//);
        expect(packages[key].integrity, key).toMatch(/^sha(1|256|512)-[a-zA-Z0-9+/=]+$/);
    }
});
