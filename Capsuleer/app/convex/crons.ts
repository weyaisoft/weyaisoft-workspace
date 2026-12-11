// trace: REQ-0025 REQ-0026 ARC-0014 IMP-0010
// The store's job queue restarts itself (store.ts kick_jobs): a run that loses its transaction to commits on every retry,
// or breaks a Convex limit, twice in a row (store.ts run_jobs tries once more at once), leaves its job waiting with no
// runner, and the next commit of that kind adds no runner.
import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()
crons.interval('kick store jobs', { minutes: 1 }, internal.store.kick_jobs, {})
export default crons
