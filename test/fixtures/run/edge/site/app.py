"""A program with a sitecustomize.py beside it, which Python itself has no reason to load."""
import os
import sys

found = "sitecustomize" in sys.modules


def main():
    import sitecustomize
    print(found, os.path.basename(os.path.dirname(sitecustomize.__file__)), getattr(sitecustomize, "mine", None))


main()
