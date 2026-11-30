export default [
    {
        files: ['server/**/*.js', 'public/*.js', 'tests/*.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'module',
            globals: { Buffer: 'readonly', URL: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly', window: 'readonly', document: 'readonly', fetch: 'readonly', console: 'readonly', process: 'readonly', localStorage: 'readonly', location: 'readonly', history: 'readonly', navigator: 'readonly', URLSearchParams: 'readonly', requestAnimationFrame: 'readonly', Blob: 'readonly', FileReader: 'readonly', AbortSignal: 'readonly', btoa: 'readonly', prompt: 'readonly', confirm: 'readonly', alert: 'readonly', ADWDatabase: 'readonly', ADWAuth: 'readonly', ADWBooking: 'readonly', ADWNotifications: 'readonly', ADWEscape: 'readonly', ADW_POSTAL_CODES: 'readonly', showToast: 'readonly', JSDOM: 'readonly' }
        },
        rules: {
            'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
            'no-undef': 'error',
            'no-redeclare': 'error',
            'no-func-assign': 'error'
        }
    }
];
