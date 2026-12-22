# texas-holdem — handover

orich4321/texas-holdem @ db26a8f

packages/poker-core owns transitions, legal actions, evaluation and projections. apps/server authenticates commands, serializes actions under room locks and writes signed snapshots through Prisma. Socket.IO emits individual views. apps/web renders Next.js routes. Review apps/server/prisma/schema.prisma and tests/server-private-hand-snapshot.test.mjs together.

The design review exhausted its iteration allowance. Inspect league-design-review.md before repeating design work. Check duplicate historical rows and private information in link previews.

Reconcile standings with verified historical games and test mobile, keyboard navigation and reduced motion. Preserve charcoal, gold, Hebrew labels and chip units. No additional feature commitment verified.

pnpm test, pnpm typecheck, pnpm lint. Use pnpm test:persistence only against disposable infrastructure. Focus on tests/public-stats.test.mjs and tests/table-state-recovery.test.mjs.
