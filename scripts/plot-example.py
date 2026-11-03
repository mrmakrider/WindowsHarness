#!/usr/bin/env python3
"""Example: plot y = sqrt(x) - x^3 and save as PNG into generated-images/."""
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

x = np.linspace(0, 1.3, 800)
y = np.sqrt(x) - x**3

fig, ax = plt.subplots(figsize=(8, 6), dpi=150)
ax.plot(x, y, color="#3b6ef6", lw=2.6, label=r"$y = \sqrt{x} - x^{3}$")
ax.axhline(0, color="#333", lw=1.0)
ax.axvline(0, color="#333", lw=1.0)
ax.set_xlabel("x", fontsize=13)
ax.set_ylabel("y", fontsize=13)
ax.set_title(r"$y = \sqrt{x} - x^{3}$", fontsize=15, fontweight="bold")
ax.grid(True, linestyle="--", alpha=0.35)
ax.legend(fontsize=12, loc="upper right")
ax.set_xlim(0, 1.35)
ax.set_ylim(-0.7, 0.7)
fig.tight_layout()
fig.savefig("generated-images/graph-y-sqrt-x-minus-x3.png")
print("saved generated-images/graph-y-sqrt-x-minus-x3.png")
