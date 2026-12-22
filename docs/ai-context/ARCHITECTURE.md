# texas-holdem — architecture

packages/poker-core owns transitions, legal actions, evaluation and projections. apps/server authenticates commands, serializes actions under room locks and writes signed snapshots through Prisma. Socket.IO emits individual views. apps/web renders Next.js routes. Review apps/server/prisma/schema.prisma and tests/server-private-hand-snapshot.test.mjs together.
