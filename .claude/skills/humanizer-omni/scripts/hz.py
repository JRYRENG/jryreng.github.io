#!/usr/bin/env python3
"""Run Humanizer Omni without installing it: python3 scripts/hz.py <command>."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from humanizer_omni.cli import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
