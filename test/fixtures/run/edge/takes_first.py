"""Another tool takes the recorder's place before any function has run."""
import sys

sys.monitoring.free_tool_id(4) if sys.monitoring.get_tool(4) else None
sys.monitoring.use_tool_id(4, "another")


def work():
    print("worked")


work()
