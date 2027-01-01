// Run ESLint in plain Node so its configuration loader is not affected by jsdom.
const { execFileSync } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');
const marker = 'LINT_COMPATIBILITY_RESULT=';

const script = `const path = require('path');
const root = process.cwd();
const { ESLint, loadESLint } = require('eslint');
const js = require('@eslint/js');
const { ConfigArray } = require('@humanwhocodes/config-array');

async function main() {
  const rules = messages => messages.map(m => m.ruleId);
  const filePath = path.join(root, 'src', 'pages', 'LintExample.js');
  const nl = String.fromCharCode(10);

  const legacy = new ESLint({ cwd: root });
  const config = await legacy.calculateConfigForFile(filePath);
  const [valid] = await legacy.lintText(
    ['const value = process.env.NODE_ENV;', 'export default value;'].join(nl),
    { filePath }
  );
  const [invalid] = await legacy.lintText(
    'export default function example() { return missingLintVariable; }',
    { filePath }
  );
  const files = await legacy.lintFiles(['src/index.js', 'src/craco.test.js']);

  const FlatESLint = await loadESLint({ useFlatConfig: true, cwd: root });
  const flat = new FlatESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: [
      js.configs.recommended,
      { files: ['**/*.js'], rules: { 'no-undef': 'error' } }
    ]
  });
  const [flatResult] = await flat.lintText('missingLintVariable;', { filePath });

  const configs = new ConfigArray([
    { ignores: ['ignored/**'], name: 'global ignores' },
    { files: ['**/*.js'], name: 'javascript' }
  ], { basePath: root });
  configs.normalizeSync();

  const result = {
    unusedVars: config.rules['no-unused-vars'],
    nodeGlobal: config.globals && config.globals.process,
    valid: valid.messages,
    invalid: rules(invalid.messages),
    files: files.map(f => ({
      file: path.relative(root, f.filePath),
      fatal: f.messages.filter(m => m.fatal)
    })),
    flat: rules(flatResult.messages),
    ignored: configs.isIgnored(path.join(root, 'ignored', 'a.js')),
    matched: Boolean(configs.getConfig(filePath)),
    unmatched: Boolean(configs.getConfig(path.join(root, 'src', 'example.css'))),
    rejected: [undefined, null, 'invalid'].map(value => {
      try {
        new ConfigArray([value], { basePath: root }).normalizeSync();
        return false;
      } catch (error) {
        return true;
      }
    })
  };
  process.stdout.write(nl + 'LINT_COMPATIBILITY_RESULT=' + JSON.stringify(result) + nl);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});`;

test('project lint configuration works with the updated ESLint packages', () => {
  const output = execFileSync(process.execPath, ['-e', script], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, ESLINT_USE_FLAT_CONFIG: 'false' }
  });
  const line = output.split(String.fromCharCode(10)).find(item => item.startsWith(marker));
  expect(line).toBeDefined();
  const result = JSON.parse(line.slice(marker.length));
  const failures = [];
  const check = assertion => {
    try { assertion(); } catch (error) { failures.push(error.message); }
  };
  check(() => {
    expect([1, 'warn']).toContain(Array.isArray(result.unusedVars) ? result.unusedVars[0] : result.unusedVars);
  });
  check(() => {
    expect(result.valid).toEqual([]);
  });
  check(() => {
    expect(result.invalid).toContain('no-undef');
  });
  check(() => {
    expect([...result.files].sort((a, b) => a.file.localeCompare(b.file))).toEqual([
      { file: path.join('src', 'craco.test.js'), fatal: [] },
      { file: path.join('src', 'index.js'), fatal: [] }
    ]);
  });
  check(() => {
    expect(result.flat).toContain('no-undef');
  });
  check(() => {
    expect(result.ignored).toBe(true);
  });
  check(() => {
    expect(result.matched).toBe(true);
  });
  check(() => {
    expect(result.unmatched).toBe(false);
  });
  check(() => {
    expect(result.rejected).toEqual([true, true, true]);
  });
  expect(failures).toEqual([]);
}, 70000);
