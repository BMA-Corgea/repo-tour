"""Decorated functions whose whole body is a docstring, as in most command-line programs."""


def group(name="x"):
    def keep(f):
        return f
    return keep


@group()
def cli():
    """My tool."""


@group(
    name="two lines",
)
def other():
    """Also mine."""


class Base:
    @staticmethod
    def ready():
        "Nothing to do."


def main():
    cli()
    other()
    Base().ready()


main()
