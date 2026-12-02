import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createImplementationReview } from '../lib/implementation-review.js';
import { createConsultationEngine } from '../lib/consultation.js';
import { answer, createFakeLlm } from './helpers.js';
import { resolveAdvisorFlowConfig } from '../lib/config.js';

function fixture(t, decisions = ['proceed']) {
    const dir = mkdtempSync(join(tmpdir(), 'advisor-review-'));
    const cwd = join(dir, 'repo');
    execFileSync('git', ['init', cwd], { stdio: 'ignore' });
    const git = (...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
    git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.invalid');
    writeFileSync(join(cwd, 'file'), 'before\n'); git('add', '.'); git('commit', '-m', 'start');
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const calls = [], steers = [], trace = [];
    const agent = { id: 'session', session: { id: 'session', header: { cwd }, deriveMessages: () => [] }, model: { current: () => ({ provider: 'p', model: 'm' }) }, steer: message => steers.push(message) };
    const config = resolveAdvisorFlowConfig({ advisor: { provider: 'p', model: 'm' } }).config;
    let planning = true;
    const options = {
        getConfig: () => config, storageDir: join(dir, 'state'),
        getPlanMode: () => ({ get: () => ({ active: planning }) }),
        consult: async req => { calls.push(req); trace.push('advisor'); const decision = decisions.shift() ?? 'proceed'; return decision === 'error' ? { ok: false, reason: 'timeout' } : { ok: true, decision, markdown: `Decision: ${decision}` }; },
        sessionEnabled: () => true,
    };
    const review = createImplementationReview(options);
    return { cwd, agent, config, review, options, calls, trace, steers, planOff: () => { planning = false; } };
}

test('R-01-010/AC-01 R-01-010/AC-02 plan review denies revise/blocked/failure before host approval and proceed preserves approval', async t => {
    const f = fixture(t, ['revise', 'blocked', 'error', 'proceed']);
    for (const decision of ['revise', 'blocked', 'error', 'proceed']) {
        const result = await f.review.preExecute({ agent: f.agent, name: 'exit_plan_mode', arguments: { plan: `# Plan ${decision}` } }, () => { f.trace.push('approval'); return { kind: 'allow' }; });
        assert.equal(result.kind, decision === 'proceed' ? 'allow' : 'deny');
    }
    assert.deepEqual(f.trace, ['advisor', 'advisor', 'advisor', 'advisor', 'approval']);
    assert.equal(f.review.status(f.agent).baseline, undefined);
});

test('R-01-011/AC-02 approved result captures once before same-batch mutation; reload retains baseline', async t => {
    const f = fixture(t);
    await f.review.postExecute({ agent: f.agent, name: 'exit_plan_mode' }, { value: { approved: true } }, () => ({ kind: 'accept' }));
    const baseline = f.review.status(f.agent).baseline;
    assert.equal(baseline.reason, 'plan-approved');
    await f.review.preExecute({ agent: f.agent, name: 'write' }, () => writeFileSync(join(f.cwd, 'file'), 'after\n'));
    assert.deepEqual(createImplementationReview(f.options).status(f.agent).baseline, baseline);
    assert.equal(f.calls.length, 0);
    f.planOff();
    await f.review.turnStopping({ agent: f.agent, turn: 't1' });
    assert.equal(f.calls.length, 1);
    assert.match(f.calls[0].reviewContext, /after/);
    await f.review.turnStopping({ agent: f.agent, turn: 't2' });
    assert.equal(f.calls.length, 1);
    writeFileSync(join(f.cwd, 'file'), 'amended\n');
    await f.review.turnStopping({ agent: f.agent, turn: 't3' });
    assert.equal(f.calls.length, 2);
    assert.deepEqual(f.review.status(f.agent).baseline, baseline);
});

test('plan-off and first mutation capture; failed code review opposes close until explicit skip', async t => {
    const f = fixture(t, ['error']);
    f.planOff();
    await f.review.sessionEvent(f.agent.session, { type: 'plan/mode', data: { active: false } });
    assert.equal(f.review.status(f.agent).baseline.reason, 'plan-off');
    writeFileSync(join(f.cwd, 'file'), 'changed\n');
    await f.review.turnStopping({ agent: f.agent, turn: 't' });
    assert.equal(f.steers.length, 1);
    await f.review.command('skip-code-review', f.agent);
    await f.review.turnStopping({ agent: f.agent, turn: 't' });
    assert.equal(f.steers.length, 1);
    const other = fixture(t);
    other.planOff();
    await other.review.preExecute({ agent: other.agent, name: 'bash' }, () => undefined);
    assert.equal(other.review.status(other.agent).baseline.reason, 'first-mutation');
});

test('host-valid whitespace plan is reviewed; malformed plan validation stays with host', async t => {
    const f = fixture(t, ['blocked']);
    const valid = await f.review.preExecute({ agent: f.agent, name: 'exit_plan_mode', arguments: { plan: '  # Plan\nSteps' } }, () => ({ kind: 'allow' }));
    assert.equal(valid.kind, 'deny');
    const invalid = await f.review.preExecute({ agent: f.agent, name: 'exit_plan_mode', arguments: { plan: 'not markdown' } }, () => ({ kind: 'allow' }));
    assert.equal(invalid.kind, 'allow');
    assert.equal(f.calls.length, 1);
});

test('missing baseline after historical mutation never pins current HEAD', async t => {
    const f = fixture(t);
    f.planOff();
    f.agent.session.deriveMessages = () => [
        { role: 'assistant', content: [{ type: 'tool-call', id: 'call', name: 'write', arguments: '{}' }] },
        { role: 'tool', toolCallId: 'call', isError: false, content: [] },
    ];
    await f.review.turnStopping({ agent: f.agent });
    assert.equal(f.steers.length, 1);
    const manual = await f.review.command('pin-baseline', f.agent);
    assert.equal(manual.kind, 'error');
    assert.equal(f.review.status(f.agent).baseline, undefined);
    assert.match(manual.text, /cannot substitute current HEAD/);
});

test('child mutations use root baseline; Advisor children are exempt', async t => {
    const f = fixture(t);
    const child = { ...f.agent, id: 'child', session: { id: 'child', header: { origin: 'subagent', parentSession: f.agent.id, cwd: f.cwd } } };
    const review = createImplementationReview({ ...f.options, getSession: id => id === f.agent.id ? f.agent.session : undefined, isAdvisorSubsession: id => id === 'advisor' });
    await review.preExecute({ agent: child, name: 'write' }, () => writeFileSync(join(f.cwd, 'file'), 'child edit\n'));
    assert.equal(review.status(f.agent).baseline.sessionId, f.agent.id);
    f.planOff();
    await review.turnStopping({ agent: child });
    await review.turnStopping({ agent: { id: 'advisor' } });
    assert.equal(f.calls.length, 0);
    await review.turnStopping({ agent: f.agent });
    assert.equal(f.calls.length, 1);
});

test('new changes during Advisor review cannot inherit approval', async t => {
    const f = fixture(t);
    f.planOff();
    const review = createImplementationReview({ ...f.options, consult: async () => {
        writeFileSync(join(f.cwd, 'file'), 'changed during review\n');
        return { ok: true, decision: 'proceed', markdown: 'Decision: proceed' };
    } });
    await review.preExecute({ agent: f.agent, name: 'write' }, () => writeFileSync(join(f.cwd, 'file'), 'before review\n'));
    await review.turnStopping({ agent: f.agent });
    assert.equal(f.steers.length, 1);
    assert.equal(review.status(f.agent).reviewed, undefined);
});

test('R-01-011/AC-03 capture failure blocks completion and manual retry cannot invent a late baseline', async t => {
    const f = fixture(t);
    rmSync(join(f.cwd, '.git'), { recursive: true, force: true });
    f.planOff();
    await f.review.preExecute({ agent: f.agent, name: 'write' }, () => writeFileSync(join(f.cwd, 'file'), 'changed\n'));
    assert.equal(f.review.status(f.agent).baseline, undefined);
    await f.review.turnStopping({ agent: f.agent });
    assert.equal(f.steers.length, 1);
    assert.equal((await f.review.command('pin-baseline', f.agent)).kind, 'error');
    await f.review.command('skip-code-review', f.agent);
    await f.review.turnStopping({ agent: f.agent });
    assert.equal(f.steers.length, 1);
});

test('code review waits while planning and skips unchanged approved plans', async t => {
    const f = fixture(t);
    await f.review.postExecute({ agent: f.agent, name: 'exit_plan_mode' }, { value: { approved: false } }, () => undefined);
    assert.equal(f.review.status(f.agent).baseline, undefined);
    await f.review.postExecute({ agent: f.agent, name: 'exit_plan_mode' }, { value: { approved: true } }, () => undefined);
    await f.review.turnStopping({ agent: f.agent });
    f.planOff();
    await f.review.turnStopping({ agent: f.agent });
    assert.equal(f.calls.length, 0);
});

for (const failure of ['budget', 'timeout', 'empty']) {
    test(`real consultation ${failure} fails plan review closed`, async t => {
        const f = fixture(t);
        f.config.advisor.callTimeoutMs = 20;
        f.config.presentation = 'direct';
        f.config.privacy.repoContext = 'off';
        if (failure === 'budget') f.config.budget.maxPerSession = 0;
        const engine = createConsultationEngine({ config: f.config, llm: createFakeLlm(failure === 'timeout' ? [{ hang: true }] : [answer('')]), logger: {} });
        t.after(() => engine.dispose());
        const review = createImplementationReview({ ...f.options, consult: req => engine.consult(req) });
        const result = await review.preExecute({ agent: f.agent, name: 'exit_plan_mode', arguments: { plan: '# Plan\nChange code' } }, () => assert.fail('User approval must not open'));
        assert.equal(result.kind, 'deny');
        assert.match(result.reason, failure === 'budget' ? /budget/i : failure === 'timeout' ? /timed out/i : /no advice/i);
    });
}

test('baseline review uses the configured repository budget and marks truncation', async t => {
    const f = fixture(t);
    f.config.gitContextMaxChars = 1000;
    f.config.contextMaxChars = 5000;
    f.planOff();
    await f.review.preExecute({ agent: f.agent, name: 'write' }, () => writeFileSync(join(f.cwd, 'file'), 'changed line\n'.repeat(1000)));
    await f.review.turnStopping({ agent: f.agent });
    assert.equal(f.calls.length, 1);
    assert.ok(f.calls[0].reviewContext.length < 1100);
    assert.match(f.calls[0].reviewContext, /Truncated/);
    assert.equal(f.review.status(f.agent).incomplete, true);
});

test('compacted history retains durable mutation evidence and refuses a late baseline', async t => {
    const f = fixture(t);
    f.planOff();
    f.agent.session.snapshotEvents = () => [
        { type: 'tool/call', data: { callId: 'old-write', name: 'write' } },
        { type: 'tool/result', data: { message: { toolCallId: 'old-write', isError: true, content: [] } } },
    ];
    assert.deepEqual(f.agent.session.deriveMessages(), []);
    await f.review.turnStopping({ agent: f.agent });
    assert.equal(f.steers.length, 1);
    const manual = await f.review.command('pin-baseline', f.agent);
    assert.equal(manual.kind, 'error');
    assert.match(manual.text, /cannot substitute current HEAD/);
    assert.equal(f.review.status(f.agent).baseline, undefined);
});

test('lost root baseline after child-only edits cannot be replaced by current HEAD', async t => {
    const f = fixture(t);
    f.planOff();
    const child = { id: 'worker', session: { id: 'worker', header: { origin: 'subagent', parentSession: f.agent.id, cwd: f.cwd }, deriveMessages: () => [] } };
    f.agent.session.snapshotEvents = () => [{ type: 'subagent/catalog', data: { version: 0, childId: 'worker', childCreatedAt: 1, mode: 'continuable', label: 'Implementation' } }];
    const options = { ...f.options, getSession: id => id === 'worker' ? child.session : f.agent.session };
    const original = createImplementationReview(options);
    await original.preExecute({ agent: child, name: 'write' }, () => writeFileSync(join(f.cwd, 'file'), 'child-only edit\n'));
    assert.ok(original.status(f.agent).baseline);
    child.session.snapshotEvents = () => [
        { type: 'tool/call', data: { callId: 'child-write', name: 'write' } },
        { type: 'tool/result', data: { message: { toolCallId: 'child-write', content: [] } } },
    ];
    for (const available of [true, false]) {
        rmSync(f.options.storageDir, { recursive: true, force: true });
        const resumed = createImplementationReview({ ...options, getSession: available ? options.getSession : () => undefined });
        const before = f.steers.length;
        await resumed.turnStopping({ agent: f.agent });
        assert.equal(f.steers.length, before + 1);
        assert.equal((await resumed.command('pin-baseline', f.agent)).kind, 'error');
        assert.equal(resumed.status(f.agent).baseline, undefined);
    }
});
