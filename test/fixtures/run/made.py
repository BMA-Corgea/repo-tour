def go():
    """Go."""
    return 1


exec(compile("go()", "<made>", "exec"), {"go": go})
