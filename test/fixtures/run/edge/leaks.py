"""Secrets that a value's own name does not give away. Each is made here, so that no line of this file holds it."""
S = "hunter" + "2"


class Odd:
    def __repr__(self):
        print("repr ran")
        return "x"


def argv(args):
    return len(args)


def pairs(headers):
    return 1


def line(text):
    return 1


def nested(data):
    return 1


def names(pw, pass_, passcode, pin):
    return 1


def fails():
    raise ValueError("bad password " + S)


def odd(thing):
    return 1


def main():
    argv(["--user", "bob", "--password", S + "a"])
    pairs([["Authorization", "Bearer " + S], ["X-Api-Key", S]])
    line('password = "correct ' + S + ' battery"')
    line("mysql --user bob --password " + S + " -h db")
    line("postgres://bob:" + S + " pg'x@db/x")
    line("curl -u bob:" + S)
    nested({"a": {"password": S}, "token": [S]})
    names(S, S, S, S)
    odd(Odd())
    try:
        fails()
    except ValueError:
        pass


main()
