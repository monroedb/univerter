# Using the Report Script

The script reads a CSV file and prints a summary. Run it with `python report.py data.csv` and redirect the output if you want to keep it.

## The script

```python
import csv
import sys

def total(path):
    with open(path) as f:
        rows = csv.DictReader(f)
        return sum(float(r["amount"]) for r in rows)

if __name__ == "__main__":
    print("Total:", total(sys.argv[1]))
```

## Installing

Create a virtual environment first, then install the dependencies:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

If the install fails, check that your Python version is 3.9 or newer.
