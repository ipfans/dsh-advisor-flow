import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { captureBaseline, collectBaselineReview } from './baseline.js';
import { advisorModelAllowed } from './util.js';
import { advisorGitContextBudget } from './materials.js';
import { judgePlanGate, DEFAULT_PLAN_TOOLS } from './gates/plan.js';

export function createImplementationReview({
    getConfig, consult, getPlanMode, getSession, sessionEnabled, isAdvisorSubsession,
    degrade = () => {}, storageDir = join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'dsh-advisor-flow'),
}) {
    const records = new Map();
    const reviews = new Map();
    const deniedPlans = new Map();
    function topSession(carrier) {
        let session = carrier?.session ?? carrier;
        if (!session?.id) throw new Error('Session identity unavailable; baseline cannot be guaranteed');
        const seen = new Set();
        while (session.header?.origin === 'subagent') {
            if (seen.has(session.id)) throw new Error('Invalid session ancestry');
            seen.add(session.id);
            session = getSession?.(session.header.parentSession);
            if (!session) throw new Error('Parent session unavailable; baseline cannot be guaranteed');
        }
        return session;
    }
    function file(id) {
        return join(storageDir, `${createHash('sha256').update(id).digest('hex')}.json`);
    }
    function state(session) {
        if (!records.has(session.id)) {
            let value;
            try {
                value = JSON.parse(readFileSync(file(session.id), 'utf8'));
                if (value.version !== 1 || value.sessionId !== session.id) throw new Error('Invalid baseline storage');
            } catch (error) {
                value = { version: 1, sessionId: session.id };
                if (error.code !== 'ENOENT') {
                    value.error = `Baseline storage unreadable: ${error.message}`;
                    value.mutationStarted = true;
                }
            }
            records.set(session.id, value);
        }
        return records.get(session.id);
    }
    function save(record) {
        mkdirSync(storageDir, { recursive: true, mode: 0o700 });
        const target = file(record.sessionId);
        const temp = `${target}.${randomUUID()}.tmp`;
        writeFileSync(temp, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
        renameSync(temp, target);
    }
    function active(agent) {
        return getConfig()?.enabled === true && sessionEnabled?.(agent?.id) !== false && !isAdvisorSubsession?.(agent?.id);
    }
    function hasMutationHistory(session, seen = new Set()) {
        if (seen.has(session.id)) return true;
        seen.add(session.id);
        const names = getConfig().codeReview?.mutatingTools ?? [];
        const calls = new Map();
        for (const message of session.deriveMessages?.() ?? []) {
            if (message.role === 'assistant') {
                for (const block of message.content ?? []) {
                    if (block.type === 'tool-call') calls.set(block.id, block.name);
                }
            } else if (message.role === 'tool' && names.includes(calls.get(message.toolCallId))) {
                return true; // A failed shell command can still have changed files.
            }
        }
        // The durable event stream survives transcript compaction.
        for (const event of session.snapshotEvents?.() ?? []) {
            if (event.type === 'tool/call' && names.includes(event.data?.name)) calls.set(event.data.callId, event.data.name);
            if (event.type === 'tool/result' && names.includes(calls.get(event.data?.message?.toolCallId))) return true;
            if (event.type === 'subagent/catalog' && !isAdvisorSubsession?.(event.data?.childId)) {
                const child = getSession?.(event.data?.childId);
                // A missing child history cannot establish a safe pre-implementation point.
                if (!child || hasMutationHistory(child, seen)) return true;
            }
        }
        return false;
    }
    function checkMissingBaseline(session, record) {
        if (!record.baseline && !record.mutationStarted && hasMutationHistory(session)) {
            record.mutationStarted = true;
            record.error = 'Baseline missing after recorded mutations or unverifiable delegated work; cannot substitute current HEAD';
            save(record);
        }
    }
    function pin(session, reason) {
        const record = state(session);
        if (record.baseline) return record;
        checkMissingBaseline(session, record);
        if (record.mutationStarted) throw new Error(record.error || 'Baseline missing after mutations; cannot substitute current HEAD');
        try {
            if (!session.header?.cwd) throw new Error('Session workspace cwd unavailable');
            record.baseline = captureBaseline({ cwd: session.header.cwd, sessionId: session.id, reason });
            delete record.error;
        } catch (error) { record.error = error.message; }
        save(record);
        return record;
    }
    function options() {
        const config = getConfig();
        return {
            discloseDiff: config.privacy?.codeReviewDiff !== false,
            untrackedContent: config.privacy?.untrackedContent === true,
            redactSecrets: config.privacy?.redactSecrets === true,
            maxChars: advisorGitContextBudget(config.contextMaxChars, config.gitContextMaxChars),
        };
    }
    async function preExecute(exec, next) {
        if (!active(exec.agent)) return next();
        const config = getConfig();
        if (getPlanMode() && judgePlanGate(config.planReview, { exec }) && typeof exec.arguments?.plan === 'string' && (/^#\s+\S/).test(exec.arguments.plan.trim())) {
            const planText = exec.arguments.plan;
            const key = createHash('sha256').update(planText.replace(/\r\n/g, '\n').trim()).digest('hex');
            const previous = deniedPlans.get(exec.agent.id);
            if (previous?.key === key) return previous.denial;
            let result;
            try {
                if (!advisorModelAllowed(config)) throw new Error('Advisor model is not allowed');
                result = await consult({ entry: 'plan-review', session: exec.agent.id, parent: exec.agent,
                    planText, question: 'Review this plan before user approval.', signal: exec.signal });
            } catch (error) { result = { reason: error.message }; }
            if (!result?.ok || result.decision !== 'proceed') {
                const denial = { kind: 'deny', reason: `Advisor plan review: ${result?.markdown || result?.reason || 'No valid decision'}. Revise and retry; /plan off explicitly bypasses plan review.` };
                // Only cache rejections, never approval; transient failures remain retryable.
                if (result?.ok) deniedPlans.set(exec.agent.id, { key, denial });
                return denial;
            }
            deniedPlans.delete(exec.agent.id);
        }
        if (config.codeReview?.enabled && config.codeReview.mutatingTools.includes(exec.name)) {
            try {
                const session = topSession(exec.agent);
                const record = state(session);
                if (!record.baseline && !record.mutationStarted) pin(session, 'first-mutation');
                record.mutationStarted = true;
                delete record.skipped;
                save(record);
            } catch (error) {
                degrade('baseline', error.message);
                return { kind: 'deny', reason: `Cannot persist implementation baseline: ${error.message}` };
            }
        }
        return next();
    }
    async function postExecute(exec, result, next) {
        if (active(exec.agent) && getConfig().codeReview?.enabled &&
            (getConfig().planReview?.tools ?? DEFAULT_PLAN_TOOLS).includes(exec.name) &&
            !result?.isError && result?.value?.approved === true) {
            try { pin(topSession(exec.agent), 'plan-approved'); }
            catch (error) { degrade('baseline', error.message); }
        }
        return next();
    }
    function sessionEvent(session, event) {
        if (getConfig().enabled !== true || !getConfig().codeReview?.enabled || isAdvisorSubsession?.(session?.id) || sessionEnabled?.(session?.id) === false) return;
        if (event?.type === 'plan/mode' && event.data?.active === false) {
            try { pin(topSession(session), 'plan-off'); }
            catch (error) { degrade('baseline', error.message); }
        }
    }
    async function review(agent, signal, manual = false) {
        const session = topSession(agent);
        const record = state(session);
        checkMissingBaseline(session, record);
        if (!record.baseline) {
            if (record.error || record.mutationStarted || manual) throw new Error(record.error || 'Implementation baseline is missing');
            return { handled: false };
        }
        const diff = collectBaselineReview(record.baseline, options());
        if (!diff.changed) return { handled: false, text: 'No changes since the implementation baseline.' };
        if (!manual && (record.reviewed === diff.fingerprint || record.skipped === diff.fingerprint || record.skipped === true)) {
            return { handled: true, text: record.lastReview };
        }
        if (!advisorModelAllowed(getConfig())) throw new Error('Advisor model is not allowed');
        const result = await consult({ entry: 'code-review', session: session.id, parent: agent,
            question: 'Review the supplied pre-implementation baseline diff. Do not rely on the Executor summary.', reviewContext: diff.text, signal });
        if (!result?.ok) throw new Error(result?.reason || 'Advisor did not return a valid review');
        const note = diff.incomplete ? '\nReview is incomplete: some change bodies were withheld or truncated.' : '';
        const text = `${result.markdown}${note}`;
        record.lastReview = text;
        if (result.decision === 'proceed') {
            const after = collectBaselineReview(record.baseline, options());
            if (after.fingerprint !== diff.fingerprint) throw new Error('Work changed during review; a fresh baseline review is required');
            record.reviewed = diff.fingerprint;
            record.incomplete = diff.incomplete;
        }
        save(record);
        return { handled: true, oppose: result.decision !== 'proceed', text };
    }
    async function turnStopping({ agent, signal } = {}) {
        if (!active(agent) || !getConfig().codeReview?.enabled) return false;
        if (getPlanMode()?.get(agent)?.active) return false;
        try {
            const session = topSession(agent);
            if (session.id !== agent.id) return false; // Child mutations belong to the root's review.
            const record = state(session);
            checkMissingBaseline(session, record);
            if (record.skipped === true) return true;
            if (!record.baseline && !record.error && !record.mutationStarted) return false;
            if (typeof agent.session?.deriveMessages !== 'function') degrade('deriveMessages', 'session.deriveMessages unavailable');
            if (typeof agent.model?.current !== 'function') degrade('model', 'agent.model.current unavailable');
            if (typeof agent.steer !== 'function') throw new Error('agent.steer unavailable; cannot enforce code review');
            let pending = reviews.get(session.id);
            if (!pending) {
                pending = review(agent, signal);
                reviews.set(session.id, pending);
            }
            let outcome;
            try { outcome = await pending; }
            finally { if (reviews.get(session.id) === pending) reviews.delete(session.id); }
            if (outcome.oppose) agent.steer({ role: 'user', id: randomUUID(), source: { kind: 'advisor-flow:review' }, content: [{ type: 'text', text: `Advisor baseline code review: ${outcome.text}` }] });
            return outcome.handled;
        } catch (error) {
            const text = `Advisor baseline code review cannot approve completion: ${error.message}. Use /advisor code-review to retry or /advisor skip-code-review to explicitly skip.`;
            degrade('codeReview', error.message);
            if (typeof agent?.steer !== 'function') throw error;
            agent.steer({ role: 'user', id: randomUUID(), source: { kind: 'advisor-flow:review' }, content: [{ type: 'text', text }] });
            return true;
        }
    }
    async function command(kind, agent, signal) {
        try {
            const session = topSession(agent);
            const record = state(session);
            if (kind === 'pin-baseline') {
                pin(session, 'manual');
                if (record.error) throw new Error(record.error);
                return { kind: 'success', text: baselineText(record.baseline) };
            }
            if (kind === 'skip-code-review') {
                try { record.skipped = record.baseline ? collectBaselineReview(record.baseline, options()).fingerprint : true; }
                catch { record.skipped = true; }
                save(record);
                return { kind: 'success', text: 'Baseline code review explicitly skipped for current changes. No review approval is claimed.' };
            }
            const outcome = await review(agent, signal, true);
            return { kind: outcome.oppose ? 'error' : 'success', text: outcome.text };
        } catch (error) { return { kind: 'error', text: error.message }; }
    }
    function status(agent) {
        try { return { ...state(topSession(agent)) }; }
        catch (error) { return { error: error.message }; }
    }
    function forgetSession(id) { records.delete(id); reviews.delete(id); deniedPlans.delete(id); }
    return { preExecute, postExecute, sessionEvent, turnStopping, command, status, forgetSession };
}

export function baselineText(baseline) {
    return baseline ? `Implementation baseline:\nheadCommitId: ${baseline.headCommitId}\nsnapshotId: ${baseline.snapshotId}\nCaptured: ${baseline.capturedAt} (${baseline.reason})${baseline.dirtyAtCapture ? '\nPre-existing dirty work is excluded from this implementation review.' : ''}` : 'Implementation baseline: not captured';
}
