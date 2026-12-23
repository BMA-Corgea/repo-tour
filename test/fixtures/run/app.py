import sys

from shop import till

print(len(till.checkout([300, 200])))
print("to the error stream", file=sys.stderr)
sys.exit(7)
