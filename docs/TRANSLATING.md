# Adding a language

1. Copy `web/locales/en.js` to a new file, for example `web/locales/kpe.js` for Kpelle.
2. Translate the text on the **right** of each line. Leave the name on the left, and words in `{braces}`, as they are.
   `'visit.start': 'Start visit',`  →  translate only `Start visit`.
3. In `web/js/i18n.js`, add a line to `LANGUAGES`:
   ```js
   kpe: { name: 'Kpɛlɛɛ', load: async () => (await import('../locales/kpe.js')).default },
   ```
4. Restart the server. The language can be chosen on the sign-in page and under More.

Anything not translated yet appears in English, so you can begin with the most used screens: `login`, `nav`, `today`, `patient`, `visit`.

Have a health worker who speaks the language check it in use, especially warnings and doses. Diagnoses, medicines and test names (`shared/catalog.js`) stay in English so that records and reports match across clinics.
