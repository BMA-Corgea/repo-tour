"""A module written, loaded, written again and loaded again."""
import importlib
import os
import sys

sys.dont_write_bytecode = True
here = os.path.dirname(os.path.abspath(__file__))


def write(text):
    with open(os.path.join(here, "made_now.py"), "w") as f:
        f.write(text)


def main():
    write("def first():\n    return 1\n")
    sys.path.insert(0, here)
    import made_now
    made_now.first()
    write("# one\n# two\n# three\ndef second():\n    x = 1\n    return x\n")
    importlib.invalidate_caches()
    importlib.reload(made_now)
    made_now.second()
    os.remove(os.path.join(here, "made_now.py"))


main()
