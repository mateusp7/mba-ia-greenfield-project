import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTestDataSource } from '../test/create-test-data-source';
import { CreateUsersAndChannels1775687773260 } from './migrations/1775687773260-CreateUsersAndChannels';
import { CreateAuthTokens1777579850478 } from './migrations/1777579850478-CreateAuthTokens';
import { CreateVideosAndVideoProcessingOutbox1796679075647 } from './migrations/1796679075647-CreateVideosAndVideoProcessingOutbox';

const MIGRATIONS = [
  CreateUsersAndChannels1775687773260,
  CreateAuthTokens1777579850478,
  CreateVideosAndVideoProcessingOutbox1796679075647,
];

const MANAGED_TABLES = [
  'channels',
  'refresh_tokens',
  'users',
  'verification_tokens',
  'video_processing_outbox',
  'videos',
];

describe('Database migrations (integration)', () => {
  const database = `migration_test_${randomUUID().replaceAll('-', '')}`;
  const admin = new DataSource({
    ...createTestDataSource({ synchronize: false }).options,
    entities: [],
  });
  const dataSource = createTestDataSource({
    database,
    migrations: MIGRATIONS,
    synchronize: false,
  });
  let databaseCreated = false;

  async function listManagedTables(): Promise<string[]> {
    const rows = await dataSource.query<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])
       ORDER BY table_name`,
      [MANAGED_TABLES],
    );
    return rows.map(({ table_name }) => table_name);
  }

  beforeAll(async () => {
    await admin.initialize();
    await admin.query(`CREATE DATABASE "${database}"`);
    databaseCreated = true;
    await dataSource.initialize();
  });

  afterAll(async () => {
    try {
      if (dataSource.isInitialized) {
        await dataSource.destroy();
      }
      if (databaseCreated) {
        await admin.query(`DROP DATABASE "${database}"`);
      }
    } finally {
      if (admin.isInitialized) {
        await admin.destroy();
      }
    }
  });

  it('applies every migration and reverts the video schema independently of auth', async () => {
    const applied = await dataSource.runMigrations();
    expect(applied.map(({ name }) => name)).toEqual(
      MIGRATIONS.map(({ name }) => name),
    );
    expect(await listManagedTables()).toEqual(MANAGED_TABLES);

    await dataSource.undoLastMigration();

    expect(await listManagedTables()).toEqual(MANAGED_TABLES.slice(0, 4));
    const [artifacts] = await dataSource.query<
      { status: string | null; pending: string | null }[]
    >(`SELECT to_regtype('public.videos_status_enum') AS status,
              to_regclass('public.idx_video_outbox_pending') AS pending`);
    expect(artifacts).toEqual({ status: null, pending: null });

    await dataSource.undoLastMigration();
    expect(await listManagedTables()).toEqual(['channels', 'users']);
  });
});
