"""A tool that counts the files it sees run, by coverage's rule, as the program asks for the trace function."""
import os
import sys

seen = set()


def counts(frame, event, arg):
    name = frame.f_code.co_filename
    if not name.startswith("<"):
        seen.add(os.path.basename(name))
    loaded = frame.f_globals.get("__file__")  # an older coverage goes by this one first
    if loaded:
        seen.add(os.path.basename(loaded))
    return counts


def looks():
    return sys.gettrace()


def main():
    sys.settrace(counts)
    found = looks()
    sys.settrace(None)
    print(found is counts, sorted(seen))


main()
