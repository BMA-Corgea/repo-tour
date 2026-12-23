"""repo-tour's run recorder: what a Python program called, and which lines ran.

`repo-tour run <repo> -- <command>` puts a folder holding this file, named sitecustomize.py, on PYTHONPATH for the
command alone. Python imports it before the program starts. It takes itself off the path and out of the environment,
hands over to the machine's own sitecustomize if there is one, and starts a trace function. It needs the standard
library of Python 3.9 or later, and writes to its own folder only.

What it writes, one JSON list per line, to run-<pid>.jsonl:
  ["h", version, python, pid]                            the start
  ["s", file, path, source]                              a file of the repository, base64 of its bytes when it first ran
  ["f", func, file, name, first line, kind, code lines, docstring's first paragraph]  kind: d def, g generator, a async, l lambda or loose generator
                                                         expression, c class body, m module, M the main module
  ["c", call, func, parent, line, outside, thread, values]
      a call began. parent: the nearest recorded call above it, or null. line: where that parent stood (or the outside
      caller). outside: [module, function, line, file] when the direct caller is not the repository's own code.
  ["t", call, kind, what, line]
      a call, or something it called, opened a network connection, a process or a database (Python's audit events).
  ["e", call, how, line, value, lines, inner lines, resumes, outs]
      a call ended. how: r returned, x raised, o still open when the recording ended. outs: the functions outside the
      repository it called itself, as [line, module, function, is it the standard library].
  ["z", calls, notes, modules]                           the end; a recording without it was cut off

Rules it keeps, because the program must not notice it:
  - it never calls a method of the program's own objects: a value is shown only if its type is exactly a built-in one;
  - it keeps no reference to a frame or a value, so nothing lives longer than it would have;
  - the trace functions catch no exception they did not expect: one raised there by a signal handler is the program's;
  - every function it uses was bound before the program started, so a program that patches os or open cannot reach it.
"""
import sys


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
    import threading
    import _thread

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
    out_path = os.path.join(cfg["out"], "run-%d.jsonl" % os.getpid())
    if os.path.exists(out_path):
        return None

    _open, _write, _close, _getpid = os.open, os.write, os.close, os.getpid
    _APPEND = os.O_WRONLY | os.O_APPEND | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    _READ = os.O_RDONLY | getattr(os, "O_BINARY", 0)
    _read = os.read
    _realpath, _abspath, _sep = os.path.realpath, os.path.abspath, os.sep
    _dumps = json.JSONEncoder(ensure_ascii=True, separators=(",", ":"), check_circular=False).encode
    _b64 = binascii.b2a_base64
    _ident = _thread.get_ident
    _settrace, _gettrace = sys.settrace, sys.gettrace
    _modules, _getframe = sys.modules, sys._getframe
    TOUCHES = {"socket.connect": "network", "subprocess.Popen": "process", "sqlite3.connect": "database"}
    cwd = os.getcwd()

    from opcode import opmap
    RETURNS = frozenset(opmap[n] for n in ("RETURN_VALUE", "RETURN_CONST") if n in opmap)
    YIELDS = frozenset(opmap[n] for n in ("YIELD_VALUE", "YIELD_FROM", "SEND", "RETURN_GENERATOR") if n in opmap)
    # Before 3.11 a frame that waits in `yield from` or `await` stands one instruction before it.
    # 3.13 has already moved on to the RESUME after a yield when it reports that the frame was left
    RESUMES = opmap["RESUME"] if sys.version_info[:2] == (3, 13) else -2
    WAITS = opmap.get("YIELD_FROM", -1) if sys.version_info < (3, 11) else -1
    GENERATOR, ASYNC = 0x20, 0x80 | 0x200
    WAITS_BYTE = bytes((WAITS,)) if WAITS >= 0 else b""
    COMPREHENSIONS = frozenset(("<listcomp>", "<setcomp>", "<dictcomp>", "<genexpr>"))

    # ---- values ------------------------------------------------------------------------------------------------
    SECRET = re.compile(r"passw|passphrase|\bpwd\b|pwd|secret|token|key|auth|cookie|session|credential|bearer", re.I)
    URL_LOGIN = re.compile(r"(\b[a-z][a-z0-9+.\-]*://)[^\s\"'<>]*@", re.I)
    URL_CUT = re.compile(r"(\b[a-z][a-z0-9+.\-]*://)[^\s\"'<>/]*$", re.I)
    NAMED = re.compile(
        r"([\w.\-]*(?:passw|passphrase|pwd|secret|token|key|auth|cookie|session|credential)[\w.\-]*[\"']?\s*)"
        r"(?:(=\s*)[^&\s,;]+|(:\s*)[^\r\n]+)", re.I)
    SCHEME = re.compile(r"\b(bearer|basic|digest|negotiate)\s+[\w.~+/=\-]{6,}", re.I)
    SHAPED = re.compile(
        r"\b(?:sk|pk|rk)[-_][\w\-]{12,}|\bgh[pousr]_\w{16,}|\bgithub_pat_\w{16,}|\bxox[a-z]-[\w\-]{8,}|\bAKIA[0-9A-Z]{12,}"
        r"|\beyJ[\w\-]{8,}\.[\w\-]+(?:\.[\w\-]*)?|\bAIza[\w\-]{20,}|-----BEGIN[^-]*PRIVATE KEY-----[\s\S]*", 0)
    HIDDEN = "\u2039hidden\u203a"
    WINDOW = 4096
    _tname = type.__dict__["__name__"].__get__
    _args = BaseException.__dict__["args"].__get__
    _islice = itertools.islice

    def scrub(s):
        """The start of a string with nothing in it that looks like a secret. Hidden first, shortened after."""
        cut = len(s) > WINDOW
        s = s[:WINDOW]
        s = URL_LOGIN.sub(r"\1" + HIDDEN + "@", s)
        if cut:
            s = URL_CUT.sub(r"\1" + HIDDEN, s)
        s = NAMED.sub(lambda m: m.group(1) + (m.group(2) or m.group(3)) + HIDDEN, s)
        s = SCHEME.sub(r"\1 " + HIDDEN, s)
        return SHAPED.sub(HIDDEN, s)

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
                parts = [show(k, depth + 1, 40) + ": " + (HIDDEN if secret_key(k) else show(w, depth + 1, 40)) for k, w in items]
            elif t is tuple and n == 2 and secret_key(items[0]):  # a ("Authorization", "...") pair
                parts = [show(items[0], depth + 1, 40), HIDDEN]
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
    standard = {}  # co_filename of a file outside the repository -> is it the standard library's
    funcs = {}    # id(code) -> Func; a Func keeps its code, so the id is never used again
    threads = {}  # thread ident -> its number, in the order seen
    open_calls = {}
    notes = []
    state = {"on": True, "calls": 0, "over": 0, "deep": 0, "forks": 0}

    def flush(wait=False):
        # the file is opened by name each time: a program that closes every descriptor cannot make this write elsewhere
        if not (lock.acquire(True, 5) if wait else lock.acquire(False)):
            return
        try:
            n = len(buf)
            chunk = buf[:n]
            del buf[:n]
            data = "".join([_dumps(x) + "\n" for x in chunk]).encode("ascii")
            fd = _open(out_path, _APPEND, 0o600)
            try:
                while data:
                    data = data[_write(fd, data):]
            finally:
                _close(fd)
        except OSError:
            state["on"] = False
            _settrace(None)
        finally:
            lock.release()

    def file_of(name):
        """The number of a code object's file, or None when it is not the repository's own source."""
        found = None
        if name[:1] != "<":
            path = _realpath(name if name[:1] == _sep or name[1:2] == ":" else _sep.join((cwd, name)))
            if path.startswith(ROOT + _sep):
                rel = path[len(ROOT) + 1:]
                if SKIP.isdisjoint(rel.split(_sep)):
                    found = next(file_ids)
                    buf.append(["s", found, rel.replace(_sep, "/"), source_of(path)])
        files[name] = found
        return found

    def source_of(path):
        try:
            fd = _open(path, _READ)
        except OSError:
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
        except OSError:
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

    class Func(object):
        __slots__ = ("id", "code", "names", "count", "gen", "bytes", "inner")

        def __init__(self, code, file, module):
            self.id = next(func_ids)
            self.code = code
            self.count = 0
            flags = code.co_flags
            self.gen = bool(flags & (GENERATOR | ASYNC))
            self.bytes = code.co_code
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
        __slots__ = ("id", "func", "lines", "inner", "exc", "seen", "resumes", "outs")

        def __init__(self, func):
            self.id = next(call_ids)
            self.func = func
            self.lines = set()
            self.inner = set()
            self.exc = None    # the exception on its way out, until another line runs
            self.seen = None   # the only exception this call has met, or False once it has met two
            self.resumes = 0
            self.outs = None

        def trace(self, frame, event, arg):
            try:
                self.note(frame, event, arg)
            except RecursionError:
                state["deep"] += 1
            return self.trace

        def note(self, frame, event, arg):
            if event == "line":
                self.lines.add(frame.f_lineno)
                self.exc = None
            elif event == "return":
                code, at = self.func.bytes, frame.f_lasti
                op = code[at] if at >= 0 else -1
                if op == RESUMES and at >= 2:
                    op = code[at - 2]
                if WAITS >= 0 and self.exc is None and code[at + 2:at + 3] == WAITS_BYTE:
                    pass
                elif op in RETURNS:
                    self.end("r", frame.f_lineno, self.value(arg))
                elif self.exc is None and self.func.gen and op in YIELDS:
                    pass  # it yielded, or waits: it is not over
                else:
                    # `finally` and `with` let an exception on without an event: it is named when it can only be the one
                    self.end("x", frame.f_lineno, self.exc or self.seen or None)
            elif event == "exception":
                self.lines.add(frame.f_lineno)
                self.exc = raised(arg)
                self.seen = self.exc if self.seen is None or self.seen == self.exc else False

        def value(self, arg):
            if not VALUES or self.func.count > MAX_VALUED:
                return None
            return named(self.func.code.co_name, arg)

        def end(self, how, line, value):
            if open_calls.pop(self.id, None) is None:
                return
            buf.append(["e", self.id, how, line, value, sorted(self.lines), sorted(self.inner - self.lines), self.resumes,
                        sorted(self.outs) if self.outs else []])
            if len(buf) >= FLUSH:
                flush()

    TRACE = type(Call.__init__.__get__(object.__new__(Call)))  # the type of a bound method

    def owner(frame):
        """The recorded call a frame belongs to, or None."""
        t = frame.f_trace
        if type(t) is TRACE and type(t.__self__) is Call:
            return t.__self__
        return None

    def inner_trace(call):
        """A comprehension's or generator expression's lines belong to the call whose own code holds it."""
        def trace(frame, event, arg):
            if event == "line":
                call.inner.add(frame.f_lineno)
            return trace
        return trace

    INNER = type(inner_trace)
    INNER_CODE = inner_trace(None).__code__

    def is_inner(frame):
        t = frame.f_trace
        return type(t) is INNER and t.__code__ is INNER_CODE

    def left(call, line, frame):
        """A call went straight from the repository's code into someone else's."""
        code = frame.f_code
        module, name = frame.f_globals.get("__name__"), code.co_filename
        if type(module) is not str or name[:1] == "<" or code.co_name[:1] == "<" or code.co_name == "__del__":
            return
        if name not in standard:
            path = _realpath(name)
            standard[name] = path.startswith(STDLIB) and "site-packages" not in path and "dist-packages" not in path
        if call.outs is None:
            call.outs = set()
        call.outs.add((line, module, code.co_name, standard[name]))

    def on_audit(event, args):
        if event not in TOUCHES or not state["on"] or _getpid() != pid:
            return
        try:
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
        """The trace function of a call that starts or goes on, or None when it is not recorded."""
        code = frame.f_code
        name = code.co_filename
        file = files[name] if name in files else file_of(name)
        if not state["on"]:
            return None
        if file is None:
            back = frame.f_back
            call = None if back is None else owner(back)
            if call is not None and (call.outs is None or len(call.outs) < MAX_OUTS):
                left(call, back.f_lineno, frame)
            return None
        again = frame.f_trace
        if again is not None:
            call = owner(frame)
            if call is not None:
                if call.id in open_calls:
                    call.resumes += 1
                    call.exc = None
                return again
        func = funcs.get(id(code))
        if func is None:
            func = funcs[id(code)] = Func(code, file, frame.f_globals.get("__name__"))
        # the nearest call of the repository's own above this one, and the line it stood at
        above = frame.f_back
        parent = direct = below = None
        while above is not None:
            parent = owner(above)
            if parent is not None:
                break
            if is_inner(above):
                below = above.f_lineno  # a comprehension of the parent's: the line inside it is the calling line
            else:
                below = None
                if direct is None:
                    direct = above
            above = above.f_back
        if func.inner and parent is not None and code in parent.func.code.co_consts:
            return inner_trace(parent)
        if state["calls"] >= MAX_CALLS:
            state["over"] += 1
            return None
        state["calls"] += 1
        func.count += 1
        outside = None
        if direct is not None:
            module = direct.f_globals.get("__name__")
            outside = [module if type(module) is str else "?", direct.f_code.co_name, direct.f_lineno,
                       direct.f_code.co_filename]
        ident = _ident()
        if ident not in threads:
            threads[ident] = len(threads)
        values = None
        if VALUES and func.names and func.count <= MAX_VALUED:
            have = frame.f_locals
            values = [[n, named(n, have[n])] for n in func.names if n in have]
        call = Call(func)
        line = None if above is None else below or above.f_lineno
        buf.append(["c", call.id, func.id, None if parent is None else parent.id, line, outside, threads[ident], values])
        open_calls[call.id] = call
        return call.trace

    def on_call(frame, event, arg):
        try:
            return begin(frame)
        except RecursionError:  # the program is at the edge of its stack: leave the room to it
            state["deep"] += 1
            return None

    def finish():
        if _getpid() != pid or not state["on"]:
            return
        tracing = _gettrace()
        _settrace(None)
        threading.settrace(None)
        state["on"] = False
        if tracing is not on_call:
            notes.append("tracer")
        if state["over"]:
            notes.append("over:%d" % state["over"])
        if state["deep"]:
            notes.append("deep:%d" % state["deep"])
        if state["forks"]:
            notes.append("forks:%d" % state["forks"])
        if len(threads) > 1:
            notes.append("threads:%d" % len(threads))
        for call in list(open_calls.values()):
            call.end("o", None, None)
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
        _settrace(None)
        threading.settrace(None)

    def in_parent():
        state["forks"] += 1

    buf.append(["h", 1, "%d.%d.%d" % sys.version_info[:3], pid])
    flush()
    atexit.register(finish)
    if hasattr(os, "register_at_fork"):
        os.register_at_fork(after_in_child=in_child, after_in_parent=in_parent)

    def go():
        sys.addaudithook(on_audit)
        threading.settrace(on_call)
        _settrace(on_call)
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


if __name__ == "sitecustomize":
    try:
        _go = _start()
    except Exception:  # the recorder failed: the program still runs, and its recording is missing
        _go = None
    _hand_over()
    if _go is not None:
        _go()
