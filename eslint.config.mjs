// ESLint の設定（package.json は作らず、`npx --yes eslint@10.16.0` で動かす）。
//   npx で動かすと @eslint/js や globals を import できないので、recommended のうち
//   このリポジトリで意味のあるルールと、使っているグローバル変数をここに直接書く。
const rules = {
  'no-undef': 'error',
  'no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'none' }],
  'no-redeclare': 'error',
  'no-dupe-keys': 'error',
  'no-dupe-else-if': 'error',
  'no-duplicate-case': 'error',
  'no-unreachable': 'error',
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-self-assign': 'error',
  'no-self-compare': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
  'no-unsafe-optional-chaining': 'error',
  'no-cond-assign': 'error',
  'no-empty': ['error', { allowEmptyCatch: true }],
  'no-fallthrough': 'error',
  'no-sparse-arrays': 'error',
  'no-useless-escape': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  eqeqeq: ['error', 'smart'],
  'prefer-const': 'error',
  'no-var': 'error',
};

const readonly = (names) => Object.fromEntries(names.map((n) => [n, 'readonly']));

// ブラウザで使っているもの
const browser = readonly([
  'window',
  'document',
  'location',
  'navigator',
  'console',
  'alert',
  'confirm',
  'prompt',
  'setTimeout',
  'clearTimeout',
  'requestAnimationFrame',
  'MutationObserver',
  'URL',
  'URLSearchParams',
]);

// Tampermonkey / Violentmonkey が渡すもの（@grant に書いたもの）
const userscript = readonly([
  'GM_getValue',
  'GM_setValue',
  'GM_xmlhttpRequest',
  'GM_registerMenuCommand',
  'GM_addValueChangeListener',
  'GM_info',
  'unsafeWindow',
]);

// Node で使っているもの（テストと tools/）
const node = readonly([
  'console',
  'process',
  'fetch',
  'setTimeout',
  'clearTimeout',
  'URL',
  'URLSearchParams',
  'structuredClone',
  'globalThis',
]);

export default [
  { ignores: ['.claude/'] },
  {
    files: ['gofile-jd2.user.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'script', globals: { ...browser, ...userscript } },
    rules,
  },
  {
    files: ['**/*.mjs'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: node },
    rules,
  },
];
