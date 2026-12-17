"""Rebuild SciPy's deterministic COBYLA state from the saved evaluation prefix."""
import json
import sys
from scipy.optimize import minimize

spec = json.load(sys.stdin)
axes = spec["axes"]
history = spec["history"]
index = 0

class Requested(Exception):
    pass

def evaluate(x):
    global index
    vector = [max(a["lower"], min(a["upper"], a["lower"] + float(u)*(a["upper"]-a["lower"]))) for u,a in zip(x,axes)]
    if index == len(history):
        raise Requested(vector)
    row = history[index]
    if row["v"] != vector:
        raise ValueError("COBYLA evaluation sequence changed")
    index += 1
    return row["y"] * spec["sign"]

try:
    minimize(evaluate,[0.5]*len(axes),bounds=[(0,1)]*len(axes),method="COBYLA",
             options={"rhobeg":0.25,"tol":1e-6,"maxiter":100})
except Requested as request:
    print(json.dumps([request.args[0]],allow_nan=False))
else:
    print("[]")
