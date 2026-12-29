"""Asks whether something traces it and keeps the answer, as tools do that put a tracer back later."""
import sys


class Keeper:
    def __init__(self):
        self.tracer = sys.gettrace()


def kept():
    return Keeper().tracer


def after():
    return "after"


def main():
    print("traced" if kept() else "not traced", after())


main()
