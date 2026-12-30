"""Generators that end without a word to a recorder, and others that Python then puts at the same place in memory."""
import sys


def pick(first):
    if first:
        yield "first"
    else:
        yield "second"


def wait():
    yield "begun"
    yield "never asked for"


def main(how):
    if how == "past the limit":
        made = pick(True)
        print(next(made))
        del made
        made = pick(False)  # with a limit of two calls, this one is only counted
        print(next(made))
    else:
        made = wait()
        print(next(made))
        del made
        made = wait()
        try:
            made.throw(KeyError("thrown in before it began"))
        except KeyError as e:
            print("caught", e)


main(sys.argv[1])
