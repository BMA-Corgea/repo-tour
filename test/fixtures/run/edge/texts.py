"""Secrets inside texts and records, plain words that only look like them, and long texts that are slow to search."""
import json
import time

S = "hunter" + "2"


def secret(value):
    return 1


def plain(value):
    return 1


def names(author, monkey, keyboard, sort_key):
    return 1


def leaves():
    raise GeneratorExit("x")


def long(value):
    return 1


def main():
    secret("<login><password>" + S + "</password></login>")
    secret(json.dumps({"body": json.dumps({"password": S})}))
    secret("the password " + S + " was refused")
    secret("bob:" + S + "@db.local")
    secret({"name": "DB_PASSWORD", "value": S})
    secret(["--password", "-Zx9" + S])
    plain("sort key: name, then more words")
    names("ann", "banana", "qwerty", "size")
    try:
        leaves()
    except GeneratorExit:
        pass
    t = time.perf_counter()
    for text in ("0a" * 2048, "password" * 512, "a:" * 2048, "-" * 4096, "a@" * 2048, "<a" * 2048, "key " * 1024):
        for _ in range(5):
            long(text)
    print("quick" if time.perf_counter() - t < 1.5 else "slow")


main()
