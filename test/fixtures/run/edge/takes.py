"""Another tool of sys.monitoring: it takes the first of the usual places that is free, or takes one from its owner."""
import sys

MON = sys.monitoring
seen = []


def before():
    return 1


def after():
    return 2


def main(how):
    before()
    place = 4
    if how == "polite":
        place = next(n for n in (4, 3) if MON.get_tool(n) is None)
    elif MON.get_tool(place) is not None:
        MON.free_tool_id(place)
    if how != "frees":
        MON.use_tool_id(place, "takes")
        MON.register_callback(place, MON.events.PY_START, lambda code, at: seen.append(code.co_name))
        MON.set_events(place, MON.events.PY_START)
    after()
    if how != "frees":
        MON.set_events(place, 0)
        MON.free_tool_id(place)
    print(seen)


main(sys.argv[1])
