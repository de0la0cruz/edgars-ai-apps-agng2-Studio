import assert from 'node:assert/strict';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  missingComponents,
  REQUIRED_COMPONENTS,
  unexpectedComponents,
  compileSchemaGraph,
  validateLaunchdTemplates,
  validateMjsSyntax,
  validateDocumentationContracts,
} from '../scripts/package-lib.mjs';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const launchdNames = Object.freeze([
  'com.agng.sector14.coordinator.plist.template',
  'com.agng.sector14.watchdog.plist.template',
]);

async function makeLaunchdFixture() {
  const root = await mkdtemp(join(tmpdir(), 'sector14-launchd-verifier-'));
  const launchd = join(root, 'launchd');
  await mkdir(launchd, { mode: 0o700 });
  for (const filename of launchdNames) {
    await copyFile(join(packageRoot, 'launchd', filename), join(launchd, filename));
  }
  return root;
}

async function mutateTemplate(root, filename, search, replacement) {
  const path = join(root, 'launchd', filename);
  const original = await readFile(path, 'utf8');
  assert.ok(original.includes(search), `fixture must contain mutation target ${search}`);
  await writeFile(path, original.replace(search, replacement), 'utf8');
}

test('release verifier requires the complete authored tree and rejects additions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sector14-required-components-'));
  try {
    for (const relativePath of REQUIRED_COMPONENTS) {
      const absolutePath = join(root, relativePath);
      await mkdir(dirname(absolutePath), { recursive: true });
      await writeFile(absolutePath, 'required\n', 'utf8');
    }
    assert.deepEqual(await missingComponents(root), []);
    assert.deepEqual(await unexpectedComponents(root), []);
    await writeFile(join(root, 'UNEXPECTED.txt'), 'not constitutional\n', 'utf8');
    assert.deepEqual(await unexpectedComponents(root), ['UNEXPECTED.txt']);
    await unlink(join(root, 'UNEXPECTED.txt'));
    for (const relativePath of REQUIRED_COMPONENTS) {
      const absolutePath = join(root, relativePath);
      await unlink(absolutePath);
      assert.ok(
        (await missingComponents(root)).includes(relativePath),
        `${relativePath} deletion must be reported`,
      );
      await writeFile(absolutePath, 'required\n', 'utf8');
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('release verifier accepts the exact two constitutional launchd templates', async () => {
  assert.deepEqual(await validateLaunchdTemplates(packageRoot), []);
});

test('release verifier binds final-activation, current-LIVE, and SQLite custody documentation contracts', async (t) => {
  assert.deepEqual(await validateDocumentationContracts(packageRoot), []);
  const paths = [
    'AGENTS_READ_FIRST.md',
    'docs/ADAPTER_CONTRACT.md',
    'workflows/ACTIVATION.md',
    'workflows/HOURLY_ATTESTATION.md',
    'prompts/SECTOR14_IDENTICAL_OWNER_STEERING_PROMPT.md',
    'prompts/SECTOR14_UNIVERSAL_SESSION_ADOPTION_PROMPT.md',
  ];
  const mutations = [
    ['docs/ADAPTER_CONTRACT.md', 'sector14_registration_clock_utc', 'forged_registration_clock_utc'],
    ['docs/ADAPTER_CONTRACT.md', 'PRAGMA recursive_triggers=ON', 'PRAGMA recursive_triggers=OFF'],
    ['docs/ADAPTER_CONTRACT.md', 'PRAGMA journal_mode=WAL', 'PRAGMA journal_mode=DELETE'],
    ['docs/ADAPTER_CONTRACT.md', 'registration_predecessor_binding', 'untrusted_predecessor_link'],
    ['docs/ADAPTER_CONTRACT.md', 'bindPendingDirectiveForExecution({directiveDigest})', 'loadCallerSelectedCurrentState()'],
    ['workflows/ACTIVATION.md', 'ON CONFLICT ... DO UPDATE', 'ON CONFLICT ... DO NOTHING'],
    ['workflows/HOURLY_ATTESTATION.md', 'slotDirectiveDigest', 'forgedDirectiveDigest'],
    ['workflows/HOURLY_ATTESTATION.md', 'finality_ancestry_validation_admission_digest', 'unverified_finality_digest'],
    ['prompts/SECTOR14_IDENTICAL_OWNER_STEERING_PROMPT.md', 'PRAGMA foreign_keys=ON', 'PRAGMA foreign_keys=OFF'],
    ['prompts/SECTOR14_UNIVERSAL_SESSION_ADOPTION_PROMPT.md', 'no transaction/savepoint', 'inside a transaction'],
    ['prompts/SECTOR14_UNIVERSAL_SESSION_ADOPTION_PROMPT.md', 'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED', 'SQLITE_GUARD_IGNORED'],
  ];
  for (const [relativePath, search, replacement] of mutations) {
    await t.test(`${relativePath} rejects removal of ${search}`, async () => {
      const root = await mkdtemp(join(tmpdir(), 'sector14-doc-contract-'));
      try {
        for (const path of paths) {
          await mkdir(dirname(join(root, path)), { recursive: true });
          await copyFile(join(packageRoot, path), join(root, path));
        }
        const target = join(root, relativePath);
        const original = await readFile(target, 'utf8');
        assert.ok(original.includes(search), `fixture must contain documentation token ${search}`);
        await writeFile(target, original.split(search).join(replacement), 'utf8');
        assert.ok(
          (await validateDocumentationContracts(root)).some((error) => error.includes(search)),
          `missing ${search} must fail documentation verification`,
        );
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  }
});

test('release verifier runs node --check over nested .mjs files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sector14-mjs-verifier-'));
  try {
    await mkdir(join(root, 'nested'));
    await writeFile(join(root, 'good.mjs'), 'export const value = 1;\n', 'utf8');
    await writeFile(join(root, 'nested', 'bad.mjs'), 'export const = ;\n', 'utf8');
    await writeFile(join(root, 'ignored.js'), 'this is not checked', 'utf8');
    const errors = await validateMjsSyntax(root);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^nested\/bad\.mjs: node --check failed/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('release verifier rejects an under-specified prefixItems tuple', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sector14-strict-tuple-'));
  try {
    await mkdir(join(root, 'schemas'), { recursive: true });
    await writeFile(join(root, 'schemas', 'unsafe-prefix.schema.json'), JSON.stringify({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: 'https://schemas.agng.local/sector14/1.0.0/unsafe-prefix.schema.json',
      type: 'array',
      prefixItems: [{ const: 'MUST_BE_FIRST' }],
    }), 'utf8');
    await assert.rejects(
      compileSchemaGraph(root),
      /strict tuple requires minItems for the complete prefix and items:false, a typed items tail, or maxItems within the prefix/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('release verifier rejects malformed plist XML', async () => {
  const root = await makeLaunchdFixture();
  try {
    await mutateTemplate(
      root,
      launchdNames[0],
      '</plist>',
      '</not-plist>',
    );
    const errors = await validateLaunchdTemplates(root);
    assert.ok(errors.some((error) => error.includes('exact plist 1.0 root is required')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('release verifier rejects extra launchd entries and required-template symlinks', async (t) => {
  await t.test('extra entry', async () => {
    const root = await makeLaunchdFixture();
    try {
      await writeFile(join(root, 'launchd', 'unexpected.plist.template'), '<plist/>\n', 'utf8');
      const errors = await validateLaunchdTemplates(root);
      assert.ok(errors.some((error) => error.startsWith('launchd: entries must be exactly')));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  await t.test('required symlink', async () => {
    const root = await makeLaunchdFixture();
    try {
      const coordinator = join(root, 'launchd', launchdNames[0]);
      await unlink(coordinator);
      await symlink(launchdNames[1], coordinator);
      const errors = await validateLaunchdTemplates(root);
      assert.ok(errors.includes(`launchd/${launchdNames[0]}: symbolic links are forbidden`));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

test('release verifier rejects launchd semantic mutations', async (t) => {
  const cases = [
    {
      name: 'coordinator Label',
      filename: launchdNames[0],
      search: '<string>com.agng.sector14.coordinator</string>',
      replacement: '<string>com.agng.sector14.untrusted</string>',
      field: 'Label',
    },
    {
      name: 'coordinator KeepAlive',
      filename: launchdNames[0],
      search: '<key>KeepAlive</key>\n  <true/>',
      replacement: '<key>KeepAlive</key>\n  <false/>',
      field: 'KeepAlive',
    },
    {
      name: 'coordinator ProgramArguments',
      filename: launchdNames[0],
      search: '<string>coordinator</string>',
      replacement: '<string>watchdog</string>',
      field: 'ProgramArguments',
    },
    {
      name: 'removed VM loader flag',
      filename: launchdNames[0],
      search: '<string>--disallow-code-generation-from-strings</string>',
      replacement: '<string>--experimental-vm-modules</string>\n    <string>--disallow-code-generation-from-strings</string>',
      field: 'ProgramArguments',
    },
    {
      name: 'coordinator ThrottleInterval',
      filename: launchdNames[0],
      search: '<key>ThrottleInterval</key>\n  <integer>300</integer>',
      replacement: '<key>ThrottleInterval</key>\n  <integer>301</integer>',
      field: 'ThrottleInterval',
    },
    {
      name: 'watchdog StartInterval',
      filename: launchdNames[1],
      search: '<key>StartInterval</key>\n  <integer>300</integer>',
      replacement: '<key>StartInterval</key>\n  <integer>301</integer>',
      field: 'StartInterval',
    },
    {
      name: 'ProcessType',
      filename: launchdNames[1],
      search: '<key>ProcessType</key>\n  <string>Background</string>',
      replacement: '<key>ProcessType</key>\n  <string>Interactive</string>',
      field: 'ProcessType',
    },
    {
      name: 'Umask',
      filename: launchdNames[1],
      search: '<key>Umask</key>\n  <integer>63</integer>',
      replacement: '<key>Umask</key>\n  <integer>18</integer>',
      field: 'Umask',
    },
    {
      name: 'stdout topology',
      filename: launchdNames[0],
      search: '<key>StandardOutPath</key>\n  <string>/dev/null</string>',
      replacement: '<key>StandardOutPath</key>\n  <string>/tmp/sector14.log</string>',
      field: 'StandardOutPath',
    },
    {
      name: 'stderr topology',
      filename: launchdNames[1],
      search: '<key>StandardErrorPath</key>\n  <string>/dev/null</string>',
      replacement: '<key>StandardErrorPath</key>\n  <string>/tmp/sector14.err</string>',
      field: 'StandardErrorPath',
    },
  ];

  for (const mutation of cases) {
    await t.test(mutation.name, async () => {
      const root = await makeLaunchdFixture();
      try {
        await mutateTemplate(root, mutation.filename, mutation.search, mutation.replacement);
        const errors = await validateLaunchdTemplates(root);
        assert.ok(
          errors.some((error) => error.includes(`: ${mutation.field} does not match`)),
          `expected ${mutation.field} rejection, received ${errors.join('; ')}`,
        );
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  }
});
