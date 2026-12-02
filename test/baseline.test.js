import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { captureBaseline, collectBaselineReview } from '../lib/baseline.js';

function repo(t, committed = true) {
    const cwd = mkdtempSync(join(tmpdir(), 'advisor-baseline-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('init'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.invalid');
    writeFileSync(join(cwd, 'tracked'), 'original\n');
    if (committed) { git('add', '.'); git('commit', '-m', 'initial'); }
    return { cwd, git };
}

test('R-01-011/AC-01 dirty baseline excludes existing work and preserves HEAD, index, stash and untracked files', t => {
    const { cwd, git } = repo(t);
    writeFileSync(join(cwd, 'tracked'), 'before implementation\n');
    git('add', '.');
    writeFileSync(join(cwd, 'existing'), 'existing untracked\n');
    const before = [git('rev-parse', 'HEAD'), readFileSync(join(cwd, '.git/index')), git('stash', 'list')];
    const baseline = captureBaseline({ cwd, sessionId: 'one', reason: 'manual' });
    assert.equal(baseline.headCommitId, before[0]);
    assert.notEqual(baseline.snapshotId, baseline.headCommitId);
    assert.equal(baseline.dirtyAtCapture, true);
    assert.deepEqual(readFileSync(join(cwd, '.git/index')), before[1]);
    assert.equal(git('stash', 'list'), before[2]);
    assert.equal(collectBaselineReview(baseline).changed, false);
    writeFileSync(join(cwd, 'tracked'), 'implementation commit\n');
    git('add', 'tracked'); git('commit', '-m', 'implementation');
    writeFileSync(join(cwd, 'tracked'), 'implementation dirty\n');
    writeFileSync(join(cwd, 'new'), 'new private content\n');
    const review = collectBaselineReview(baseline);
    assert.equal(review.changed, true);
    assert.match(review.text, /implementation dirty/);
    assert.match(review.text, /implementation/);
    assert.match(review.text, /new.*[0-9]+ bytes/);
    assert.doesNotMatch(review.text, /new private content/);
    assert.match(review.text, /incomplete/i);
    assert.match(collectBaselineReview(baseline, { untrackedContent: true }).text, /new private content/);
});

test('clean and unborn repositories have truthful baseline IDs', t => {
    const clean = repo(t);
    const baseline = captureBaseline({ cwd: clean.cwd, sessionId: 's', reason: 'manual' });
    assert.equal(baseline.snapshotId, baseline.headCommitId);
    const unborn = repo(t, false);
    const empty = captureBaseline({ cwd: unborn.cwd, sessionId: 'u', reason: 'manual' });
    assert.equal(empty.headless, true);
    assert.equal(empty.headCommitId, '4b825dc642cb6eb9a060e54bf8d69288fbee4904');
    assert.equal(collectBaselineReview(empty).changed, false);
});

test('missing baseline objects fail instead of falling back to HEAD', t => {
    const { cwd } = repo(t);
    const baseline = captureBaseline({ cwd, sessionId: 's', reason: 'manual' });
    assert.throws(() => collectBaselineReview({ ...baseline, snapshotId: 'a'.repeat(40) }), /baseline|object/i);
});

test('R-01-011/AC-04 withheld and oversized changes are marked incomplete; redaction precedes truncation', t => {
    const { cwd } = repo(t);
    const baseline = captureBaseline({ cwd, sessionId: 's', reason: 'manual' });
    writeFileSync(join(cwd, 'tracked'), 'token=sk-123456789abcdef\nnew body\n'.repeat(1000));
    const withheld = collectBaselineReview(baseline, { discloseDiff: false });
    assert.equal(withheld.incomplete, true);
    assert.doesNotMatch(withheld.text, /new body/);
    const small = collectBaselineReview(baseline, { maxChars: 500 });
    assert.equal(small.incomplete, true);
    const redacted = collectBaselineReview(baseline, { redactSecrets: true, maxChars: 1000 });
    assert.doesNotMatch(redacted.text, /123456789abcdef/);
    assert.match(redacted.text, /REDACTED/);
    assert.match(small.text, /Truncated/);
    assert.ok(small.text.indexOf('Changed files:') < small.text.indexOf('Truncated'));
});

test('deleted pre-existing untracked file bodies remain private', t => {
    const { cwd } = repo(t);
    writeFileSync(join(cwd, 'private'), 'private baseline body\n');
    const baseline = captureBaseline({ cwd, sessionId: 's', reason: 'manual' });
    rmSync(join(cwd, 'private'));
    const diff = collectBaselineReview(baseline);
    assert.match(diff.text, /deleted baseline untracked file/);
    assert.doesNotMatch(diff.text, /private baseline body/);
    assert.equal(diff.incomplete, true);
});

test('rewritten history retains the original snapshot and notes the rewrite', t => {
    const { cwd, git } = repo(t);
    const first = git('rev-parse', 'HEAD');
    writeFileSync(join(cwd, 'tracked'), 'second\n'); git('add', '.'); git('commit', '-m', 'second');
    const baseline = captureBaseline({ cwd, sessionId: 's', reason: 'manual' });
    git('reset', '--hard', first);
    assert.match(collectBaselineReview(baseline).text, /History was rewritten/);
});

test('snapshot includes edits hidden by index flags without changing those flags', t => {
    const { cwd, git } = repo(t);
    git('update-index', '--assume-unchanged', 'tracked');
    writeFileSync(join(cwd, 'tracked'), 'hidden before implementation\n');
    const flags = git('ls-files', '-v');
    const baseline = captureBaseline({ cwd, sessionId: 's', reason: 'manual' });
    assert.equal(git('show', `${baseline.snapshotId}:tracked`), 'hidden before implementation');
    assert.equal(baseline.dirtyAtCapture, true);
    assert.equal(git('ls-files', '-v'), flags);
    writeFileSync(join(cwd, 'tracked'), 'hidden implementation edit\n');
    assert.match(collectBaselineReview(baseline).text, /hidden implementation edit/);
});


test('skip-worktree modifications are captured while absent sparse paths stay intact', t => {
    const { cwd, git } = repo(t);
    mkdirSync(join(cwd, 'outside'));
    writeFileSync(join(cwd, 'outside', 'file'), 'sparse content\n');
    git('add', '.'); git('commit', '-m', 'sparse file');
    git('sparse-checkout', 'init', '--cone'); git('sparse-checkout', 'set', 'inside');
    git('update-index', '--skip-worktree', 'tracked');
    writeFileSync(join(cwd, 'tracked'), 'present skipped edit\n');
    const before = readFileSync(join(cwd, '.git/index'));
    const baseline = captureBaseline({ cwd, sessionId: 's', reason: 'manual' });
    assert.equal(git('show', `${baseline.snapshotId}:tracked`), 'present skipped edit');
    assert.equal(git('show', `${baseline.snapshotId}:outside/file`), 'sparse content');
    assert.deepEqual(readFileSync(join(cwd, '.git/index')), before);
});

test('huge patch retains file list and stats with explicit incomplete notice', t => {
    const { cwd } = repo(t);
    const baseline = captureBaseline({ cwd, sessionId: 's', reason: 'manual' });
    writeFileSync(join(cwd, 'tracked'), 'long patch line\n'.repeat(1200000));
    const diff = collectBaselineReview(baseline);
    assert.equal(diff.incomplete, true);
    assert.match(diff.text, /Changed files:[\s\S]*tracked/);
    assert.match(diff.text, /Patch exceeded collection limit/);
});

test('clean submodules are preserved and dirty submodules fail capture visibly', t => {
    const parent = repo(t), child = repo(t);
    parent.git('-c', 'protocol.file.allow=always', 'submodule', 'add', child.cwd, 'sub');
    parent.git('commit', '-am', 'add submodule');
    const baseline = captureBaseline({ cwd: parent.cwd, sessionId: 's', reason: 'manual' });
    assert.equal(collectBaselineReview(baseline).changed, false);
    writeFileSync(join(parent.cwd, 'sub', 'tracked'), 'dirty submodule\n');
    assert.throws(() => captureBaseline({ cwd: parent.cwd, sessionId: 's', reason: 'manual' }), /Dirty submodule/);
    assert.throws(() => collectBaselineReview(baseline), /Dirty submodule/);
});
