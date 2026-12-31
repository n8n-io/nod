# Nod interface languages

Catalog strings live here; native menus and server diagnostics can also use
explicit message IDs from these catalogs. English (`en/`) is the source of
truth; other languages translate it. The app formats messages with
[ICU MessageFormat](https://unicode-org.github.io/icu/user-guide/formatting-and-messaging-intermediary/icu-message-format.html)
through [i18next](https://www.i18next.com/) and `i18next-icu`, so full
sentences — never fragments joined in code — carry named placeholders:

```json
{
  "usage": {
    "summary": "Your usage is {used} of {limit} in {month}.",
    "runsCount": "{count, plural, one {# run} other {# runs}}"
  }
}
```

- Keys are stable ids chosen by meaning, never the English text itself. Changing
  the English wording of a key keeps the key.
- Placeholders are named (`{model}`, `{month}`) and may move freely inside a
  translation. Every language must keep exactly the placeholders of English.
- Plurals use ICU `plural` with the categories that language has (English and
  French: `one`/`other`; Polish would add `few`/`many`).
- Rich text (links, emphasized words) uses numbered tags that the interface
  swaps for the real elements: `Read the <0>docs</0> for details.`
- `en` is the fallback when a translation is missing. The web app loads the
  initial selected catalog before rendering; other language catalogs load on
  demand, with English fallback if loading fails.

## Adding a language

1. Create `src/shared/locales/<code>/` (e.g. `src/shared/locales/nl/`) containing
   a JSON file for each file in `src/shared/locales/en/`, with the same keys.
   `fr/` shows a full translated example.
2. Register its metadata in `src/shared/locales/index.ts` (`languages`) and its
   on-demand loader in `src/shared/locales/catalogs.ts` — name the language with
   its endonym (English, Français, Nederlands, עברית), and set `dir` to `rtl` for
   Arabic, Hebrew, Persian and Urdu. Also update the canonical code list in
   `canonical.mjs`, the server and desktop loaders, and the test registry.

The language picker, fallback, formatting locale and document direction use the
shared registry. The focused i18n tests check catalog parity, placeholders,
plural cases and literal source-key usage; they do not certify linguistic
quality or every dynamically constructed key. Start from `en/` and translate in
place. Desktop menus and notifications use the `desktop` namespace of the same
folder.

## Translating

- Translate whole messages around their placeholders; never translate word for
  word or reorder fragments mechanically — the sentence belongs to the target
  language.
- Keep product and provider names unchanged (Nod, Discord, Slack, OpenAI…), and
  keep model identifiers (`{model}`, `{month}`…) exactly as they are.
- Accessibility labels, error messages and irreversible-action warnings matter
  as much as buttons: users need them to stay safe in their own language.
- Address the user the way software in your language does, consistently
  throughout.
