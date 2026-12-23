"""A function whose code goes by a name no `def` can have, as some libraries make them."""


def seen():
    return 1


def main():
    return seen()


main.__code__ = main.__code__.replace(co_name="<made>")
main()
