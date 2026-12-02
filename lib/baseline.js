import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { EMPTY_TREE } from './git-context.js';
import { redactText } from './redact.js';

function gitRunner(cwd) {
    const deadline = Date.now() + 15000;
    return (args, options = {}) => {
        const timeout = deadline - Date.now();
        if (timeout <= 0) throw new Error('Baseline Git collection timed out');
        return execFileSync('git', ['--no-optional-locks', ...args], {
            cwd, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024,
            stdio: ['pipe', 'pipe', 'pipe'], ...options,
        }).trimEnd();
    };
}

function headState(run) {
    try {
        return { headCommitId: run(['rev-parse', '--verify', 'HEAD^{commit}']), headless: false };
    } catch {
        // Only an unborn symbolic branch is headless; corrupt/missing objects must fail.
        const ref = run(['symbolic-ref', '-q', 'HEAD']);
        try { run(['show-ref', '--verify', '--quiet', ref]); }
        catch (error) {
            if (error.status !== 1) throw new Error('Cannot read HEAD');
            const empty = run(['hash-object', '-w', '-t', 'tree', '--stdin'], { input: '' });
            if (empty !== EMPTY_TREE) throw new Error('Unsupported Git object format');
            return { headCommitId: EMPTY_TREE, headless: true };
        }
        throw new Error('Cannot read HEAD commit object');
    }
}

function snapshotTree(run, cwd, head) {
    const temp = mkdtempSync(join(tmpdir(), 'advisor-index-'));
    const index = join(temp, 'index');
    const env = { ...process.env, GIT_INDEX_FILE: index };
    try {
        const userIndex = resolve(cwd, run(['rev-parse', '--git-path', 'index']));
        if (existsSync(userIndex)) copyFileSync(userIndex, index);
        else run(['read-tree', head.headCommitId], { env });
        const flagged = run(['ls-files', '-v', '-z'], { env }).split('\0').filter(Boolean);
        if (flagged.length) run(['update-index', '--no-assume-unchanged', '-z', '--stdin'], {
            env, input: `${flagged.map(entry => entry.slice(2)).join('\0')}\0`,
        });
        // Keep absent sparse-checkout paths, but include any files actually present.
        const presentSkipped = flagged.filter(entry => entry[0].toUpperCase() === 'S').filter(entry => {
            try { lstatSync(join(cwd, entry.slice(2))); return true; }
            catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
        });
        if (presentSkipped.length) run(['update-index', '--no-skip-worktree', '-z', '--stdin'], {
            env, input: `${presentSkipped.map(entry => entry.slice(2)).join('\0')}\0`,
        });
        const entries = run(['ls-files', '--stage', '-z']).split('\0');
        for (const entry of entries) {
            if (!entry.startsWith('160000 ')) continue;
            const path = entry.slice(entry.indexOf('\t') + 1);
            if (run(['-C', path, 'status', '--porcelain', '--untracked-files=all'])) {
                throw new Error(`Dirty submodule cannot be fully snapshotted: ${path}`);
            }
        }
        run(['add', '-A', '--', '.'], { env });
        return run(['write-tree'], { env });
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

export function captureBaseline({ cwd, sessionId, reason }) {
    const root = gitRunner(cwd)(['rev-parse', '--show-toplevel']);
    const run = gitRunner(root);
    const head = headState(run);
    const tree = snapshotTree(run, root, head);
    const headTree = run(['rev-parse', `${head.headCommitId}^{tree}`]);
    const dirtyAtCapture = tree !== headTree || Boolean(run(['status', '--porcelain', '--untracked-files=all']));
    const snapshotId = tree === headTree && !dirtyAtCapture ? head.headCommitId : run([
        'commit-tree', tree, ...(head.headless ? [] : ['-p', head.headCommitId]),
    ], {
        input: 'Advisor pre-implementation snapshot\n',
        env: { ...process.env, GIT_AUTHOR_NAME: 'Advisor snapshot', GIT_AUTHOR_EMAIL: 'advisor@localhost',
            GIT_COMMITTER_NAME: 'Advisor snapshot', GIT_COMMITTER_EMAIL: 'advisor@localhost' },
    });
    const untrackedPaths = run(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
    return { ...head, snapshotId, untrackedPaths, dirtyAtCapture, capturedAt: new Date().toISOString(), cwd: root, sessionId, reason };
}

export function collectBaselineReview(baseline, {
    discloseDiff = true, untrackedContent = false, redactSecrets = false, maxChars = 20000,
} = {}) {
    if (!baseline?.cwd) throw new Error('Implementation baseline is missing');
    const run = gitRunner(baseline.cwd);
    for (const id of [baseline.headCommitId, baseline.snapshotId]) {
        if (!/^[a-f0-9]{40,64}$/.test(id ?? '')) throw new Error('Invalid baseline object id');
        try { run(['cat-file', '-e', `${id}^{tree}`]); }
        catch { throw new Error(`Baseline object is unavailable: ${id}`); }
    }
    const head = headState(run);
    const tree = snapshotTree(run, baseline.cwd, head);
    const baseTree = run(['rev-parse', `${baseline.snapshotId}^{tree}`]);
    const changed = tree !== baseTree || head.headCommitId !== baseline.headCommitId;
    const fingerprint = createHash('sha256').update(JSON.stringify([
        tree, head.headCommitId, discloseDiff, untrackedContent, redactSecrets, maxChars,
    ])).digest('hex');
    if (!changed) return { changed, fingerprint, text: '', incomplete: false };
    const untracked = run(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
    const changedPaths = new Set(run(['diff', '--name-only', '-z', baseline.snapshotId, tree]).split('\0').filter(Boolean));
    const tracked = new Set(run(['ls-files', '-z']).split('\0').filter(Boolean));
    const privatePaths = [...new Set([...untracked, ...(baseline.untrackedPaths ?? []).filter(path => !tracked.has(path))])];
    const relevantUntracked = privatePaths.filter(path => changedPaths.has(path));
    let rewritten = false;
    if (!baseline.headless && !head.headless) {
        try { run(['merge-base', '--is-ancestor', baseline.headCommitId, head.headCommitId]); }
        catch (error) { if (error.status !== 1) throw error; rewritten = true; }
    }
    const log = head.headless ? '(unborn HEAD)' : run(['log', '--oneline', `${baseline.snapshotId}..HEAD`]);
    const stats = run(['diff', '--stat', baseline.snapshotId, tree]);
    const files = run(['diff', '--name-status', baseline.snapshotId, tree]);
    const binary = run(['diff', '--numstat', baseline.snapshotId, tree]).split('\n').some(line => line.startsWith('-\t-\t'));
    let incomplete = !discloseDiff || (!untrackedContent && relevantUntracked.length > 0) || binary;
    const notes = [
        `headCommitId: ${baseline.headCommitId}\nsnapshotId: ${baseline.snapshotId}`,
        baseline.dirtyAtCapture ? 'Pre-existing local changes were captured; review covers only changes after snapshotId.' : '',
        rewritten ? 'History was rewritten; the original snapshot remains the review base.' : '',
        !discloseDiff ? 'Change bodies withheld; review is incomplete.' : '',
        binary ? 'Binary content is not included; review is incomplete.' : '',
        !untrackedContent && relevantUntracked.length ? 'Untracked bodies withheld; review is incomplete.' : '',
        `Commits since baseline:\n${log}\nChanged files:\n${files}\nStats:\n${stats}`,
        ...relevantUntracked.map(path => {
            try { return `${JSON.stringify(path)}: ${lstatSync(join(baseline.cwd, path)).size} bytes (untracked)`; }
            catch (error) { if (error.code !== 'ENOENT') throw error; return `${JSON.stringify(path)}: deleted baseline untracked file`; }
        }),
    ].filter(Boolean).join('\n');
    let patch = '';
    if (discloseDiff) {
        try {
            patch = run([
                'diff', '--no-ext-diff', '--no-textconv', '--no-renames', baseline.snapshotId, tree, '--', '.',
                ...(untrackedContent ? [] : privatePaths.map(path => `:(exclude,literal)${path}`)),
            ]);
        } catch (error) {
            if (error.code !== 'ENOBUFS') throw error;
            incomplete = true;
            patch = '[Patch exceeded collection limit and was omitted; review is incomplete.]';
        }
    }
    const redacted = redactText(`${notes}\nPatch:\n${patch}`, { enabled: redactSecrets });
    const truncated = redacted.length > maxChars;
    incomplete ||= truncated;
    const text = truncated ? `${redacted.slice(0, maxChars)}\n[Truncated; review is incomplete.]` : redacted;
    return { changed, fingerprint, text, incomplete };
}
