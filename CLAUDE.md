## Migration context for texas-holdem

orich4321/texas-holdem @ db26a8f · Sparse working tree. Check exclusions before builds.

Online Hold’em for a private group of friends, with a public Hebrew standings page.

packages/poker-core owns transitions, legal actions, evaluation and projections. apps/server authenticates commands, serializes actions under room locks and writes signed snapshots through Prisma. Socket.IO emits individual views. apps/web renders Next.js routes. Review apps/server/prisma/schema.prisma and tests/server-private-hand-snapshot.test.mjs together.

Only expose the authenticated player projection. Preserve chip totals, reconnect recovery, verified historical participation and responsive RTL standings. Keep raw identities and hand data private.

pnpm install --frozen-lockfile, then pnpm dev. Inspect environment requirements before starting services.

pnpm test, pnpm typecheck, pnpm lint. Use pnpm test:persistence only against disposable infrastructure. Focus on tests/public-stats.test.mjs and tests/table-state-recovery.test.mjs.

Use Hebrew for progress, keep credentials private and ask before publishing. Read docs/ai-context/INDEX.md for historical work, HANDOVER.md before resuming and DEPLOYMENT.md before release.
