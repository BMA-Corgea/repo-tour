"""An object goes when its last name does."""
import weakref


class Thing:
    pass


def gone(thing):
    ref = weakref.ref(thing)
    del thing
    x = 1
    return ref() is None, x


print(gone(Thing()))
