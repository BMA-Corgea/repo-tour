"""Ways a program can take the recorder's place among Python's monitoring tools, or a part of it, as `work` runs.

Every line of `work`, `after`, `counts` and `main` runs, each time. `pick(1)` never gets to its last two lines.
The tool is code from outside the repository, so none of its own lines is reported to anyone."""
import sys

TOOL = '''
import _thread
import sys
MON = sys.monitoring
E = MON.events
ALL = {"start": E.PY_START, "resume": E.PY_RESUME, "throw": E.PY_THROW, "line": E.LINE, "return": E.PY_RETURN, "unwind": E.PY_UNWIND}
kept = []

def nothing(*what):
    pass

def elsewhere(do, *args):  # one of the two threads is the main one: of two short ones, the second may get the first one's number
    done = _thread.allocate_lock()
    done.acquire()
    def run():
        kept.append(do(*args))
        done.release()
    _thread.start_new_thread(run, ())
    done.acquire()

def place():
    if MON.get_tool(4) is None:
        MON.use_tool_id(4, "loses")

def lose(how, code):
    if how in ("takes", "takes and is quiet", "frees"):
        if MON.get_tool(4) is not None:
            MON.free_tool_id(4)
        if how != "frees":
            place()
        if how == "takes":
            MON.register_callback(4, E.LINE, nothing)
            MON.set_events(4, E.LINE)
        return
    place()
    if how == "swaps for a while":
        kept.append(MON.register_callback(4, E.LINE, nothing))
    elif how == "swaps in one thread and puts back in another":
        elsewhere(MON.register_callback, 4, E.LINE, nothing)
    elif how.startswith("swaps "):
        kept.append(MON.register_callback(4, ALL[how[6:]], nothing))
    elif how == "events off":
        MON.set_events(4, 0)
    elif how == "events off for a while":
        kept.append(MON.get_events(4))
        MON.set_events(4, 0)
    elif how == "own events off":
        MON.set_local_events(4, code, 0)
    elif how == "own lines off":
        MON.set_local_events(4, code, E.PY_RETURN)
    elif how == "clears":
        MON.clear_tool_id(4)
    elif how == "shares":
        for event in (E.INSTRUCTION, E.PY_START, E.PY_RESUME):
            MON.register_callback(4, event, nothing)
        MON.set_events(4, E.INSTRUCTION)
        MON.restart_events()
        MON.set_events(4, 0)
        for event in (E.INSTRUCTION, E.PY_START, E.PY_RESUME):
            MON.register_callback(4, event, None)

def back(how):
    if how in ("swaps for a while", "swaps in one thread and puts back in another"):
        MON.register_callback(4, E.LINE, kept.pop())
    elif how == "events off for a while":
        MON.set_events(4, kept.pop())
'''
tool = {}
exec(compile(TOOL, "<tool>", "exec"), tool)


def counts():
    yield 1
    yield 2


def pick(n):
    if n == 1:
        raise ValueError(n)
    n += 1
    return n


def after():
    a = 1
    return a


def work(how):
    a = 1
    tool["lose"](how, work.__code__)
    b = 2
    c = 3
    tool["back"](how)
    return a + b + c


def main(how):
    numbers = counts()
    first = next(numbers)
    total = work(how)
    try:
        pick(1)
    except ValueError:
        total += 1
    total += pick(2)
    total += pick(3)
    total += after()
    print(first, total, list(numbers))
    return total


main(sys.argv[1])
