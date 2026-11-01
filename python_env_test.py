#!/usr/bin/env python3
"""Simple script to test the Python environment.

This script prints:
  * Python interpreter version and executable path.
  * The list of installed packages using `pip list`.
  * Optionally, basic sanity checks of importable modules.
"""

import sys
import platform
import subprocess


def main():
    print("Python version:", platform.python_version())
    print("Executable:", sys.executable)

    print("\nInstalled packages (pip list):")
    try:
        result = subprocess.run([
            sys.executable,
            "-m",
            "pip",
            "list",
        ], capture_output=True, text=True, check=True)
        print(result.stdout)
    except Exception as e:
        print("Error running pip list:", e)

    print("\nImportable modules sanity check:")
    modules_to_check = ["os", "json", "requests"]
    for mod in modules_to_check:
        try:
            __import__(mod)
            print(f"✓ {mod}")
        except ImportError:
            print(f"✗ {mod} not installed")


if __name__ == "__main__":
    main()
