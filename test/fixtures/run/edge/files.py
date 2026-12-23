"""A program that uses up every file it may open, for a while."""
import os
import resource


def grab():
    held = []
    try:
        while True:
            held.append(os.open("/dev/null", os.O_RDONLY))
    except OSError:
        full()
    for f in held:
        os.close(f)


def full():
    return 1


def after():
    return 2


def main():
    grab()
    after()
    print("ok")


resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
main()
