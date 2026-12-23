"""A second recording of a run, made another way, to check `repo-tour run` against.

It shares nothing with assets/py/repo_tour_record.py: that one is a trace function (sys.settrace) loaded before the
program; this one is a sys.monitoring tool (Python 3.12 or later) that starts the program itself.

    python other_recorder.py OUT.json ROOT SCRIPT [ARGS...]
    python other_recorder.py OUT.json ROOT -m MODULE [ARGS...]

OUT.json: [{"file", "name", "first", "lines", "by": [file, line] or null}], one for each call of a function in ROOT, in
the order the calls began. "by" is the nearest caller in ROOT and the line it was on. A line that ran inside a
comprehension or a generator expression is a line of the call that holds it, while that call is running.
"""
import atexit, json, os, runpy, sys

out, root, *argv = sys.argv[1:]
out, root = os.path.abspath(out), os.path.realpath(root) + os.sep
SKIP = {"site-packages", "dist-packages", ".venv", "venv", "node_modules", ".git"}
MADE = ("<module>", "<listcomp>", "<setcomp>", "<dictcomp>", "<genexpr>", "<lambda>")
LOOPS = MADE[1:5]
mon, calls, live, known = sys.monitoring, [], {}, {}
E = mon.events


def inside(code):
    """The path of a function's file in the repository, or None."""
    name = code.co_filename
    if name not in known:
        real = os.path.realpath(name)
        rel = real[len(root):] if real.startswith(root) and not name.startswith("<") else None
        known[name] = rel if rel and not SKIP & set(rel.split(os.sep)) else None
    return known[name]


def is_function(code):
    return code.co_name not in MADE and code.co_flags & 0x2  # CO_NEWLOCALS: a class body has none


def holds(outer, code):
    """Whether `code` is a loop written in `outer`, or in another loop there."""
    return any(c is code or c.co_name in LOOPS and holds(c, code) for c in outer.co_consts if hasattr(c, "co_consts"))


def start(code, _offset):
    if inside(code) is None:
        return mon.DISABLE
    if not is_function(code):
        return None
    frame = sys._getframe(1)
    up, by = frame.f_back, None
    while up is not None:
        if inside(up.f_code) is not None:
            by = [inside(up.f_code), up.f_lineno]
            break
        up = up.f_back
    call = {"file": inside(code), "name": code.co_name, "first": code.co_firstlineno, "lines": set(), "by": by}
    calls.append(call)
    live[id(frame)] = (frame, call)
    return None


def line(code, number):
    if inside(code) is None:
        return mon.DISABLE
    frame = sys._getframe(1)
    while frame is not None:
        held = live.get(id(frame))
        if held and (frame.f_code is code or code.co_name in LOOPS and holds(frame.f_code, code)):
            held[1]["lines"].add(number)
            break
        if code.co_name not in LOOPS:
            break
        frame = frame.f_back
    return None


def end(code, _offset, _value):
    if inside(code) is not None:
        live.pop(id(sys._getframe(1)), None)


def save():
    mon.set_events(3, 0)
    with open(out, "w") as f:
        json.dump([dict(c, lines=sorted(c["lines"])) for c in calls], f)


mon.use_tool_id(3, "other")
mon.register_callback(3, E.PY_START, start)
mon.register_callback(3, E.LINE, line)
mon.register_callback(3, E.PY_RETURN, end)
mon.register_callback(3, E.PY_UNWIND, end)
atexit.register(save)
mon.set_events(3, E.PY_START | E.LINE | E.PY_RETURN | E.PY_UNWIND)
if argv[0] == "-m":
    sys.argv = argv[1:]
    sys.path.insert(0, os.getcwd())
    runpy.run_module(argv[1], run_name="__main__", alter_sys=True)
else:
    sys.argv = argv
    sys.path.insert(0, os.path.dirname(os.path.abspath(argv[0])))
    runpy.run_path(argv[0], run_name="__main__")
