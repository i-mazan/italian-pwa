# Parole

Parole is a small app for learning Italian words. You keep your own word list with Russian translations, then train it in both directions: Russian → Italian and Italian → Russian.

It is a web app that can be installed on a phone (PWA), written in plain HTML, CSS and JavaScript with no build step. Your words and progress are saved in the browser on your device. The app requires signing in with a Supabase account (created in the Supabase dashboard); `config.js` holds the project URL and anon key.

## Features and how to use them

### Library
Your list of words.
- **Search** by Italian or Russian text.
- **Sort** A→Z or Z→A with the sort button.
- **Filter** with the chips: All, Nouns, Verbs, Adjectives, Adverbs, Other (the number is how many words are in each).
- **+ Add** opens a form for a new word: article, Italian, Russian, type, example sentence and, for verbs, the present-tense forms and the passato prossimo (helper verb + past participle).
- Each row shows the article, the word, its type, the translation and the example. Verbs have a ▸ arrow that shows the present-tense forms and the passato prossimo (e.g. *essere  andato*).
- 🔊 plays the Italian pronunciation. ✏️ edits the word, and the form has Save, Cancel and Delete.

### Practice
- **Flashcards:** see a word, think of the answer, flip the card and say whether you knew it.
- **Type the answer:** type the translation. Russian → Italian accepts the word with its definite or indefinite article (`il libro` or `un libro`), and a wrong article counts as wrong.
- **Verb conjugation:** type one form at a time, or fill the whole table (present simple).
- **Direction:** Russian → Italian, Italian → Russian, or mixed.
- **Spaced repetition:** words you miss come back sooner and words you know come back after 1, 2, 4, 8 and 16 days. When nothing is due you can still practise extra. In that case correct answers don't change the schedule, and wrong ones reset the word.

### Settings
- **Progress:** your streak, answers today, and how many words are New, Learning, Familiar or Mastered.
- **Import CSV / Export CSV:** add many words at once or back up your list.
- **Reset progress:** starts the training schedule over.

## CSV import
Settings → Import CSV. Save the file as UTF-8 so Russian letters and accents survive. The separator can be `;` or `,`.

**Columns** (matched by the header name, in any order; only `italian` and `russian` are required):

| Column | What goes in it |
|---|---|
| `defArticle`, `indefArticle` | Nouns only: `il`, `la`, `l'`… and `un`, `una`, `un'`… |
| `italian` | The word, without the article. Verbs as the infinitive (`andare`, `lavarsi`). |
| `russian` | Translations, separated with commas. |
| `pos` | `noun`, `verb`, `adj`, `adv`, `phrase` or `other`. |
| `example` | An example sentence. |
| `io`, `tu`, `lui`, `noi`, `voi`, `loro` | Verbs: the present-tense forms. |
| `aux` | Verbs: the passato prossimo helper verb, `avere`, `essere` or `both`. |
| `participle` | Verbs: the past participle (`andato`). |

```
defArticle;indefArticle;italian;russian;pos;example;io;tu;lui;noi;voi;loro;aux;participle
il;un;libro;книга;noun;Leggo un libro.;;;;;;;;
;;andare;идти;verb;;vado;vai;va;andiamo;andate;vanno;essere;andato
;;parlare;говорить;verb;;;;;;;;;
```

**Filled in for you:**
- A verb with no present forms gets the regular ones (`parlare` → parlo, parli…). Irregular verbs stay empty and are listed in the report so you can type them by hand.
- A verb with no participle gets a suggested one (`parlato`, and known irregular ones like `preso`, `fatto`). A missing `aux` is suggested too: `essere` for reflexive verbs and verbs like andare or partire, `both` for verbs like correre, and `avere` for the rest.
- Check suggested forms in the Library. The report says how many verbs got them.

**Words you already have:** a row counts as a word you already have when the Italian word and its definite article match and at least one Russian translation is shared. Such rows are skipped and the word is not changed. Translations it doesn't have yet are listed in the report so you can add them by hand. A row with no shared translation becomes a new word (`la pesca` — персик and `la pesca` — рыбалка).

The one exception: a verb you already have that has **no passato prossimo yet** takes the `aux` and `participle` from the file. Nothing else on the word changes, and its progress is kept. Only a participle written in the file is used, never a suggested one. To add the passato to your verbs, Export CSV, fill in `aux` and `participle`, and import the file again.

**Other rules:** rows without `italian` or `russian` are skipped. An unknown `pos` becomes `verb` if the row has verb forms or a participle, otherwise `other`. Articles are made lowercase.
