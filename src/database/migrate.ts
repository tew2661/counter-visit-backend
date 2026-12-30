import { MigrationExecutor } from 'typeorm';
import db from './data-source';
import { legacy } from './legacy';

async function main() {
  const command = process.argv[2];
  if (!['run', 'show', 'revert'].includes(command))
    throw new Error('Expected run, show or revert');
  await db.initialize();
  const runner = db.createQueryRunner();
  try {
    await runner.connect();
    await runner.query('SELECT pg_advisory_lock(909000101)');
    await legacy(runner);
    const executor = new MigrationExecutor(db, runner);
    const names = db.migrations
      .map((m) => m.name ?? m.constructor.name)
      .sort((a, b) => a.slice(-13).localeCompare(b.slice(-13)));
    async function status() {
      const [table] = await runner.query(
        "SELECT to_regclass('visitly_migrations') AS present",
      );
      const done = table.present
        ? await runner.query('SELECT name FROM visitly_migrations ORDER BY id')
        : [];
      if (done.some((m: { name: string }, i: number) => m.name !== names[i]))
        throw new Error('Migration history drift');
      return done.length;
    }
    await status();
    if (command === 'run') await executor.executePendingMigrations();
    if (command === 'revert') await executor.undoLastMigration();
    const applied = await status();
    names.forEach((name, i) => console.log(i < applied ? '[X]' : '[ ]', name));
    console.log(
      'Migration status',
      applied === names.length ? 'applied' : 'pending',
    );
  } finally {
    await runner
      .query('SELECT pg_advisory_unlock(909000101)')
      .catch(() => undefined);
    await runner.release();
    await db.destroy();
  }
}
main().catch((error) => {
  console.error(
    error?.code || 'Migration failed',
    error?.constructor === Error
      ? error.message
      : 'Verify connection and migration prerequisites',
  );
  process.exitCode = 1;
});
