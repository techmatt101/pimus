import type {OctocleItem, OctocleSnapshot} from './types.mjs'
function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const COLORS = {
    failed: '#f88484',
    active: '#73caff',
    waiting: '#f3c078',
    passed: '#8bddad',
    quiet: '#aab8c8',
}

export function field(value: unknown, key: string): string {
    const data = record(value) ? value[key] : undefined
    return typeof data === 'string' ? data.trim() : ''
}

export function records(value: unknown, key: string): Record<string, unknown>[] {
    const list = record(value) ? value[key] : undefined
    if (!Array.isArray(list)) throw new Error('Unexpected Octocle response.')
    return list.filter(record)
}

function timestamp(value: unknown, key: string): number {
    const date = field(value, key)
    // The problem list uses UTC DateTime columns that may omit the offset.
    const utc = /^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(date) ? date + 'Z' : date
    return Date.parse(utc) || 0
}

function state(value: unknown, key: string): string {
    return field(value, key).toLowerCase().replaceAll('_', '')
}

function title(value: unknown, key: string): string {
    return field(value, key).replace(/\s+/g, ' ')
}

const BAD = new Set(['failure', 'timedout', 'startupfailure', 'actionrequired'])

function failed(run: unknown, inQueue: boolean): boolean {
    const conclusion = state(run, 'conclusion')
    return state(run, 'status') === 'completed' && (BAD.has(conclusion) || (!inQueue && conclusion === 'cancelled'))
}

type PullRequest = {
    item: OctocleItem
    priority: number
}

function pullRequest(pr: Record<string, unknown>): PullRequest {
    const inQueue = pr.is_in_merge_queue === true
    const deploying = !!pr.merged_at && !pr.live_at
    const landed = !!pr.live_at
    const queuedAt = inQueue ? timestamp(pr, 'enqueued_at') : 0
    const workflows = (Array.isArray(pr.workflows) ? pr.workflows.filter(record) : [])
        .filter((run) => (run.is_deploy === true) === deploying)
        .filter((run) => !queuedAt || !timestamp(run, 'created_at') ||
            Math.max(timestamp(run, 'created_at'), timestamp(run, 'run_started_at')) >= queuedAt)
        .filter((run) => !inQueue || state(run, 'conclusion') !== 'cancelled')
    const groups = workflows.map((run) => Array.isArray(run.job_groups) ? run.job_groups.filter(record) : [])
    const jobs = workflows.flatMap((run, index) => {
        const listed = groups[index]
        if (!listed?.length) return [run]
        return listed.flatMap((group) => {
            const members = Array.isArray(group.jobs) ? group.jobs.filter(record) : []
            return members.length ? members : [group]
        })
    })
    const unit = groups.every((listed) => listed.length) ? 'jobs' : 'checks'
    const finished = jobs.filter((job) => state(job, 'status') === 'completed').length
    const running = workflows.some((run) => state(run, 'status') === 'inprogress')
    const environments = new Map<string, Record<string, unknown>>()
    for (const env of Array.isArray(pr.environments) ? pr.environments.filter(record) : []) {
        const name = field(env, 'name')
        if (timestamp(env, 'started_at') >= timestamp(environments.get(name), 'started_at')) environments.set(name, env)
    }

    let stage = {status: 'Open', color: COLORS.quiet, priority: 3}
    if (landed) stage = {status: 'Live', color: COLORS.passed, priority: 4}
    else if (pr.is_draft) stage = {status: 'Draft', color: COLORS.quiet, priority: 4}
    else if (state(pr, 'mergeable_state') === 'dirty') stage = {status: 'Conflict', color: COLORS.failed, priority: 0}
    else if (deploying && [...environments.values()].some((env) => ['error', 'failure'].includes(state(env, 'state')))) {
        stage = {status: 'Deploy failed', color: COLORS.failed, priority: 0}
    } else if (workflows.some((run) => failed(run, inQueue)) ||
        (!deploying && !inQueue && (['citimeout', 'checkstimedout'].includes(state(pr, 'last_dequeue_reason')) ||
            failed({status: pr.status, conclusion: pr.latest_conclusion}, false)))) {
        stage = {status: deploying ? 'Deploy failed' : 'Checks failed', color: COLORS.failed, priority: 0}
    } else if (deploying) stage = {status: running ? 'Deploying' : 'Awaiting deploy', color: COLORS.active, priority: 1}
    else if (running) stage = {status: 'Building', color: COLORS.active, priority: 1}
    else if (inQueue || finished < jobs.length) stage = {status: 'Queued', color: COLORS.waiting, priority: 2}
    else if (workflows.some((run) => state(run, 'conclusion') === 'success')) {
        stage = {status: 'Checks passed', color: COLORS.passed, priority: 3}
    }

    const repository = field(pr.repository, 'name')
    return {
        priority: stage.priority,
        item: {
            id: field(pr, 'reference'),
            label: typeof pr.github_number === 'number' ? `${repository} #${pr.github_number}`.trim() : repository,
            title: title(pr, 'title'),
            status: stage.status,
            detail: landed || !jobs.length ? '' : `${finished}/${jobs.length} ${unit}`,
            level: landed ? 1 : jobs.length ? finished / jobs.length : undefined,
            color: stage.color,
            at: timestamp(pr, landed ? 'live_at' : 'updated_at'),
            url: field(pr, 'github_url'),
        },
    }
}

export function personalPipeline(data: unknown, login: string, url: string): OctocleSnapshot {
    const matches = (pr: Record<string, unknown>) => field(pr.author, 'login').toLowerCase() === login.toLowerCase()
    const active = records(data, 'pull_requests')
        .filter((pr) => matches(pr) && !pr.live_at && (state(pr, 'state') === 'open' || !!pr.merged_at))
        .map(pullRequest)
        .sort((a, b) => a.priority - b.priority || b.item.at - a.item.at)
    const recent = records(data, 'recent_live_pull_requests').filter(matches).map(pullRequest)
        .sort((a, b) => b.item.at - a.item.at)
    const seen = new Set<string>()
    const items = [...active, ...recent].map(({item}) => item).filter(({id}) => {
        if (!id || seen.has(id)) return false
        seen.add(id)
        return true
    })
    const stopped = record(data) && record(data.stopped_status) && data.stopped_status.is_stopped === true
        ? title(data.stopped_status, 'message') || 'Pipeline stopped'
        : undefined
    return {state: 'ready', items, url, stopped}
}

export function openProblems(data: unknown, url: string): OctocleSnapshot {
    const problems = records(data, 'problems').filter((problem) => field(problem, 'reference'))
    const items = problems.map((problem): OctocleItem => {
        const occurrences = typeof problem.count === 'number' ? problem.count : 0
        const id = field(problem, 'reference')
        return {
            id,
            label: field(problem, 'repository_name') || 'Problem',
            title: title(problem, 'name') || 'Untitled problem',
            status: `${occurrences}×`,
            detail: occurrences === 1 ? '1 occurrence' : `${occurrences} occurrences`,
            color: COLORS.failed,
            at: timestamp(problem, 'most_recently_logged_at'),
            url: `${url}/${encodeURIComponent(id)}`,
        }
    }).sort((a, b) => b.at - a.at)
    return {
        state: 'ready', items, url,
        unassigned: problems.filter((problem) => !field(problem, 'assigned_account_reference')).length,
    }
}
