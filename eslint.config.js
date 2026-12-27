import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'public/**/*', 'server/**/*', 'src/**/*', 'netlify/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
