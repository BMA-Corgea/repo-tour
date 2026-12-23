"""Secrets inside texts and records, plain words that only look like them, and long texts that are slow to search."""
import json
import time

S = "hunter" + "2"


def secret(value):
    return 1


def keyed(primary_key):
    return 1


def plain(value):
    return 1


def digest(value):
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
    secret({"AZURE_PRIMARY_KEY": S})
    secret("AccountName=a;primary_key=" + S)
    secret("- name: DB_PASSWORD\n  value: " + S + "\n")
    secret(json.dumps({"value": S, "name": "DB_PASSWORD"}))
    secret("<password><![CDATA[" + S + "]]></password>")
    secret("DOMAIN/bob:" + S + "@db.local")
    secret("bob@corp.example:" + S + "@db.local")
    secret("password for bob: " + S)
    secret(json.dumps({"name": "DB_PASSWORD", "type": "env", "value": S}, indent=1))
    secret(json.dumps({"value": S, "type": "env", "name": "DB_PASSWORD"}, indent=1))
    secret("- name: DB_PASSWORD\n  required: true\n  value: " + S + "\n")
    secret("bob:" + S + "@sha1.example.com")
    secret("password for bob is " + S)
    secret("password (bob): " + S)
    secret(("password for bob", S))
    keyed(S)
    digest("image:app@sha256:0f3a")
    plain("sort key: name, then more words")
    names("ann", "banana", "qwerty", "size")
    try:
        leaves()
    except GeneratorExit:
        pass
    t = time.perf_counter()
    for text in ("0a" * 2048, "password" * 512, "a:" * 2048, "-" * 4096, "a@" * 2048, "<a" * 2048, "key " * 1024, "value: " * 600, "value:" + "a" * 4096, "password for " * 320,
                 "value:," * 580, "password,\n" * 400, "password (" * 400, "password" + ",a" * 2000):
        for _ in range(5):
            long(text)
    print("quick" if time.perf_counter() - t < 1.5 else "slow")


main()
