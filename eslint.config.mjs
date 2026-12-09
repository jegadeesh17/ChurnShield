import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['node_modules/**', 'coverage/**', '.worktrees/**', 'research/**', 'docs/**', '**/*.mjs'] },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      'no-console': 'error',
    },
  },
  {
    files: ['src/shared/log.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@forge/*', '../../*', '../../../*', '../../../../*', 'src/*', '/*'],
              message: 'src/domain must not import from outside src/domain or from @forge/*.',
            },
          ],
        },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Pass time in; the domain is pure.' },
        { object: 'Math', property: 'random', message: 'No randomness in the domain.' },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: "NewExpression[callee.name='Date']", message: 'Pass time in; the domain is pure.' },
        { selector: "CallExpression[callee.name='fetch']", message: 'No network access in the domain.' },
        { selector: "Identifier[name='fetch']", message: 'No network access in the domain.' },
      ],
    },
  },
);
