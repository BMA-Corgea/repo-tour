"""The program turns the recorder's tracer off before anything runs."""
import sys

sys.settrace(None)


def work():
    return 1


work()
