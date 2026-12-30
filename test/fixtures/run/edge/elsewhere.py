"""A program whose one function runs in another process only: under a reloader, in a fork, or in a pool of forks."""
import multiprocessing
import os
import subprocess
import sys


def home():
    os.write(1, b"home ran\n")


if os.environ.get("ELSEWHERE"):
    home()
elif sys.argv[1].startswith("a child"):
    sys.exit(subprocess.call([sys.executable, *sys.argv], env={**os.environ, "ELSEWHERE": "1"}))
elif sys.argv[1] == "a fork":
    child = os.fork()
    if not child:
        home()
        os._exit(0)
    os.waitpid(child, 0)
else:
    with multiprocessing.get_context("fork").Pool(1) as pool:
        pool.apply(home)
