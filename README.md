# repo-tour

**Be walked through a repository instead of opening it cold.**

Point it at a codebase you have never seen. It reads the whole tree, works out which few
files actually carry it, and builds a guided tour — the system first, then the code, with the
reasoning written by reading the lines it points at.

```bash
git clone https://github.com/BMA-Corgea/repo-tour
cd repo-tour
```

You need git and Node 20.6 or later. `run` also needs Python 3.9 or later. The packages repo-tour uses are
installed the first time you run it. Type every command on this page in the `repo-tour` folder.

There are two ways in. **To tour a repository:**

```bash
./start.sh
```

This opens http://127.0.0.1:7788. Load a repository, press **Build the tour**, and read. Ctrl-C stops it.

**To tour what a Python command runs**, use `./repo-tour run`. There is
[an example to paste](#a-tour-of-what-ran) below.

---

## The problem it exists for

You can read code faster than you can be given time to read it. Handed an unfamiliar
repository — a new job, an acquisition, a dependency you now own, a pull request against
1,500 lines you did not write — the honest options are to spend a week, or to skim and hope.
Most review is the second one, and "LGTM" is what that sounds like.

The hard part is not reading a file. It is **not knowing which forty of four thousand files
to read, or in what order.** repo-tour answers that question first, and only then starts
explaining.

## How it works

Five stages. Four are deterministic and free; exactly one spends tokens, and it runs last —
by which point the field has been narrowed from thousands of files to a handful.

| Stage | What it does | Cost |
| --- | --- | --- |
| **1 · Inventory** | Walks the tree. Every nested `.git` is its own repository with its own history. Classifies each file from deterministic signals only — linguist markers, path patterns, generated headers, lockfile names. | free |
| **2 · Rank** | Churn, import in-degree, and — last — size. The order matters: on a real repo the five largest files are usually build exhaust, and the most important one is 96 lines. | free |
| **3 · Extract** | tree-sitter. Symbols, imports, call sites, public surface. A parser cannot invent a function that does not exist. | free |
| **4 · Interpret** | A model reads the actual lines and writes what they do and why. The only stage that spends anything. | tokens |
| **5 · Roll up** | files → directories → subsystems → repo, each tier written from the tier below. No step ever needs the whole repo in context. | free |

That ordering is the whole design. Everything cheap and exact runs first so the expensive
stage only ever reads what survived.

## What you get

- **The system before the code.** A diagram of the parts, which way imports flow between
  them, and one stop per part — then it descends into functions.
- **A tour in chapters.** The contents are visible before you start; begin at any chapter,
  skip one, jump back.
- **Notes with provenance.** Take a note at any stop and it records *which explanation
  prompted it*. Export as Markdown grouped by file. That is a review comment; "LGTM" is not.
- **Honest limits, on the page.** The import graph states its own coverage. The digest says
  which stages ran. A tour built before your last commit says so in the corner rather than
  disappearing.

## Cost

The paid stage sees only the tour itinerary — around six files out of however many you have —
and every explanation is cached by content hash. A first tour of a 365-file repository is a
handful of calls; a rebuild after editing one file re-does one file's worth of work.

Which model does that writing is a setting, not a hardcoded binary. Claude, Codex and a local
Ollama model ship as providers; adding another is one entry in `src/llm.ts`.

```bash
./repo-tour providers      # what can run here
./repo-tour doctor         # node, git, parsers, providers
```

## A tour of what ran

Write a small program, then tour a run of it:

```bash
mkdir -p ~/shop
cat > ~/shop/shop.py <<'EOF'
def price(item):
    return {"tea": 3, "cake": 5}[item]


def discount(cost):
    return cost - 2


def total(basket):
    cost = 0
    for item in basket:
        cost += price(item)
    if cost > 10:
        cost = discount(cost)
    return cost


print("Total:", total(["tea", "cake", "cake"]))
EOF
./repo-tour run ~/shop -- python3 ~/shop/shop.py
```

The folder after `run` is the code to tour. The command after `--` is what to run.

To tour a package, install it from its own folder first, so that Python runs the copy you are touring. This does
that for `requests`, in a Python environment of its own. `requests` itself needs Python 3.10 or later:

```bash
git clone https://github.com/psf/requests ~/code/requests
python3 -m venv ~/code/requests-env
~/code/requests-env/bin/python3 -m pip install -e ~/code/requests
cat > ~/code/get.py <<'EOF'
import requests

print(requests.get("https://example.com"))
EOF
./repo-tour run ~/code/requests --ask "Where does requests.get go before it touches the network?" -- ~/code/requests-env/bin/python3 ~/code/get.py
```

`run` runs your command, records which functions of the repository it called, and writes one page
that walks through them in the order they ran. Lines that ran are bright and the rest are dim.
Each stop says which line called it, how deep it is and how it ended. A stop can only be a call that
was recorded. At most 14 are shown, and the page says how many it left out.

**Recording slows your program down**, most of all when it makes many small calls. Since December 29, 2026 recording takes
1.3 to 1.7 times as long as it did before. That is the cost of a recorder that python-dotenv doesn't take for a debugger, so
`load_dotenv()` finds the same `.env` as when you run the program yourself.

By default nothing your program held in memory is kept: no argument, no return value, no error
message. Of the command, the page shows only the program and, when that is Python, its script or module
and the names of Python's own options. `--values` adds all of these. What looks like a secret by its
name or its shape is then hidden, but **this may miss some, so look the page over before you share
it**: in our check, 40 of 125 made-up secrets still showed. Either way the page shows your source as
it is, with anything typed into it.

With `--ask`, a model picks which recorded calls answer the question and writes the first sentence
at each stop. It sees names and code that ran, never recorded values. It can only pick from the
list, and a sentence that names something its stop does not show is thrown away. `--no-interpret`
skips the model and picks by a fixed rule; `--provider` and `--model` choose another one.

- Python programs only, 3.9 or later. The recorder uses the standard library and adds nothing to
  the repository.
- Values are shown for plain built-in types only, and cut short.
- Lambdas, and generator expressions handed to other code, are counted but are never a stop. Their total
  can differ a little between Python versions, and once a run is past the number of calls kept.
- When one function starts a generator expression and another function finishes it, the calls it makes there are
  shown with the right caller but can have the wrong line number: a line of the function that started it.
- A name your program makes while it runs, such as an exception class's or a compiled file's, counts as
  a name, so it can be on the page and is not hidden.
- It follows one process. It does not follow C code, the inside of other packages, or other
  programs the command starts.
- Python hides from a recorder what runs while the recorder itself is at work. So a signal handler
  or a `__del__` can go unseen, and the error text of a Ctrl-C can name the recorder's own file.
- On Python 3.9 to 3.11, a program that does more with `sys.gettrace()` than test it on the spot, with `if` or `is None`,
  still sees the recorder, as `bool(sys.gettrace())` does; the page names it. On 3.12 and later the recorder holds one of
  Python's six places for monitoring tools, so a program that insists on that same place gets an error.
- On Python 3.12 and later, if other code in the program pauses the recorder's monitoring and puts it back exactly as it
  was, what ran in between can be missing or shown as not run, without a note.
- In Python 3.9 and 3.10, threads that change one shared local variable can lose changes while any
  tool traces them, so a total they share may differ from a plain run.
- Recording takes a little of Python's stack, so runaway recursion hits the limit about one call sooner.
- Killing repo-tour itself with SIGKILL leaves its folder, `repo-tour-run-…`, in the system's temporary
  folder. Only you can read it. It holds the recording: names and source, and values with `--values`.
- When a run ends suddenly, or something else takes over tracing, counts read "at least".

## Also

- Everything runs on your machine. The server binds loopback only, because it serves the
  contents of your repositories.
- `./repo-tour tour <path> --view out.html` exports a single self-contained file that opens
  offline — the whole repo page, the tour, and the notes panel, with no network at all.
- `./repo-tour short <plan.json> --out DIR` turns a plan into one phone clip: 1080 x 1920, under a
  minute, voiced, with captions. Every line of code in it is read from git at the commit the
  plan names, and a plan whose lines, version or license differ from what is there is refused. A
  license is named only when its whole file is that license; otherwise the clip says which file it
  is in. It needs the motion kit's `narrate` and `clip.mjs`, named in `REPO_TOUR_NARRATE` and
  `REPO_TOUR_CLIP`. The motion kit is not in this repository, so a fresh clone cannot make a clip by itself.
- Four skins, and adding one is a single CSS file plus a row in `src/skins.ts`.
- Consumed as a package (`repo-tour/skins`, `repo-tour/digest`, …) by another front end: a
  git dependency builds `dist/` on install via `prepare`; a `file:` dependency needs `dist/`
  already built in this checkout first (`npm install` here does that automatically too).

## Licence

[GNU AGPL v3](LICENSE.txt) or later. If you run a modified version somewhere other people can
reach, they are entitled to its source — which is why the interface carries a **Source** link
rather than burying the offer in a file nobody opens.
