export const meta = {
  name: 'build-milestone',
  description:
    'Build one milestone: staged parallel worktree builders, integration per stage, multi-lens review with adversarial verification, fix loop until green',
  whenToUse:
    'For each milestone in docs/PROGRESS.md once its spec is in docs/milestones/M#.md. Args: {repo, workdir, milestone, spec, branch, diffBase, checks, e2e, portBase?, items[{id, slug, title, stage?, extra?, checks?}], lenses[{key, focus, agentType?}], maxFindingsPerLens?}',
  phases: [
    { title: 'Build', detail: 'one agent per work item, each in its own worktree and branch; stages run in order', model: 'sonnet' },
    { title: 'Integrate', detail: 'merge each stage\'s item branches into the milestone branch, run every check', model: 'sonnet' },
    { title: 'Review', detail: 'review lenses over the milestone diff, two refuters per finding', model: 'sonnet' },
    { title: 'Fix', detail: 'apply confirmed findings until all checks are green (max 3 rounds)', model: 'sonnet' },
  ],
}

// Project rule (CLAUDE.md): every agent runs on Sonnet 5.6. Never remove or override this.
const MODEL = 'sonnet'
// Commits in this workflow are written by its Sonnet agents, so they credit Sonnet.
const TRAILER = 'Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>'

const A = args || {}
for (const key of ['repo', 'milestone', 'spec', 'branch', 'diffBase', 'checks', 'e2e']) {
  if (!A[key]) throw new Error(`build-milestone: args.${key} is required`)
}
if (!Array.isArray(A.items) || A.items.length === 0) throw new Error('build-milestone: args.items[] is required')

const M = A.milestone
// Integration, review and fixes happen here: the milestone's own worktree when several milestones run
// at once, so they never share (or switch the branch of) one checkout.
const WORKDIR = A.workdir || A.repo
const PORT = A.portBase || 4300
const MAX_FINDINGS = A.maxFindingsPerLens || 4
const LENSES = A.lenses && A.lenses.length ? A.lenses : [
  { key: 'correctness', focus: 'logic errors, broken behaviour, regressions in existing flows, merge mistakes, unhandled errors and edge cases' },
  { key: 'authorization', focus: 'access control: is every decision that matters enforced server-side (or in the mock repository that stands in for the server), never only in the UI? Personal data of minors, parent links, audit logging of administrative actions (docs/ROLES-AND-PERMISSIONS.md)' },
  { key: 'i18n-brand', focus: 'bg/en parity, no hard-coded user-facing strings, real Bulgarian, DeMolay International brand rules in docs/DESIGN-SYSTEM.md' },
  { key: 'a11y-mobile', focus: 'WCAG 2.2 AA (names, roles, focus, forms, live regions) and mobile-first behaviour at 390 px (touch targets, no horizontal scroll)' },
  { key: 'tests', focus: 'missing or weak tests for the new behaviour, permission edges (who may, who may not, parent), axe checks on new pages, flaky constructs' },
]

const itemBranch = (item) => `${M.toLowerCase()}/${item.slug}`
const SHARED_CHECKOUT_RULES =
  `You share the checkout ${WORKDIR} with other read-only reviewers: do NOT edit files, commit, switch branches, run \`npm run build\`, \`test:e2e\`, \`check:bundle\`, start or reset databases, or anything that writes to dist/. Reading files, git log/diff/show and \`npx vitest run <specific files>\` are fine.`

const BUILD_SCHEMA = {
  type: 'object',
  properties: {
    branch: { type: 'string' },
    commit: { type: 'string', description: 'sha of the last commit on the item branch' },
    summary: { type: 'string' },
    filesChanged: { type: 'array', items: { type: 'string' } },
    checksPassed: { type: 'boolean', description: 'every required check passed in the worktree' },
    checkResults: { type: 'string', description: 'one line per check with counts, e.g. "unit: 790/790"' },
    notes: { type: 'string', description: 'deviations from the spec, files touched outside scope, follow-ups' },
  },
  required: ['branch', 'commit', 'summary', 'filesChanged', 'checksPassed', 'checkResults', 'notes'],
}

const STATUS_PROPS = {
  checksPassed: { type: 'boolean' },
  e2ePassed: { type: 'boolean' },
  checkResults: { type: 'string' },
  headSha: { type: 'string' },
  notes: { type: 'string' },
}

const INTEGRATE_SCHEMA = {
  type: 'object',
  properties: {
    merged: { type: 'array', items: { type: 'string' } },
    skipped: { type: 'array', items: { type: 'object', properties: { branch: { type: 'string' }, reason: { type: 'string' } }, required: ['branch', 'reason'] } },
    ...STATUS_PROPS,
  },
  required: ['merged', 'skipped', 'checksPassed', 'e2ePassed', 'checkResults', 'headSha', 'notes'],
}

const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['high', 'medium', 'low'] },
          file: { type: 'string' },
          line: { type: 'integer' },
          title: { type: 'string' },
          evidence: { type: 'string', description: 'what in the code proves it, and the concrete failure scenario' },
          fix: { type: 'string' },
        },
        required: ['severity', 'file', 'line', 'title', 'evidence', 'fix'],
      },
    },
  },
  required: ['findings'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: { refuted: { type: 'boolean' }, reason: { type: 'string' } },
  required: ['refuted', 'reason'],
}

const FIX_SCHEMA = {
  type: 'object',
  properties: {
    applied: { type: 'array', items: { type: 'string' } },
    declined: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, reason: { type: 'string' } }, required: ['title', 'reason'] } },
    ...STATUS_PROPS,
  },
  required: ['applied', 'declined', 'checksPassed', 'e2ePassed', 'checkResults', 'headSha', 'notes'],
}

// ---------------------------------------------------------------------------------------------
// Build + integrate, stage by stage. Items of one stage build in parallel; the next stage's
// builders start from the milestone branch after the previous stage was integrated.
// ---------------------------------------------------------------------------------------------
const stageNumbers = [...new Set(A.items.map((item) => item.stage || 1))].sort((a, b) => a - b)
const built = []
const missing = []
const integrations = []
let slot = 0

for (const stageNo of stageNumbers) {
  const stageItems = A.items.filter((item) => (item.stage || 1) === stageNo)
  const label = stageNumbers.length > 1 ? ` (stage ${stageNo})` : ''
  phase('Build')
  log(`Building${label}: ${stageItems.map((item) => item.id).join(', ')}`)
  const results = await parallel(stageItems.map((item) => {
    const port = PORT + slot++
    return () => agent(
      `You are building work item ${item.id} ("${item.title}") of milestone ${M} in the DeMolay Bulgaria monorepo.

You run in an isolated git worktree (your current directory). Set it up first:
  1. git checkout -B ${itemBranch(item)} ${A.branch}
  2. Confirm the layout: test -f apps/member/package.json && test -f ${A.spec}
  3. npm ci --prefer-offline --no-audit --no-fund
  (Playwright Chromium is already installed on this machine; run "npm run e2e:install" only if e2e says it is missing.)

Your task is the section "${item.id}" of ${A.spec}. Read the whole spec and CLAUDE.md first; the section is the source of truth, including its file list and acceptance criteria.${item.extra ? `\n\nExtra instructions: ${item.extra}` : ''}

Rules:
- Stay inside your item's files. Other items are being built in parallel on other branches; touching their files causes merge conflicts. If you must touch a file outside your scope, keep the change minimal and say so in notes.
- Do not edit docs/PROGRESS.md (the orchestrator keeps it on its own branch).
- Every user-facing string in both en and bg. Follow existing code style and patterns.
- When done, run from the worktree root: ${A.checks}${item.checks ? `\n  then: ${item.checks}` : ''}
  and then: E2E_PORT=${port} ${A.e2e}
  Fix until everything passes. Report exact counts.
- Commit all your work on ${itemBranch(item)} (git add -A; git commit). The message: an imperative subject, a prose body explaining what and why, and this final line:
  ${TRAILER}
  Do not push. Do not merge.`,
      { label: `build:${item.slug}`, phase: 'Build', model: MODEL, isolation: 'worktree', schema: BUILD_SCHEMA },
    ).then((result) => (result ? { ...result, id: item.id, slug: item.slug, title: item.title, stage: stageNo } : null))
  }))

  const ready = results.filter((b) => b && b.commit)
  built.push(...ready)
  for (const b of ready) log(`${b.id} ${b.slug}: ${b.checksPassed ? 'green' : 'NOT green'} (${b.checkResults.replace(/\n/g, '; ')})`)
  const stageMissing = stageItems.filter((item) => !ready.some((b) => b.id === item.id))
  for (const item of stageMissing) {
    missing.push(item.id)
    log(`${item.id} ${item.slug}: no result, left out of integration`)
  }
  // Later stages build on this one, and review needs the whole milestone: a stage with unbuilt
  // items ends the run (after integrating what was built), instead of building on a partial base.
  const notStarted = A.items.filter((item) => (item.stage || 1) > stageNo).map((item) => item.id)
  const incomplete = () => ({
    milestone: M, built, missing, notStarted, integrations, green: false,
    error: `stage ${stageNo} is incomplete (${stageMissing.map((item) => item.id).join(', ')} not built); rerun with the missing and not-started items`,
  })
  if (ready.length === 0) {
    log(`Stopping: stage ${stageNo} built nothing${notStarted.length ? `; not started: ${notStarted.join(', ')}` : ''}`)
    return incomplete()
  }

  phase('Integrate')
  const extraChecks = [...new Set(stageItems.map((item) => item.checks).filter(Boolean))]
  const integration = await agent(
    `You integrate${label} milestone ${M} of the DeMolay Bulgaria monorepo in the checkout ${WORKDIR} (a git worktree of the milestone branch).

1. cd ${WORKDIR}; make sure branch ${A.branch} is checked out and the tree is clean (git status --porcelain empty). If it is not, stop and report.
2. Merge these item branches in this order with "git merge --no-ff --no-edit <branch>":
${ready.map((b) => `   - ${b.branch}   (${b.id} ${b.title}; ${b.checksPassed ? 'green in its worktree' : 'NOT green in its worktree: ' + b.notes})`).join('\n')}
   Resolve conflicts so that BOTH sides' intent survives; the spec ${A.spec} says what each item must do. Lock files: resolve package-lock.json by re-running npm install.
3. npm install --no-audit --no-fund if any package.json changed, then run: ${A.checks}${extraChecks.length ? `\n   then: ${extraChecks.join(' && ')}` : ''}
   and: E2E_PORT=${PORT - 10} ${A.e2e}
4. If something fails only because of the combination, fix it minimally and commit ("Fix the integration of ${M} work items" + prose body + final line "${TRAILER}").
   If an item branch is fundamentally broken, undo its merge (git reset --hard to before it, then continue) and list it under skipped with the reason.
Report exact check counts and the final HEAD sha. Do not push.`,
    { label: `integrate${stageNumbers.length > 1 ? `:stage-${stageNo}` : ''}`, phase: 'Integrate', model: MODEL, schema: INTEGRATE_SCHEMA },
  )
  if (!integration) return { milestone: M, built, missing, integrations, green: false, error: `integration agent returned nothing${label}` }
  integrations.push({ stage: stageNo, ...integration })
  log(`Integrated${label} ${integration.merged.length}/${ready.length}; checks ${integration.checksPassed ? 'green' : 'RED'}, e2e ${integration.e2ePassed ? 'green' : 'RED'}`)
  if (stageMissing.length) {
    log(`Stopping: stage ${stageNo} is incomplete${notStarted.length ? `; not started: ${notStarted.join(', ')}` : ''}`)
    return incomplete()
  }
}

const lastIntegration = integrations[integrations.length - 1]
if (!lastIntegration) return { milestone: M, built, missing, integrations, green: false, error: 'nothing was integrated' }

// ---------------------------------------------------------------------------------------------
// Review: each lens reviews the milestone diff; each finding faces two independent refuters.
// ---------------------------------------------------------------------------------------------
phase('Review')
const diffCmd = `git -C ${WORKDIR} diff -M ${A.diffBase}...${A.branch}`
const dropped = []
const reviewed = await pipeline(
  LENSES,
  (lens) => agent(
    `Review milestone ${M} of the DeMolay Bulgaria monorepo through the "${lens.key}" lens: ${lens.focus}.

The change is: ${diffCmd}  (pure renames are earlier moves: ignore them). The spec is ${WORKDIR}/${A.spec}; project rules are in ${WORKDIR}/CLAUDE.md.
${SHARED_CHECKOUT_RULES}

Report only real defects that this diff introduces or leaves unfinished against the spec, each confirmed by reading the code. No style nits, no speculation. At most ${MAX_FINDINGS} findings, most severe first. An empty list is a good answer when the change is sound.`,
    { label: `review:${lens.key}`, phase: 'Review', model: MODEL, schema: FINDINGS_SCHEMA, ...(lens.agentType ? { agentType: lens.agentType } : {}) },
  ),
  (review, lens) => {
    const findings = (review && review.findings) || []
    if (findings.length > MAX_FINDINGS) dropped.push(...findings.slice(MAX_FINDINGS).map((f) => `${lens.key}: ${f.title}`))
    return parallel(findings.slice(0, MAX_FINDINGS).map((finding) => () =>
      parallel([0, 1].map((n) => () => agent(
        `A reviewer (lens "${lens.key}") claims a defect in milestone ${M} of the DeMolay Bulgaria monorepo (checkout ${WORKDIR}, change: ${diffCmd}).

Claim: [${finding.severity}] ${finding.title}
Location: ${finding.file}:${finding.line}
Evidence given: ${finding.evidence}

Try to REFUTE it${n === 1 ? ', paying particular attention to whether it is actually reachable in this app and introduced by this change rather than pre-existing' : ''}. Read the cited code and whatever it depends on. It is refuted if it is wrong, unreachable, already handled elsewhere, or not caused by this change. If you cannot confirm it is real, answer refuted=true.
${SHARED_CHECKOUT_RULES}`,
        { label: `verify:${lens.key}:${finding.file.split('/').pop()}#${n + 1}`, phase: 'Review', model: MODEL, schema: VERDICT_SCHEMA },
      ))).then((votes) => {
        const valid = votes.filter(Boolean)
        const upheld = valid.filter((v) => !v.refuted).length
        return { ...finding, lens: lens.key, upheld, votes: valid }
      }),
    ))
  },
)
if (dropped.length) log(`Not verified (over the ${MAX_FINDINGS}-per-lens cap): ${dropped.join(' | ')}`)
const allFindings = reviewed.filter(Boolean).flat().filter(Boolean)
const confirmed = allFindings.filter((f) => f.upheld >= 1)
log(`Review: ${allFindings.length} findings, ${confirmed.length} survived verification`)

// ---------------------------------------------------------------------------------------------
// Fix: apply confirmed findings and repair any red checks; at most three rounds.
// ---------------------------------------------------------------------------------------------
phase('Fix')
const allExtraChecks = [...new Set(A.items.map((item) => item.checks).filter(Boolean))]
const rounds = []
let green = lastIntegration.checksPassed && lastIntegration.e2ePassed && confirmed.length === 0
let lastStatus = lastIntegration
for (let round = 1; !green && round <= 3; round++) {
  const todo = round === 1 ? confirmed : []
  const fix = await agent(
    `You fix milestone ${M} of the DeMolay Bulgaria monorepo in the checkout ${WORKDIR}, on branch ${A.branch} (round ${round} of at most 3). Read CLAUDE.md and ${A.spec} first.

${todo.length ? `Confirmed review findings to fix (each was upheld by an independent verifier; decline one only if you prove it wrong, and say why):
${todo.map((f, i) => `${i + 1}. [${f.severity}] (${f.lens}) ${f.title}, ${f.file}:${f.line}\n   Evidence: ${f.evidence}\n   Suggested fix: ${f.fix}`).join('\n')}` : 'No review findings this round.'}

Current check status: ${lastStatus.checkResults}${lastStatus.checksPassed && lastStatus.e2ePassed ? '' : '\nSome checks are RED: make them green without weakening or skipping tests.'}

Then run: ${A.checks}${allExtraChecks.length ? `\nthen: ${allExtraChecks.join(' && ')}` : ''}
and: E2E_PORT=${PORT - 9} ${A.e2e}
Commit your changes (imperative subject, prose body, final line "${TRAILER}"). Do not push. Report exact counts and the HEAD sha.`,
    { label: `fix:round-${round}`, phase: 'Fix', model: MODEL, schema: FIX_SCHEMA },
  )
  if (!fix) break
  rounds.push(fix)
  lastStatus = fix
  green = fix.checksPassed && fix.e2ePassed
  log(`Fix round ${round}: applied ${fix.applied.length}, declined ${fix.declined.length}; checks ${fix.checksPassed ? 'green' : 'RED'}, e2e ${fix.e2ePassed ? 'green' : 'RED'}`)
}

return {
  milestone: M,
  green,
  built: built.map((b) => ({ id: b.id, stage: b.stage, branch: b.branch, checksPassed: b.checksPassed, checkResults: b.checkResults, summary: b.summary, notes: b.notes })),
  missing,
  integrations,
  findings: {
    confirmed: confirmed.map((f) => ({ lens: f.lens, severity: f.severity, title: f.title, file: f.file, line: f.line, upheld: f.upheld })),
    refuted: allFindings.filter((f) => f.upheld === 0).map((f) => ({ lens: f.lens, title: f.title, reasons: f.votes.map((v) => v.reason) })),
    notVerified: dropped,
  },
  fixRounds: rounds,
  finalStatus: lastStatus.checkResults,
  headSha: lastStatus.headSha,
}
