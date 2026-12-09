import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readIndexDiskUsage } from '../src/index/indexDiskUsage';
import { IndexMeta } from '../src/index/types';
import { formatIndexSize } from '../src/ui/formatIndexSize';
import { mergeIndexCatalog } from '../src/ui/indexCatalog';

function meta(id: string, dbPath: string, name = id): IndexMeta {
  return {
    id,
    name,
    dbPath,
    rootDirs: [],
    readOnly: true,
    directoryMappings: [],
    workspaceHashes: [],
    createdAt: 1,
    updatedAt: 1,
  };
}

async function run(): Promise<void> {
  const root = path.resolve('index-catalog-test');
  const activePath = path.join(root, 'active.db');
  const availablePath = path.join(root, 'available.db');

  const activeAfterPeerDelete = mergeIndexCatalog(
    [meta('available', availablePath)],
    [meta('active', activePath)]
  );
  assert.deepStrictEqual(
    activeAfterPeerDelete.map((item) => item.id),
    ['active', 'available'],
    'an active service must remain visible after its registry row is deleted'
  );

  const activeWinsDuplicates = mergeIndexCatalog(
    [
      meta('active', path.join(root, 'moved-in-registry.db'), 'stale id'),
      meta('duplicate-path', activePath, 'stale path'),
      meta('available', availablePath),
    ],
    [meta('active', activePath, 'active service')]
  );
  assert.deepStrictEqual(
    activeWinsDuplicates.map((item) => [item.id, item.name]),
    [
      ['active', 'active service'],
      ['available', 'available'],
    ],
    'active services must win both id and physical-path collisions without duplicate cards'
  );

  const duplicateRegistryPaths = mergeIndexCatalog(
    [meta('first', availablePath), meta('second', availablePath)],
    []
  );
  assert.deepStrictEqual(
    duplicateRegistryPaths.map((item) => item.id),
    ['first'],
    'duplicate catalog rows for one physical database must render once'
  );

  const peerPath = path.join(root, 'peer.db');
  const sameAsActivePeerPath = activePath;
  const withExternal = mergeIndexCatalog(
    [meta('available', availablePath)],
    [meta('active', activePath, 'active service')],
    [
      meta('peer-only', peerPath, 'from vscode'),
      meta('peer-same-path-different-id', sameAsActivePeerPath, 'peer duplicate'),
      meta('peer-same-as-available', availablePath, 'peer available dup'),
    ]
  );
  assert.deepStrictEqual(
    withExternal.map((item) => [item.id, item.name]),
    [
      ['active', 'active service'],
      ['available', 'available'],
      ['peer-only', 'from vscode'],
    ],
    'external peer entries append after local/active and lose same-path collisions'
  );

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-catalog-size-'));
  try {
    const db = path.join(temp, 'index.db');
    assert.strictEqual(await readIndexDiskUsage(db), null);
    fs.writeFileSync(db, '');
    assert.strictEqual(await readIndexDiskUsage(db), 0);
    fs.writeFileSync(db, Buffer.alloc(1024));
    fs.writeFileSync(`${db}-wal`, Buffer.alloc(128));
    fs.writeFileSync(`${db}-shm`, Buffer.alloc(64));
    fs.writeFileSync(`${db}-journal`, Buffer.alloc(32));
    fs.writeFileSync(`${db}.writer.lock`, 'excluded');
    assert.strictEqual(await readIndexDiskUsage(db), 1248);
    fs.unlinkSync(db);
    assert.strictEqual(await readIndexDiskUsage(db), 224, 'orphaned SQLite files still occupy disk space');
    fs.mkdirSync(db);
    assert.strictEqual(await readIndexDiskUsage(db), null, 'an invalid path must not appear as zero');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }

  assert.strictEqual(formatIndexSize(0, 'en'), '0 KB');
  assert.strictEqual(formatIndexSize(1, 'en'), '0.001 KB');
  assert.strictEqual(formatIndexSize(1536, 'zh-CN'), '1.5 KB');
  assert.strictEqual(formatIndexSize(1024 ** 2, 'en'), '1 MB');
  assert.strictEqual(formatIndexSize(1.5 * 1024 ** 2, 'de'), '1,5 MB');
  assert.strictEqual(formatIndexSize(1024 ** 3, 'zh-TW'), '1 GB');

  const bundles = ['zh-cn', 'zh-tw'].map(language => JSON.parse(fs.readFileSync(
    path.join(__dirname, '..', 'l10n', `bundle.l10n.${language}.json`), 'utf8'
  )) as Record<string, string>);
  assert.deepStrictEqual(Object.keys(bundles[0]).sort(), Object.keys(bundles[1]).sort());
  for (const bundle of bundles) {
    for (const key of ['Disk usage', 'Unavailable', 'Force delete', 'Force delete “{0}”?']) {
      assert.ok(bundle[key] && bundle[key] !== key, `missing translation for ${key}`);
    }
    for (const [message, translation] of Object.entries(bundle)) {
      assert.deepStrictEqual((translation.match(/\{\d+\}/g) ?? []).sort(), (message.match(/\{\d+\}/g) ?? []).sort());
    }
  }
  console.log('indexCatalog tests passed');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
