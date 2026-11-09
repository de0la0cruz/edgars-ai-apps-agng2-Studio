"""Local Cursor transport. No bearer. The HTTP socket is the Grok Bot hop."""
from __future__ import annotations

from bridge.mcp_http import build_server


def main() -> None:
    build_server(auth=False).run(transport="stdio")


if __name__ == "__main__":
    main()
