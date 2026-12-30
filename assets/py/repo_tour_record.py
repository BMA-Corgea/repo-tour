"""repo-tour's run recorder: what a Python program called, and which lines ran.

`repo-tour run <repo> -- <command>` puts a folder holding this file, named sitecustomize.py, on PYTHONPATH for the
command alone. Python imports it before the program starts. It takes itself off the path and out of the environment,
hands over to the machine's own sitecustomize if there is one, and starts watching. It needs the standard library of
Python 3.9 or later, and writes to its own folder only.

Python tells it what runs in one of two ways, and both feed the same writer:
  - sys.monitoring, on 3.12 and later. sys.gettrace() stays None, because there is no trace function, and a debugger or a
    tracer of the program's own works beside it;
  - a trace function (sys.settrace), before 3.12, or when all the places sys.monitoring has for tools are taken. Then
    sys.gettrace is a function of this file's. On 3.9 to 3.11 it says None to a program that uses the answer on the spot,
    to see whether a debugger is on. One that keeps the answer may put it back later, so it gets the truth.

What it writes, one JSON list per line, to run-<pid>.jsonl:
  ["h", version, python, pid]                            the start
  ["w"]                                                  it is sys.monitoring that watches, not a trace function
  ["s", file, path, source]                              a file of the repository, base64 of its bytes when it first ran;
                                                         again, with a new number, if it was reloaded and had changed
  ["f", func, file, name, first line, kind, code lines, docstring's first paragraph]  kind: d def, g generator, a async, l lambda or loose generator
                                                         expression, c class body, m module, M the main module
  ["c", call, func, parent, line, outside, thread, values]
      a call began. parent: the nearest recorded call above it, or null. line: where that parent stood (or the outside
      caller). outside: [module, function, line, file] when the direct caller is not the repository's own code.
  ["t", call, kind, what, line]
      a call, or something it called, opened a network connection, a process or a database (Python's audit events).
  ["p", call, lines, inner lines]                        the lines of a call that is still open, as far as they are known
  ["e", call, how, line, value, lines, inner lines, resumes, outs, in part]
      a call ended. how: r returned, x raised, o still open when the recording ended, u it ended at Python's recursion
      limit, where there was no room to look. outs: the functions outside the repository it called itself, as [line,
      module, function, is it the standard library]. in part: tracing was off for a while as it ran, so lines may be missing.
  ["a", module]                                          a module asked sys.gettrace(), kept the answer, and got the truth
  ["v", call]                                            it was no call: a generator thrown away before it was started
  ["l"]                                                  the limit on calls was reached: later ones are only counted
  ["n", func, count]                                     how often a function ran in all, when that limit was reached
  ["z", calls, notes, modules]                           the end; a recording without it was cut off

Rules it keeps, because the program must not notice it:
  - it never calls a method of the program's own objects: a value is shown only if its type is exactly a built-in one;
  - it keeps no reference to a frame or a value, so nothing lives longer than it would have;
  - the functions Python calls catch no exception they did not expect: one raised there by a signal handler is the program's;
  - every function it uses was bound before the program started, so a program that patches os or open cannot reach it;
  - the modules it loaded are its own copies: the program imports its own, which may be a json.py beside it;
  - before Python 3.13 a trace function that returns puts back the variables it was shown, so where closures share one it
    looks again as its very last act. Without that, two threads that share a counter would lose counts.
What a program can still notice: an audit hook of its own sees this file's opens, and its looks at a caller's code (one at
most for each call; it finds a frame without sys._getframe, which would tell the hook of every line). On 3.12 and later the
recorder holds one of the six places for tools, number 4 if it is free, and a program that insists on that one gets an
error. A tracer function of the program's own is not recorded, as Python runs it without telling anyone. Python 3.9 and 3.10 keep a deleted
argument until the next line, as they do under any trace function. Python runs a signal handler, or a __del__, that comes
while the recorder looks without telling it: such a call is not seen, and a handler that looks at its frame, or raises,
shows this file's functions on the stack. Before Python 3.11, threads that change one shared local variable can still lose
changes, as they do under a trace function that does nothing. If a signal handler raises while a trace function
runs, Python stops all tracing (the page says so), and 3.9 then names the last traced line in a traceback. With
sys.monitoring the recording goes on.
"""
import sys

__builtins__ = dict(vars(sys.modules["builtins"]))  # for the functions below: a program may patch its own


def _start():
    import os
    if sys.version_info < (3, 9):
        data = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
        with open(os.path.join(data, "old-%d.%d" % sys.version_info[:2]), "w"):
            pass
        return None
    import atexit
    import binascii
    import itertools
    import json
    import re
    import _operator
    import _thread
    import time

    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "config.json"), encoding="utf-8") as f:
        cfg = json.load(f)

    # The program sees the path and the environment it would have had.
    sys.path[:] = [p for p in sys.path if p != here]
    if cfg["pythonpath"] is None:
        os.environ.pop("PYTHONPATH", None)
    else:
        os.environ["PYTHONPATH"] = cfg["pythonpath"]

    ROOT = cfg["root"]  # real path, no slash at the end
    SKIP = frozenset(cfg["skip"])
    VALUES = bool(cfg["values"])
    MAX_CALLS = cfg["max_calls"]
    MAX_VALUED = 500  # calls of one function whose values are kept
    MAX_SOURCE = 2000000
    FLUSH = 2000
    EARLY = 500
    out_path = os.path.join(cfg["out"], "run-%d.jsonl" % os.getpid())
    if os.path.exists(out_path):
        return None

    _open, _write, _close, _getpid = os.open, os.write, os.close, os.getpid
    _APPEND = os.O_WRONLY | os.O_APPEND | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    _READ = os.O_RDONLY | getattr(os, "O_BINARY", 0)
    _read, _readlink = os.read, getattr(os, "readlink", None)
    _sep, _clock = os.sep, time.monotonic

    def own_path():
        """A copy of os.path whose functions use os as it is now: the program may patch its own."""
        mine, held = dict(vars(os.path)), type(sys)("os")
        vars(held).update(vars(os))
        for name, f in list(mine.items()):
            if type(f) is type(own_path) and f.__globals__ is vars(os.path):
                mine[name] = type(f)(f.__code__, mine, f.__name__, f.__defaults__, f.__closure__)
                mine[name].__kwdefaults__ = f.__kwdefaults__
        mine["os"] = held
        return mine

    def _realpath(path):
        """Where a file really lies. The library's own takes every OSError for a missing file, a time limit's too."""
        if _sep != "/":
            return windows_path(path)
        rest, done, links = path.split("/")[::-1], "", 0
        while rest:
            part = rest.pop()
            if part == "..":
                done = done.rpartition("/")[0]
            elif part and part != ".":
                try:
                    to = _readlink(done + "/" + part) if links < 40 else ""
                except (OSError, ValueError) as e:  # not a link, or not there
                    if not mine(e):
                        raise
                    to = ""
                if to:
                    links += 1
                    done = "" if to[:1] == "/" else done
                    rest.extend(to.split("/")[::-1])
                else:
                    done += "/" + part
        return done or "/"
    windows_path = own_path()["realpath"] if _sep != "/" else None

    def given(frame):
        """What a function was called with."""
        code, held = frame.f_code, frame.f_locals
        n = code.co_argcount + code.co_kwonlyargcount
        values = [_get(held, k) for k in code.co_varnames[:n]] if type(held) is dict else [held[k] for k in code.co_varnames[:n] if k in held]
        if code.co_flags & 4 and code.co_varnames[n] in held:
            values.extend(held[code.co_varnames[n]])
        return values

    def mine(e):
        """Whether an error is the recorder's to swallow: its own, or a refusal by the program's audit hook of what the
        recorder did. A signal handler's is the program's to meet, and a time limit's TimeoutError is an OSError too.

        The recorder's own come straight from a function written in C, so nothing stands below the frame that caught it.
        A hook is called with the event's name, a signal handler with the frame it broke into."""
        below = e.__traceback__ and e.__traceback__.tb_next
        if below is None:
            return True
        hook = any([type(v) is str and v in ("open", SWAPS) for v in given(below.tb_frame)])
        while hook and below is not None:
            hook = not any([type(v) is FRAME for v in given(below.tb_frame)])
            below = below.tb_next
        return hook
    FRAME = type(sys._getframe())
    _dumps = json.JSONEncoder(ensure_ascii=True, separators=(",", ":"), check_circular=False).encode
    _b64 = binascii.b2a_base64
    _settrace, _gettrace = sys.settrace, sys.gettrace
    _modules, _getframe = sys.modules, sys._getframe
    _get = dict.get  # a namespace may be a dict of the program's own making
    TOUCHES = {"socket.connect": "network", "subprocess.Popen": "process", "sqlite3.connect": "database"}
    LAST_WORDS = frozenset(("os.exec", "os.kill"))  # the process may be about to end without a word
    SWAPS = "sys.monitoring.register_callback"
    WATCHED = LAST_WORDS | frozenset(TOUCHES) | {"sys.settrace", "_thread.start_new_thread", SWAPS}
    cwd = os.getcwd()

    from opcode import opmap
    RETURNS = frozenset(opmap[n] for n in ("RETURN_VALUE", "RETURN_CONST") if n in opmap)
    YIELDS = frozenset(opmap[n] for n in ("YIELD_VALUE", "YIELD_FROM", "SEND", "RETURN_GENERATOR") if n in opmap)
    MADE = opmap.get("RETURN_GENERATOR")  # 3.11 and later: where a generator stands until it is started
    # Before 3.11 a frame that waits in `yield from` or `await` stands one instruction before it.
    # 3.13 has already moved on to the RESUME after a yield when it reports that the frame was left
    RESUMES = opmap["RESUME"] if sys.version_info[:2] == (3, 13) else -2
    WAITS = opmap.get("YIELD_FROM", -1) if sys.version_info < (3, 11) else -1
    # A StopIteration met by one of these is how a loop or an await hears that the other side is done.
    ENDS = frozenset(opmap[n] for n in ("FOR_ITER", "YIELD_FROM", "SEND") if n in opmap)
    # Which Pythons write a frame's variables back after a trace function: always, or once it has read them
    ALWAYS_BACK, READ_BACK = sys.version_info < (3, 11), (3, 11) <= sys.version_info < (3, 13)
    look = _operator.attrgetter("f_locals")
    MON = getattr(sys, "monitoring", None)
    if MON is not None:
        _use, _free, _tool, _register = MON.use_tool_id, MON.free_tool_id, MON.get_tool, MON.register_callback
        _events, _set_events, _local, _set_local = MON.get_events, MON.set_events, MON.get_local_events, MON.set_local_events
        EV = MON.events
        EVERYWHERE = EV.PY_START | EV.PY_RESUME | EV.PY_THROW | EV.PY_UNWIND
        IN_OURS = EV.LINE | EV.PY_RETURN
    SLOTS = (4, 5, 3, 2, 1, 0)  # by custom 0 is a debugger's, 1 coverage's, 2 a profiler's, 5 an optimizer's; hypothesis takes 3
    TOOL = "repo-tour"
    slot = hooks = None  # with sys.monitoring: our place, and id(frame) -> (its call, whether it is a comprehension of that call)
    GENERATOR, ASYNC = 0x20, 0x80 | 0x200
    WAITS_BYTE = bytes((WAITS,)) if WAITS >= 0 else b""
    COMPREHENSIONS = frozenset(("<listcomp>", "<setcomp>", "<dictcomp>", "<genexpr>"))

    # ---- values ------------------------------------------------------------------------------------------------
    # The same rules as src/scrub.ts. Whatever follows a secret's name is hidden to the end of its line.
    # Every repeat is bounded, so that a long value cannot make a pattern slow.
    WORDS = (r"(?:passw|passphrase|passcode|pass(?![a-z])|pwd|(?<![a-z])(?:pw|pin|otp|jwt|creds?)(?![a-z])"
             r"|secret|token(?!i[sz])|auth(?!or(?!i[sz]))|cookie|session|credential|bearer"
             r"|signature|hmac|card[ _\-]?number|connection[ _\-]?string|webhook|(?:verification|backup)[ _\-]?codes?|mnemonic"
             r"|(?<![a-z])(?:cvv|ssn|psk|dsn|sig|pat|seed)(?![a-z])"
             r"|(?<!mon)(?<!don)(?<!tur)(?<!sort[ _\-])(?<!foreign[ _\-])key(?!board|word))")
    SECRET = re.compile(WORDS, re.I)
    WHOSE = r"(?:\s{1,4}(?:for|of)\s{1,4}[\w.@\-]{1,60}|\s{0,4}\([^()\r\n]{0,60}\))?"  # password for bob, password (bob)
    BETWEEN = r"(?:(?:,|\r?\n)[^\r\n,]{0,120}){0,6}?"  # other fields of the same record
    NAME = re.compile(r"[\w.\-]{1,80}" + WHOSE + r":?\Z")
    LOGIN_FLAG = re.compile(r"(?:-u|--(?:[\w\-]+-)?user(?:name)?)\Z", re.I)
    URL_LOGIN = re.compile(r"(\b[a-z][a-z0-9+.\-]{0,30}://)[^\r\n]*@", re.I)
    URL_CUT = re.compile(r"(\b[a-z][a-z0-9+.\-]{0,30}://)[^\r\n/]*$", re.I)
    BARE_LOGIN = re.compile(r"((?<![^\s\"'(\[{,=])(?!mailto:)[^\s:\"'<>=]{1,64}:)(?!//)[^\s\"'<>]{1,200}@(?=\w)(?!sha\d{1,3}:)", re.I)  # me:pw@host
    NAMED = re.compile(r"(" + WORDS + r"(?![\w.\-]{0,60}\.py\b)[\w.\-]{0,60}[\\\"']{0,8}" + WHOSE + r"\s{0,8}(?:[=:](?!:)"
                       r"|" + BETWEEN + r"(?:,|\r?\n)\s{0,40}[\\\"']{0,8}(?:value|val|default|content|data)[\\\"']{0,8}\s{0,8}:)\s{0,8})[^\r\n]+", re.I)
    FLAG = re.compile(r"((?<![\w\-])--?[\w\-]{0,60}?" + WORDS + r"[\w\-]{0,60}[\"',]{0,4}\s{1,8})(?!--|-\w(?:\s|$))[^\r\n]+", re.I)
    TAGGED = re.compile(r"(<[^<>\s/]{0,60}?" + WORDS + r"[^<>]{0,100}>)(?:<!\[CDATA\[)?[^<\r\n]+", re.I)  # <password>...
    BEFORE = re.compile(r"((?<!\w)(?:value|val|default|content|data)[\\\"']{0,8}\s{0,8}:\s{0,8})[^\r\n]{1,200}?"
                        r"(?=" + BETWEEN + r"(?:,|\r?\n)\s{0,40}[\\\"']{0,8}(?:name|key)[\\\"']{0,8}\s{0,8}:[\\\"'\s]{0,8}[\w.\-]{0,60}?" + WORDS + ")", re.I)
    HOLDS = re.compile(r"(?:value|val|default|content|data)\Z", re.I)
    LOGIN = re.compile(r"((?<![\w\-])(?:-u|--(?:[\w\-]{1,60}-)?user(?:name)?)[\s=]{0,8}[\"']?[^\s:=\"']{1,200}:)[^\s]+", re.I)
    TOLD = re.compile(r"(" + WORDS + r"\w{0,40}" + WHOSE + r"\s{1,8}(?:(?:is|was)\s{1,8})?[\"']?)(?:(?=\S{0,200}\d)\S{4,}"
                      r"|\S{1,200}(?=\s{1,8}(?:is|was)\s{1,8}(?:refused|rejected|wrong|invalid|incorrect|denied|not)\b))", re.I)  # "bad password abc123"
    SCHEME = re.compile(r"\b(bearer|basic|digest|negotiate)\s+[\w.~+/=\-]{6,}", re.I)
    SHAPED = re.compile(
        r"\b(?:sk|pk|rk)[-_][\w\-]{12,}|\bgh[pousr]_\w{16,}|\bgithub_pat_\w{16,}|\bxox[a-z]-[\w\-]{8,}|\bAKIA[0-9A-Z]{12,}"
        r"|\beyJ[\w\-]{8,}\.[\w\-]+(?:\.[\w\-]*)?|\bAIza[\w\-]{20,}"
        r"|\bglpat-[\w\-]{10,}|\bnpm_\w{16,}|\bhf_\w{16,}|\bpypi-[\w\-]{16,}|\bwhsec_[\w+/=]{10,}|\bSG\.[\w\-]{8,}(?:\.[\w\-]+)?|\bshp[a-z]{2}_\w{10,}"
        r"|\bya29\.[\w\-]{8,}|\bGOCSPX-[\w\-]{8,}|\bASIA[0-9A-Z]{12,}|(?<=hooks\.slack\.com/)[^\s\"'<>]+|(?<=/api/webhooks/)[^\s\"'<>]+|-----BEGIN[^-]*PRIVATE KEY-----[\s\S]*", 0)
    HIDDEN = "\u2039hidden\u203a"
    WINDOW = 1024
    _tname = type.__dict__["__name__"].__get__
    _args = BaseException.__dict__["args"].__get__
    _islice = itertools.islice

    def scrub(s):
        """The start of a string with nothing in it that looks like a secret. Hidden first, shortened after."""
        cut = len(s) > WINDOW
        s = s[:WINDOW]
        if "://" in s:
            s = URL_LOGIN.sub(hide_login, s)
            if cut:
                s = URL_CUT.sub(hide, s)
        if "@" in s:
            s = BARE_LOGIN.sub(hide_bare, s)
        if SECRET.search(s) is not None:
            s = TOLD.sub(hide, FLAG.sub(hide, NAMED.sub(hide, BEFORE.sub(hide, TAGGED.sub(hide, s)))))
        s = SHAPED.sub(HIDDEN, SCHEME.sub(hide_scheme, LOGIN.sub(hide, s)))
        return s[:-64] if cut else s  # a secret cut short at the window's edge has lost its shape

    # Functions, not templates: for a template with a backslash, `sub` imports whatever `re` the program has.
    def hide(m):
        return m.group(1) + HIDDEN

    def hide_login(m):
        return m.group(1) + HIDDEN + "@"

    def hide_bare(m):
        return m.group(0) if HIDDEN in m.group(0) else m.group(1) + HIDDEN + "@"

    def hide_scheme(m):
        return m.group(1) + " " + HIDDEN

    def quoted(s, limit):
        n = len(s)
        t = scrub(s)
        if len(t) > limit:
            return repr(t[:limit]) + "\u2026"
        return repr(t) + ("\u2026" if n > WINDOW else "")

    def show(v, depth, limit):
        t = type(v)
        if v is None or t is bool or t is float or t is complex:
            return repr(v)
        if t is int:
            return repr(v) if v.bit_length() <= 128 else "<int of %d bits>" % v.bit_length()
        if t is str:
            return quoted(v, limit)
        if t is bytes:
            return "b" + quoted(v[:WINDOW + 1].decode("latin-1"), limit)
        if t is tuple or t is list or t is set or t is frozenset or t is dict:
            n = len(v)
            if t is dict:
                a, b = "{", "}"
            elif t is tuple:
                a, b = "(", ",)" if n == 1 else ")"
            elif t is list:
                a, b = "[", "]"
            else:
                a, b = ("{", "}") if t is set else ("frozenset({", "})")
                if not n:
                    return "set()" if t is set else "frozenset()"
            if not n:
                return a + b
            if depth >= 2:
                return "<%s of %d>" % (_tname(t), n)
            try:
                items = list(_islice(v.items() if t is dict else v, 4))
            except RuntimeError:  # another thread changed it meanwhile
                return "<%s>" % _tname(t)
            if t is dict:
                # {"name": "DB_PASSWORD", "value": "..."}: one item says what the other is
                record = any([type(w) is str and hides_next(w, None) for k, w in items])
                parts = [show(k, depth + 1, 40) + ": " + (
                    HIDDEN if secret_key(k) or (record and type(k) is str and HOLDS.match(k) is not None) else show(w, depth + 1, 40))
                    for k, w in items]
            elif t is tuple or t is list:  # ("Authorization", "..."), ["--password", "..."], ["-u", "me:..."]
                parts, before = [], None
                for w in items:
                    parts.append(HIDDEN if before is not None and hides_next(before, w) else show(w, depth + 1, 40))
                    before = w
            else:
                parts = [show(w, depth + 1, 40) for w in items]
            return a + ", ".join(parts) + (", \u2026 %d more" % (n - 4) if n > 4 else "") + b
        name = _tname(t)
        if t is type:
            return "<class %s>" % _tname(v)
        return "<%s>" % name

    def secret_key(k):
        if type(k) is bytes:
            k = k[:200].decode("latin-1")
        return type(k) is str and SECRET.search(k[:200]) is not None

    def hides_next(name, v):
        """Whether an item of a list names the next one, and the name is a secret's."""
        if type(name) is bytes:
            name = name[:200].decode("latin-1")
        if type(name) is not str or NAME.match(name) is None:
            return False
        return SECRET.search(name) is not None or (LOGIN_FLAG.match(name) is not None and type(v) is str and ":" in v)

    def named(name, v):
        """A value under its name: hidden by the name, except the plain fact that it was None or a flag."""
        if v is None or v is True or v is False:
            return repr(v)
        return HIDDEN if SECRET.search(name) is not None else show(v, 0, 72)

    def raised(arg):
        """An exception's type, and its message when that is a plain string. Its own __str__ is never called."""
        tp, exc = arg[0], arg[1]
        name = _tname(tp) if isinstance(tp, type) else "exception"
        if VALUES and isinstance(exc, BaseException):
            a = _args(exc)
            if type(a) is tuple and a and type(a[0]) is str and a[0]:
                return [name, quoted(a[0], 100)]
        return [name, None]

    # ---- the recording -----------------------------------------------------------------------------------------
    buf = []
    lock = _thread.allocate_lock()
    pid = _getpid()
    call_ids, func_ids, file_ids = itertools.count(), itertools.count(), itertools.count()
    STDLIB = _realpath(os.path.dirname(os.__file__)) + _sep
    MAX_OUTS = 40
    files = {}    # co_filename -> file number, or None when it is not the repository's
    loaded = {}   # co_filename -> the hash of its source when its module last ran
    standard = {}  # co_filename of a file outside the repository -> is it the standard library's
    funcs = {}    # id(code) -> Func; a Func keeps its code, so the id is never used again

    class Here(_thread._local):
        looks = iter(())  # until `anew` puts the thread's own finder there
        sets = False      # the recorder itself is setting its callbacks
    here_is = Here()  # each thread's number, in the order seen; its ident would be used again
    threads = []
    held = [b""]  # bytes that are still to be written
    open_calls = {}
    notes = []
    changes = set()  # the threads that have set a callback of sys.monitoring since `swapped` last looked
    state = {"on": True, "lost": False, "calls": 0, "over": 0, "deep": 0, "forks": 0, "gap": False, "loose": False, "dropped": False, "first": True, "rows": 0, "due": 0.0, "full": FLUSH}

    def flush(wait=False):
        # the file is opened by name each time: a program that closes every descriptor cannot make this write elsewhere
        if not (lock.acquire(True, 5) if wait else lock.acquire(False)):
            return
        try:
            began = _clock()
            n = len(buf)
            rows = buf[:n]
            for call in list(open_calls.values()):  # their lines so far: a program that ends without a word leaves these
                known = len(call.lines) + len(call.inner)
                if known != call.told:
                    call.told = known
                    rows.append(["p", call.id, sorted(call.lines), sorted(call.inner)])
            data = held[0] + "".join([_dumps(x) + "\n" for x in rows]).encode("ascii")
            held[0] = data  # kept until it is written: at the edge of the stack, or with no descriptor left, any step can fail
            del buf[:n]
            state["rows"] += len(rows)
            fd = _open(out_path, _APPEND, 0o600)
            try:
                while data:
                    data = data[_write(fd, data):]
                    held[0] = data
            finally:
                _close(fd)
            state["full"] = FLUSH
            now = _clock()
            state["due"] = now + min(0.25, 20 * (now - began))
        except Exception as e:  # no room, no descriptor, no space, or not allowed: later, perhaps
            if type(e) is not RecursionError and not (mine(e) and (isinstance(e, OSError) or e.__traceback__.tb_next)):
                raise
            state["full"] = len(buf) + FLUSH
            state["due"] = _clock() + 0.25
        finally:
            lock.release()

    def pace():
        """Write often enough that a program that ends without a word (os._exit, a signal) leaves its calls behind.

        A short run writes every row at once; a long one spends about a twentieth of its time on it."""
        if len(buf) >= state["full"] or (state["full"] == FLUSH and state["rows"] < EARLY) or _clock() >= state["due"]:
            flush()

    def file_of(name):
        """The number of a code object's file, or None when it is not the repository's own source."""
        found = None
        if name[:1] != "<":
            path = path_of(name)
            if path.startswith(ROOT + _sep):
                rel = path[len(ROOT) + 1:]
                if SKIP.isdisjoint(rel.split(_sep)):
                    found = next(file_ids)
                    buf.append(["s", found, rel.replace(_sep, "/"), source_of(path)])
        files[name] = found
        return found

    def path_of(name):
        return _realpath(name if name[:1] == _sep or name[1:2] == ":" else _sep.join((cwd, name)))

    def loaded_again(name, file):
        """A module's own code runs: once for most, and again when the program rewrites and reloads it."""
        path = path_of(name)
        source = source_of(path)
        if name in loaded and loaded[name] != hash(source):
            file = files[name] = next(file_ids)
            buf.append(["s", file, path[len(ROOT) + 1:].replace(_sep, "/"), source])
        loaded[name] = hash(source)
        return file

    def source_of(path):
        try:
            fd = _open(path, _READ)
        except Exception as e:
            if type(e) is RecursionError or not mine(e):
                raise
            return None
        try:
            parts, size = [], 0
            while size <= MAX_SOURCE:
                b = _read(fd, 1 << 20)
                if not b:
                    return _b64(b"".join(parts), newline=False).decode("ascii")
                parts.append(b)
                size += len(b)
            return None
        except OSError as e:
            if not mine(e):
                raise
            return None
        finally:
            _close(fd)

    def lines_of(code, own):
        """The lines that hold code: the ones that could have run."""
        out = set()
        if hasattr(code, "co_lines"):
            out.update(x[2] for x in code.co_lines() if x[2])
        else:
            line, table = code.co_firstlineno, code.co_lnotab
            for i in range(0, len(table), 2):
                if table[i]:
                    out.add(line)
                step = table[i + 1]
                line += step - 256 if step >= 128 else step
            out.add(line)
        for c in code.co_consts:
            if type(c) is type(code) and c.co_name in COMPREHENSIONS:
                out |= lines_of(c, False)
        if own:
            out.discard(code.co_firstlineno)
        return out

    def loops_in(code):
        """The comprehensions and generator expressions written in a function's code, those inside another one too."""
        out = []
        for c in code.co_consts:
            if type(c) is type(code) and c.co_name in COMPREHENSIONS:
                out.append(c)
                out.extend(loops_in(c))
        return tuple(out)

    class Func(object):
        __slots__ = ("id", "code", "names", "count", "gen", "bytes", "inner", "cells", "loops", "open", "watched")

        def __init__(self, code, file, module):
            self.id = next(func_ids)
            self.code = code
            self.count = 0
            self.open = 0         # calls of it that are not over
            self.watched = False  # sys.monitoring reports its lines
            flags = code.co_flags
            self.gen = bool(flags & (GENERATOR | ASYNC))
            self.bytes = code.co_code
            self.cells = ALWAYS_BACK and bool(code.co_freevars or code.co_cellvars)
            name = code.co_name
            n = code.co_argcount + code.co_kwonlyargcount + bool(flags & 4) + bool(flags & 8)
            self.names = code.co_varnames[:n]
            if name == "<module>":
                kind = "M" if type(module) is str and module == "__main__" else "m"
            elif not flags & 1:
                kind = "c"
            elif name[:1] == "<":
                kind = "l"
            else:
                kind = "a" if flags & ASYNC else "g" if flags & GENERATOR else "d"
            self.inner = name in COMPREHENSIONS
            self.loops = loops_in(code)
            if kind in "mMc":
                self.names = ()
            doc = None
            if kind in "dga" and code.co_consts and (sys.version_info < (3, 14) or flags & 0x4000000):
                doc = code.co_consts[0]
                doc = scrub(doc.strip().split("\n\n", 1)[0])[:600] if type(doc) is str else None
            buf.append(["f", self.id, file, name, code.co_firstlineno, kind,
                        sorted(lines_of(code, True)) if kind in "dga" else [], doc])

    class Call(object):
        """One call of one function: its trace function is its frame's f_trace, so a resumed generator finds it again."""
        __slots__ = ("id", "func", "lines", "inner", "exc", "at", "seen", "resumes", "outs", "have", "cut", "told", "part", "shut")

        def __init__(self, func):
            self.id = next(call_ids)
            self.func = func
            self.lines = set()
            self.inner = set()
            self.exc = None    # the exception on its way out, until another line runs
            self.at = -1       # the instruction it was met at
            self.seen = None   # the only exception this call has met, or False once it has met two
            self.shut = None   # the GeneratorExit of its closing, when that is the last it met
            self.resumes = 0
            self.outs = None
            self.told = 0      # how many of its lines are written down
            self.part = False  # tracing was off for a while as it ran
            self.cut = False   # it ended with no room to look at how
            self.have = None   # 3.11 and 3.12: the variables as they were shown, emptied at the next event

        def trace(self, frame, event, arg):
            if self.have is not None:
                self.have.clear()  # or it would keep the arguments alive for as long as the call runs
                self.have = None
            again = self.trace
            try:
                self.note(frame, event, arg)
            except RecursionError:
                state["deep"] += 1
                self.cut = event in LEAVING  # not `==`, which needs room; and written at the end, as an append does too
            if self.func.cells:
                None in map(look, (frame,))  # see on_call
            return again

        def note(self, frame, event, arg):
            if event == "line":
                self.exc = None
                if frame.f_lineno not in self.lines:
                    self.lines.add(frame.f_lineno)
                    try:
                        pace()
                    except RecursionError:
                        pass
            elif event == "return":
                code, at = self.func.bytes, frame.f_lasti
                op = code[at] if at >= 0 else -1
                if op == RESUMES and at >= 2:
                    op = code[at - 2]
                stays = self.func.gen and (self.exc is None or self.at != at)  # nothing was raised where it stands
                if stays and code[at + 2:at + 3] == WAITS_BYTE != b"":
                    pass
                elif op in RETURNS:
                    self.end("r", frame.f_lineno, self.value(arg))
                elif stays and op in YIELDS:
                    pass  # it yielded, or waits: it is not over
                else:
                    # `finally` and `with` let an exception on without an event: it is named when it can only be the one
                    self.end("x", frame.f_lineno, self.exc or self.seen or self.shut or None)
            elif event == "exception":
                at = frame.f_lasti
                if at < 0 and self.func.gen:
                    self.never()
                    return
                self.lines.add(frame.f_lineno)
                if arg[0] is StopIteration and at >= 0 and self.func.bytes[at] in ENDS:
                    return
                self.at = at
                self.exc = raised(arg)
                self.shut = self.exc if arg[0] is GeneratorExit else None
                self.seen = self.exc if self.seen is None or self.seen == self.exc else False

        def never(self):
            """Before 3.11 a generator that is made and never started is seen once, as it is thrown away: not a call."""
            if self.id in open_calls:
                del open_calls[self.id]
                buf.append(["v", self.id])
                self.func.count -= 1
                if not state["over"]:
                    state["calls"] -= 1

        def value(self, arg):
            if not VALUES or self.func.count > MAX_VALUED:
                return None
            return named(self.func.code.co_name, arg)

        def end(self, how, line, value):
            row = ["e", self.id, how, line, value, sorted(self.lines), sorted(self.inner - self.lines), self.resumes,
                   sorted(self.outs) if self.outs else [], self.part]
            if self.id not in open_calls:
                return
            del open_calls[self.id]
            self.func.open -= 1
            buf.append(row)
            try:
                pace()
            except RecursionError:
                pass  # later, with more room

    TRACE = type(Call.__init__.__get__(object.__new__(Call)))  # the type of a bound method

    NOBODY = (None, False)

    def owner(frame):
        """The recorded call a frame belongs to, or None."""
        if hooks is not None:
            held = hooks.get(id(frame))
            return None if held is None or held[1] else held[0]
        t = frame.f_trace
        if type(t) is TRACE and type(t.__self__) is Call:
            return t.__self__
        return None

    def inner_trace(call):
        """A comprehension's or generator expression's lines belong to the call whose own code holds it."""
        def trace(frame, event, arg):
            if event == "line":
                call.inner.add(frame.f_lineno)
            if ALWAYS_BACK:
                None in map(look, (frame,))
            return trace
        return trace

    def passed(frame, event, arg):
        """For a generator that began after the limit: it is counted once, not each time it goes on."""
        if event == "exception" and frame.f_lasti < 0 and state["over"]:  # see Call.never
            state["over"] -= 1
            funcs[id(frame.f_code)].count -= 1
        return passed

    def when_threading_is_loaded(frame, event, arg):
        """The threads the program starts are followed through its own copy of threading."""
        if event == "return" and _get(frame.f_globals, "_trace_hook", TOUCHES) is not TOUCHES:
            frame.f_globals["_trace_hook"] = on_call
        return when_threading_is_loaded

    LEAVING = frozenset(("return",))
    INNER = type(inner_trace)
    INNER_CODE = inner_trace(None).__code__

    def is_inner(frame):
        if hooks is not None:
            held = hooks.get(id(frame))
            return held is not None and held[1]
        t = frame.f_trace
        return type(t) is INNER and t.__code__ is INNER_CODE

    def went_out(frame, code):
        """Someone else's code begins or goes on: if the repository's own called it, that call has gone out."""
        back = frame.f_back
        call = None if back is None else owner(back)
        if call is not None and (call.outs is None or len(call.outs) < MAX_OUTS):
            left(call, back.f_lineno, frame, code)

    def in_stdlib(path):
        return path.startswith(STDLIB) and "site-packages" not in path and "dist-packages" not in path

    def left(call, line, frame, code):
        """A call went straight from the repository's code into someone else's."""
        module, name = _get(frame.f_globals, "__name__"), code.co_filename
        if type(module) is not str or name[:1] == "<" or code.co_name[:1] == "<" or code.co_name == "__del__":
            return
        if name not in standard:
            standard[name] = in_stdlib(path_of(name))
        if call.outs is None:
            call.outs = set()
        call.outs.add((line, module, code.co_name, standard[name]))

    def in_part():
        for call in list(open_calls.values()):
            call.part = True

    def on_audit(event, args):
        if event not in WATCHED or not state["on"]:
            return
        try:
            if event == "sys.settrace":
                if hooks is None and _getpid() == pid and _gettrace() is on_call:
                    state["gap"] = True
                    in_part()
                return
        except RecursionError:  # 3.9 itself: a trace function that has no room to start is taken off
            state["dropped"] = True
            return
        if _getpid() != pid:
            return
        if event == "_thread.start_new_thread":  # 3.12 and later say so; threading's own threads are followed
            f = args[0]
            f = f.__func__ if type(f) is TRACE else None
            if hooks is None and (type(f) is not type(on_audit) or f.__code__.co_name != "_bootstrap"):
                state["loose"] = True
            return
        if event in LAST_WORDS:
            flush()
            return
        try:
            if event == SWAPS:  # it is about to be set: `gone` looks once it is, or here before the next one
                if hooks is not None and not here_is.sets:
                    own = _thread.get_ident()
                    if changes:  # this thread's or another's: this one may be about to put back what that one took
                        gone(None)
                    changes.add(own)
                return
            frame = _getframe(1)
            while frame is not None:
                call = owner(frame)
                if call is not None:
                    buf.append(["t", call.id, TOUCHES[event], touched(event, args) if VALUES else None, frame.f_lineno])
                    return
                frame = frame.f_back
        except RecursionError:
            state["deep"] += 1

    def touched(event, args):
        """Where it connected, which program it started, which database it opened: plain types only."""
        what = args[1] if event == "socket.connect" else args[0]
        if event == "socket.connect" and type(what) is tuple and len(what) >= 2 and type(what[0]) is str and type(what[1]) is int:
            return quoted("%s:%d" % what[:2], 72)[1:-1]
        if event == "subprocess.Popen" and type(what) is str:
            return quoted(what.rsplit(_sep, 1)[-1], 72)[1:-1]
        return quoted(what, 72)[1:-1] if type(what) is str else None

    def begin(frame):
        """The trace function of a call that goes on, None when it is not recorded, or NEW for `on_call` to open."""
        code = frame.f_code
        name = code.co_filename
        file = files[name] if name in files else file_of(name)
        if not state["on"]:
            return None
        if file is None:
            if name == OURS:  # `gettrace`, below
                return None
            went_out(frame, code)
            if code.co_name == "<module>" and _get(frame.f_globals, "__name__") == "threading":
                frame.f_trace_lines = False
                return when_threading_is_loaded
            return None
        again = frame.f_trace
        if again is not None:
            if again is passed or is_inner(frame):
                return again
            call = owner(frame)
            if call is not None:
                if call.id in open_calls:
                    call.resumes += 1
                    call.exc = None
                return again
        if unstarted(frame, code):
            return None
        return NEW
    NEW = object()

    def unstarted(frame, code):
        """A generator made and never started: closing it, or an error thrown into it, ends it before its first line."""
        at = frame.f_lasti
        return bool(code.co_flags & (GENERATOR | ASYNC)) and at >= 0 and MADE is not None and MADE in code.co_code[max(0, at - 2):at + 1:2]

    def opened(frame, code, file):
        """The call that begins in a frame, and False; or the call whose comprehension it is, and True. No call past the limit."""
        func = funcs.get(id(code))
        if func is None:
            if code.co_name == "<module>":
                file = loaded_again(code.co_filename, file)
            func = funcs[id(code)] = Func(code, file, _get(frame.f_globals, "__name__"))
        # the nearest call of the repository's own above this one, and the line it stood at
        above = frame.f_back
        parent = direct = below = None
        while above is not None:
            # `owner` and `is_inner`, spelled out: a function more would need more room at the edge of the program's stack
            if hooks is None:
                t = above.f_trace
                held = t.__self__ if type(t) is TRACE and type(t.__self__) is Call else None
                inside = type(t) is INNER and t.__code__ is INNER_CODE
            else:
                held, inside = hooks.get(id(above), NOBODY)
            if held is not None and not inside:
                parent = held
                break
            if inside:
                if below is None:  # a comprehension of the parent's: the line inside the innermost is the calling line
                    below = above.f_lineno
            else:
                below = None
                if direct is None:
                    direct = above
            above = above.f_back
        if func.inner and parent is not None and code in parent.func.loops:
            return parent, True
        if state["calls"] >= MAX_CALLS:
            if not state["over"]:
                buf.append(["l"])
            state["over"] += 1
            func.count += 1
            return None, False
        state["calls"] += 1
        func.count += 1
        outside = None
        if direct is not None:
            module = _get(direct.f_globals, "__name__")
            outside = [module if type(module) is str else "?", direct.f_code.co_name, direct.f_lineno,
                       direct.f_code.co_filename]
        try:
            thread = here_is.number
        except AttributeError:
            thread = here_is.number = len(threads)
            threads.append(None)
        values = have = None
        if VALUES and func.names and func.count <= MAX_VALUED:
            have = frame.f_locals
            values, before = [], None
            for n in func.names:  # setenv("API_KEY", "..."): one argument names the next
                if n in have:
                    v = have[n]
                    values.append([n, HIDDEN if before is not None and v is not None and hides_next(before, v) else named(n, v)])
                    before = v
        call = Call(func)
        if READ_BACK and hooks is None:
            call.have = have
        elif READ_BACK and have is not None:
            have.clear()  # 3.12: the frame keeps this dict, and with it the arguments. Nothing is put back from it
        line = None if above is None else below or above.f_lineno
        buf.append(["c", call.id, func.id, None if parent is None else parent.id, line, outside, thread, values])
        open_calls[call.id] = call
        func.open += 1
        if hooks is not None:
            hooks[id(frame)] = call, False  # before `pace`, where a signal handler may raise: how the call ends is still seen
        try:
            pace()
        except RecursionError:
            pass
        return call, False

    def on_call(frame, event, arg):
        try:
            again = begin(frame)
            if again is NEW:
                again = None
                code = frame.f_code
                call, inner = opened(frame, code, files[code.co_filename])
                if call is not None:
                    again = inner_trace(call) if inner else call.trace
                elif funcs[id(code)].gen:
                    frame.f_trace_lines = False
                    again = passed
        except RecursionError:  # the program is at the edge of its stack: leave the room to it
            state["deep"] += 1
            again = None
        if ALWAYS_BACK or (READ_BACK and type(again) is TRACE and again.__self__.have is not None):
            if frame.f_code.co_freevars or frame.f_code.co_cellvars:
                # Python is about to put back the variables it showed. Another thread may have changed a shared one since,
                # so look again. From here to the return no other thread gets a turn: `in` is the one step that calls a
                # function and does not offer one, on 3.9 too.
                None in map(look, (frame,))
        return again

    def threads_too(hook):
        module = _modules.get("threading")
        if type(module) is type(sys) and "_trace_hook" in vars(module):
            if hook is not None or vars(module)["_trace_hook"] is on_call:
                vars(module)["_trace_hook"] = hook

    # ---- sys.monitoring: Python 3.12 and later -----------------------------------------------------------------------
    def finder():
        """Gives the frame of the program that Python called the recorder from: the finder's caller is the callback.

        As sys._getframe, without the audit event that raises: a hook of the program's would see one for each line. The
        callbacks ask it themselves, as a function in between would need more room at the edge of the program's stack."""
        me = yield
        while True:
            yield me.f_back.f_back

    def anew():
        """The first look of a thread, or the first after an exception ended the finder."""
        looks = finder()
        next(looks)
        frame = looks.send(looks.gi_frame)  # this function's caller: the callback
        here_is.looks = looks
        return frame.f_back

    def gone(code):
        """Whether something else has the recorder's place among the tools, or a part of it: its name, its events, those of
        this code, or a callback. Then it records no more: with some events missing, a line would go to the wrong call.

        It sees how things stand now. Events switched off and on again since the last look leave no trace: what ran in between
        is missing, or shown as not run, and nobody is told."""
        try:
            func = funcs.get(id(code))
            if (_tool(slot) is TOOL and _events(slot) == EVERYWHERE
                    and (func is None or not func.watched or _local(slot, code) == IN_OURS)
                    and not (changes and swapped())):
                return False
        except ValueError as e:  # the place was given back between two of these
            if not mine(e):
                raise
        if not state["lost"]:
            state["on"], state["lost"] = False, True
            in_part()
            buf.append(["q"])
            flush()
            quiet()
        return True

    def swapped():
        """Whether another callback stands where one of the recorder's was. Python tells only who sets one again, which an
        audit hook of the program's hears of: so this is asked once after the program has set one, and not at each call."""
        here_is.sets = True
        try:
            for event, f in places:
                was = _register(slot, event, f)
                if was is not f:
                    _register(slot, event, was)
                    return True
            changes.discard(_thread.get_ident())  # not another thread's: that one may be about to set it
            return False
        except Exception as e:
            if type(e) is RecursionError or not mine(e):
                raise
            return True  # a hook of the program's refused, so nobody knows
        finally:
            here_is.sets = False
    places = []

    def quiet():
        """Take back the events that are still the recorder's own."""
        try:
            if _tool(slot) is TOOL:
                if _events(slot) == EVERYWHERE:
                    _set_events(slot, 0)
                for func in list(funcs.values()):
                    if func.watched and _local(slot, func.code) == IN_OURS:
                        _set_local(slot, func.code, 0)
        except ValueError as e:
            if not mine(e):
                raise

    def began(code, _offset):
        """Any function begins, the repository's own or not."""
        if not state["on"]:
            return
        if state["first"]:
            if code.co_filename.startswith("<frozen importlib"):
                return
            state["first"] = False
            step_aside()
        try:
            frame = next(here_is.looks, None) or anew()
            hooks.pop(id(frame), None)  # Python can end a generator without a word, and use its address again
            name = code.co_filename
            file = files[name] if name in files else file_of(name)
            if file is None:
                went_out(frame, code)
                return
            if gone(code):
                return
            call, inner = opened(frame, code, file)
            func = funcs[id(code)]
            if inner:
                hooks[id(frame)] = call, True
            keep = call is not None or func.open > 0  # past the limit, and no call of it open: nobody keeps its lines
            if keep != func.watched:
                func.watched = False  # until it is so: `gone` may look from another thread
                _set_local(slot, code, IN_OURS if keep else 0)
                func.watched = keep
        except RecursionError:  # the program is at the edge of its stack: leave the room to it
            state["deep"] += 1

    def went_on(code, _offset, *thrown):
        """A generator or coroutine goes on, or meets an exception thrown into it."""
        if not state["on"]:
            return
        try:
            frame = next(here_is.looks, None) or anew()
            name = code.co_filename
            if (files[name] if name in files else file_of(name)) is None:
                went_out(frame, code)
            elif thrown and unstarted(frame, code):
                hooks.pop(id(frame), None)
            else:
                call = owner(frame)
                if call is not None and not gone(code):
                    call.resumes += 1
        except RecursionError:
            state["deep"] += 1

    def lined(code, line):
        if not state["on"]:
            return
        try:
            call, inner = hooks.get(id(next(here_is.looks, None) or anew()), NOBODY)
            if call is not None and line in (call.inner if inner else call.lines):
                return
            if gone(code) or call is None:
                return
            if inner:
                call.inner.add(line)
            else:
                call.lines.add(line)
                pace()
        except RecursionError:
            state["deep"] += 1

    def ended(how):
        def end(code, _offset, what):
            if id(code) not in funcs or not state["on"]:
                return
            call = None
            try:
                frame = next(here_is.looks, None) or anew()
                call, inner = hooks.get(id(frame), NOBODY)
                if call is not None and gone(code):
                    return
                if call is not None and not inner:
                    call.end(how, frame.f_lineno, call.value(what) if how == "r" else raised((type(what), what)))
                hooks.pop(id(frame), None)
            except RecursionError:  # with less room: that it ended here, and not with what
                state["deep"] += 1
                if call is None and how == "x" and what.__traceback__ is not None:
                    frame = what.__traceback__.tb_frame
                    call, inner = hooks.get(id(frame), NOBODY)
                if call is not None and not inner and call.func.code is code:
                    try:
                        call.end(how, frame.f_lineno, None)
                        hooks.pop(id(frame), None)
                    except RecursionError:
                        call.cut = True
        return end

    def watch():
        """Take a place among sys.monitoring's tools. False when there is none, or no sys.monitoring."""
        nonlocal slot, hooks
        for n in SLOTS if MON is not None else ():
            try:
                _use(n, TOOL)
            except ValueError:  # taken
                continue
            slot, hooks = n, {}
            anew()  # this thread's finder, made before the program can have an audit hook
            here_is.sets = True
            for event, f in ((EV.PY_START, began), (EV.PY_RESUME, went_on), (EV.PY_THROW, went_on), (EV.LINE, lined),
                             (EV.PY_RETURN, ended("r")), (EV.PY_UNWIND, ended("x"))):
                places.append((event, f))
                _register(n, event, f)
            here_is.sets = False
            _set_events(n, EVERYWHERE)
            return True
        return False

    def unwatch():
        """Give the place back. False when something had taken it, or a part of it: then it stays as that left it."""
        if state["lost"] or any([gone(f.code) for f in list(funcs.values()) if f.watched]) or gone(None):
            return False
        quiet()
        _free(slot)
        return True

    def finish():
        if _getpid() != pid or not (state["on"] or state["lost"]):
            return
        state["on"] = False
        if hooks is not None:
            if not unwatch():
                in_part()
                notes.append("tracer")
        elif _gettrace() is not on_call and _gettrace() is not first_call:
            in_part()
            notes.append("dropped" if state["dropped"] else "tracer")
        elif state["gap"]:
            notes.append("gap")
        if state["loose"]:
            notes.append("loose")
        if hooks is None:
            _settrace(None)
            threads_too(None)
            if sys.gettrace is gettrace:
                sys.gettrace = _gettrace
        if state["over"]:
            notes.append("over:%d" % state["over"])
            buf.extend([["n", f.id, f.count] for f in funcs.values()])
        if state["deep"]:
            notes.append("deep:%d" % state["deep"])
        if state["forks"]:
            notes.append("forks:%d" % state["forks"])
        if len(threads) > 1:
            notes.append("threads:%d" % len(threads))
        for call in list(open_calls.values()):
            call.end("u" if call.cut else "o", None, None)
        modules = []
        for name, m in list(_modules.items()):
            if type(name) is str and "." not in name and type(m) is type(sys):
                path = vars(m).get("__file__")
                if type(path) is str:
                    modules.append([name, path])
        buf.append(["z", next(call_ids), notes, modules])
        flush(True)

    def in_child():
        state["on"] = False
        if hooks is not None:
            unwatch()
            return
        _settrace(None)
        threads_too(None)

    def in_parent():
        state["forks"] += 1

    buf.append(["h", 1, "%d.%d.%d" % sys.version_info[:3], pid])
    flush()
    atexit.register(finish)
    if hasattr(os, "register_at_fork"):
        os.register_at_fork(after_in_child=in_child, after_in_parent=in_parent)

    def step_aside():
        """Python has to find this file in sys.modules until it is loaded; from then on the program must not."""
        mine = _modules.get("sitecustomize")
        if type(mine) is type(sys) and vars(mine).get("_start") is _start:
            del _modules["sitecustomize"]

    def first_call(frame, event, arg):
        if frame.f_code.co_filename.startswith("<frozen importlib"):
            return None
        step_aside()
        _settrace(on_call)
        return on_call(frame, event, arg)

    OURS = _start.__code__.co_filename
    PEEKS = sys.version_info < (3, 12)  # the instructions below are read as 3.9 to 3.11 have them
    LOOKS = frozenset(opmap[n] for n in (
        "POP_JUMP_IF_FALSE", "POP_JUMP_IF_TRUE", "UNARY_NOT",  # 3.9 and 3.10; 3.11 says which way it jumps
        "POP_JUMP_FORWARD_IF_FALSE", "POP_JUMP_FORWARD_IF_TRUE", "POP_JUMP_FORWARD_IF_NONE", "POP_JUMP_FORWARD_IF_NOT_NONE",
        "POP_JUMP_BACKWARD_IF_FALSE", "POP_JUMP_BACKWARD_IF_TRUE", "POP_JUMP_BACKWARD_IF_NONE", "POP_JUMP_BACKWARD_IF_NOT_NONE",
    ) if n in opmap)
    CONST, IS, FAR = opmap["LOAD_CONST"], opmap["IS_OP"], opmap["EXTENDED_ARG"]
    asked = set()

    def only_looks(code, at):
        """Whether the answer to the call at this instruction is used up at once, by `is None` or as a yes or no."""
        does, more = code.co_code, 0
        at += 2
        while at + 1 < len(does):
            op, arg = does[at], more | does[at + 1]
            at += 2
            if op == FAR:
                more = arg << 8
            elif op != 0:  # 3.11 leaves room after a call: CACHE
                return op in LOOKS or (op == CONST and code.co_consts[arg] is None and does[at:at + 1] == IS_BYTE)
        return False
    IS_BYTE = bytes((IS,))

    def gettrace():
        hook = _gettrace()
        if hook is on_call and state["on"] and _getpid() == pid:
            frame = next(here_is.looks, None) or anew()
            code = frame.f_code
            if PEEKS and only_looks(code, frame.f_lasti):
                return None
            module = _get(frame.f_globals, "__name__")
            if type(module) is str and module not in asked and len(asked) < 50 and not in_stdlib(path_of(code.co_filename)):
                asked.add(module)
                buf.append(["a", module])
        return hook
    gettrace.__module__, gettrace.__qualname__, gettrace.__doc__ = "sys", "gettrace", _gettrace.__doc__

    def go():
        sys.addaudithook(on_audit)
        if watch():
            buf.append(["w"])
            return
        sys.gettrace = gettrace
        threads_too(on_call)
        _settrace(first_call)
    return go


def _hand_over():
    """Import the machine's own sitecustomize, which this file stood in front of."""
    me = sys.modules.pop("sitecustomize", None)
    try:
        import sitecustomize  # noqa: F401
    except ImportError as e:
        if e.name != "sitecustomize":
            raise
    finally:
        if me is not None and "sitecustomize" not in sys.modules:
            sys.modules["sitecustomize"] = me


def _of_no_file(code):
    """The same code, under a name no file has: coverage counts every file it sees run, and would count this one."""
    inner = tuple([_of_no_file(c) if type(c) is type(code) else c for c in code.co_consts])
    return code.replace(co_filename="<repo-tour>", co_consts=inner)


if __name__ == "sitecustomize":
    _before = frozenset(sys.modules)
    try:
        _start.__code__ = _of_no_file(_start.__code__)
        _go = _start()
    except Exception:  # the recorder failed: the program still runs, and its recording is missing
        _go = None
    del __file__  # an older coverage goes by this name first
    # What it loaded is its own. A built-in module stays: there is only one, and no file can stand in for it.
    for _name in [n for n in sys.modules if n not in _before]:
        if _name not in sys.builtin_module_names and not _name.startswith("encodings"):
            del sys.modules[_name]
    try:
        _hand_over()
    finally:  # if the machine's own one fails, Python says so and carries on: so does the recording
        if _go is not None:
            _go()
