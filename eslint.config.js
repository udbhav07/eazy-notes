import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const unsafeHtmlSyntax = [
  {
    selector: 'MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]',
    message: 'Build DOM with createElement/textContent; HTML string sinks are banned.',
  },
];

// Import-path patterns for the Architecture §4.3 layer rules.
const SW = { regex: '(^|/)sw(/|$)', message: 'Only sw/ may import sw/.' };
const DB_WRITE = { regex: '(^|/)db\\.write(\\.ts)?$', message: 'Only sw/ may import db.write.' };
const PAGE = { regex: '(^|/)page(/|$)', message: 'Page scripts are injected, not imported.' };
const OFFSCREEN = { regex: '(^|/)offscreen(/|$)', message: 'offscreen/ is its own context.' };
const ANY_POPUP = { regex: '(^|/)popup(/|$)', message: 'popup/ is a page, not a library.' };
const POPUP = { regex: '(^|/)popup/(?!components/)', message: 'Import only popup/components.' };
const WELCOME_VIEWER = {
  regex: '(^|/)(welcome|viewer)(/|$)',
  message: 'Pages do not import each other.',
};
const OUT_OF_PAGE = { regex: '^\\.\\./', message: 'page/ may import only npm packages and page/.' };
const OFFSCREEN_NPM = {
  regex: '^(?![./])(?!fflate$)',
  message: 'offscreen/ may import only fflate from npm.',
};
const IMPURE = {
  regex:
    '(^|/)(db|db\\.write|storage|messages|client|auth|drive|docs|rateLimit|offscreenHost|badge|alerts|runner|ops)(\\.ts)?$',
  message: 'Pure modules must not touch chrome, fetch, IndexedDB or the clock.',
};

const restrictImports = (...patterns) => ({
  'no-restricted-imports': ['error', { patterns }],
});

export default defineConfig(
  {
    ignores: ['dist/', 'node_modules/', 'docs/', '.claude/', 'test-results/', 'playwright-report/'],
  },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      'no-restricted-syntax': ['error', ...unsafeHtmlSyntax],
    },
  },
  { files: ['**/*.js'], ...tseslint.configs.disableTypeChecked },
  { files: ['src/**'], ignores: ['src/sw/**'], rules: restrictImports(SW) },
  // page/ stays importable: sw injects page functions via executeScript({ func }).
  { files: ['src/sw/**'], rules: restrictImports(ANY_POPUP, OFFSCREEN, WELCOME_VIEWER) },
  {
    files: ['src/shared/**'],
    rules: restrictImports(SW, DB_WRITE, PAGE, ANY_POPUP, OFFSCREEN, WELCOME_VIEWER),
  },
  {
    files: ['src/popup/**'],
    rules: restrictImports(SW, DB_WRITE, PAGE, OFFSCREEN, WELCOME_VIEWER),
  },
  {
    files: ['src/welcome/**', 'src/viewer/**'],
    rules: restrictImports(SW, DB_WRITE, PAGE, OFFSCREEN, POPUP, WELCOME_VIEWER),
  },
  {
    files: ['src/offscreen/**'],
    rules: restrictImports(SW, DB_WRITE, PAGE, POPUP, WELCOME_VIEWER, OFFSCREEN_NPM),
  },
  { files: ['src/page/**'], rules: restrictImports(OUT_OF_PAGE) },
  {
    files: [
      'src/shared/{names,sanitize,crop,copy}.ts',
      'src/sw/sync/classify.ts',
      'src/sw/google/{buildAppend,buildRemove}.ts',
    ],
    rules: {
      ...restrictImports(SW, PAGE, ANY_POPUP, OFFSCREEN, WELCOME_VIEWER, IMPURE),
      'no-restricted-globals': ['error', 'chrome', 'fetch', 'indexedDB'],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Pass time in as a parameter.' },
      ],
      'no-restricted-syntax': [
        'error',
        ...unsafeHtmlSyntax,
        {
          selector: 'NewExpression[callee.name="Date"][arguments.length=0]',
          message: 'Pass time in as a parameter.',
        },
      ],
    },
  },
);
